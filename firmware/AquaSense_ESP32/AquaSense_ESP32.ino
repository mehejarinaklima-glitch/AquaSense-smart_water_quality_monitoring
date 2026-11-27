/*
  Water-quality capstone: ESP32 -> USB -> Windows CSV logger
                          ESP32 -> Wi-Fi -> Firebase Realtime Database.
  Matches FINAL.pdf, 18 October 2026 (wiring unchanged).

  ADS1115: VDD=3V3, GND=GND, SDA=21, SCL=22, ADDR=GND (0x48).
  pH:        5V power; A -> 10k/10k divider -> ADS1115 A0.
  Turbidity: 5V power; A -> a SEPARATE 10k/10k divider -> A1.
  TDS:       3V3 power; A -> A3 directly. A2 is unused.
  DS18B20:   3V3 power; DATA=GPIO4, 4.7k pullup DATA -> 3V3.
  All grounds common. ADS1115 input pins must stay within 0..3.3 V.

  Serial: 115200 baud, Newline. Commands: help, read, channels, showcal,
  cal7, cal4, calturb0, calturb=20, caltds=750, caltemp=28.50,
  start, run, stop, disconnect, wifi, fbtest, liveon, liveoff.
  Readings start automatically at power-up / reset (no need to type read).
  stop: no more readings and nothing more is sent to Firebase until liveon,
  start, or the next reset. disconnect: the same and Wi-Fi is switched off.
  LIVE mode (default): a reading every 5 s, printed to USB and uploaded.
  start/run: a 30-reading session, 5 s apart.
  Each sensor is independent: a missing calibration or a bad channel only
  affects that one value (shown as NA / null) and prints a warning; it
  never stops the readings or hides the other sensors.
  Turbidity without an NTU standard: an ESTIMATE from the DFRobot SEN0189
  curve, referenced to your clear-water voltage (calturb0).
  Every reading also shows its change since the previous reading and whether
  it is STABLE / RISING / FALLING / UNSTABLE over the last 30 s.
  A separate NVS namespace keeps this sketch's calibration persistent.

  USB output is unchanged: the PC logger still adds Bangladesh RECEIPT
  timestamps to the CSV. In addition, every valid DATA row is uploaded to
  Firebase (https://capstone-5c6c1-default-rtdb.firebaseio.com):
    /water_quality/sessions/<session>/info          start/end metadata
    /water_quality/sessions/<session>/readings/01..30
    /water_quality/manual/<id>                      rows from "read"
    /water_quality/latest                           most recent row
  Uploads are queued in RAM. If Wi-Fi drops, rows wait and are sent when it
  returns (as long as the ESP32 stays powered). Uploads run only in the
  idle part of each 5 s interval so they do not shift the sampling timing.

  TDS conversion follows the DFRobot SEN0244 voltage-compensation example:
  DFRobot Gravity: Analog TDS Sensor / Meter For Arduino
  https://www.dfrobot.com/wiki/index.php/Gravity:_Analog_TDS_Sensor_/_Meter_For_Arduino_SKU:_SEN0244
  Created 2017-8-22
  By Jason <jason.ling@dfrobot.com@dfrobot.com>
  GNU Lesser General Public License.
  See <http://www.gnu.org/licenses/> for details.
  All above must be included in any redistribution.
  Reference: https://wiki.dfrobot.com/sen0244/docs/20305
*/

#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_ADS1X15.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <Preferences.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <time.h>
#include <math.h>
#include <stdlib.h>

// ======================= EDIT THESE BEFORE UPLOADING =======================
const char *WIFI_SSID     = "YOUR_WIFI_SSID";
const char *WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
// No trailing slash.
const char *FIREBASE_URL  = "https://capstone-5c6c1-default-rtdb.firebaseio.com";
// Leave "" if your database rules allow writes to /water_quality.
// Otherwise paste the Database secret (Project settings -> Service accounts
// -> Database secrets). Never commit a real secret to GitHub.
const char *FIREBASE_AUTH = "";
// ==========================================================================

constexpr uint8_t SDA_PIN = 21, SCL_PIN = 22, TEMP_PIN = 4;
constexpr uint8_t PH_CHANNEL = 0, TURB_CHANNEL = 1, TDS_CHANNEL = 3;
constexpr uint32_t INTERVAL_MS = 5000UL;
constexpr uint16_t READINGS_PER_SAMPLE = 30;
constexpr uint8_t ADC_SAMPLES = 15;
constexpr float PH_DIVIDER = 2.0f, TURB_DIVIDER = 2.0f;
constexpr float ADC_MAX_V = 3.20f;  // conservative margin below 3.3 V supply
// Minimum drop in turbidity-sensor voltage between clear water and the standard.
constexpr float TURB_MIN_SPAN_V = 0.05f;
// Turbidity without a standard: DFRobot SEN0189 curve
// NTU = -1120.4 V^2 + 5742.3 V - 4352.9, valid 2.5..4.2 V (0..3000 NTU).
// Your clear-water voltage (calturb0) is scaled to 4.20 V = 0 NTU.
constexpr float TURB_CURVE_CLEAR_V = 4.20f, TURB_CURVE_MIN_V = 2.50f;
constexpr float TURB_MAX_NTU = 1000.0f;       // reported range is always 0..1000 NTU
// Largest change allowed between two readings 5 s apart. Real changes still
// show (0 -> 1000 NTU takes about 35 s), but sudden jumps are smoothed.
constexpr float TURB_MAX_STEP_NTU = 150.0f;
// Turbidity smoothing (no standard solution available):
constexpr uint8_t TURB_ADC_SAMPLES = 41;   // median of 41 quick samples per reading
constexpr uint8_t TURB_FILTER_N = 3;       // median of the last 3 readings removes single spikes
constexpr float TURB_SMOOTHING = 0.35f;    // then smoothing: 35% new reading, 65% previous
// Optional noise band at the clear-water reference (0 = off). With smoothing
// on, 0 gives the most natural small ups and downs around clear water.
constexpr float TURB_DEADBAND_V = 0.0f;
constexpr uint8_t TURB_REF_READINGS = 10;  // calturb0 averages this many readings
constexpr float TURB_AUTODIR_FRAC = 0.015f; // 1.5% above clear water for 20 s = signal rises
constexpr float TURB_MIN_RESPONSE = 0.01f;  // calturbmud needs at least 1% change
// Stability window: 6 readings x 5 s = 30 s.
constexpr uint8_t TREND_N = 6;
constexpr float PH_STABLE = 0.05f, TEMP_STABLE = 0.20f;
constexpr float TURB_STABLE_MIN = 10.0f, TURB_STABLE_FRAC = 0.10f;
constexpr float TDS_STABLE_MIN = 5.0f, TDS_STABLE_FRAC = 0.03f;

// ---- Firebase / network settings ----
constexpr long BD_UTC_OFFSET_S = 6L * 3600L;      // Bangladesh, UTC+6, no DST
constexpr uint32_t HTTP_TIMEOUT_MS = 3000UL;
constexpr uint32_t UPLOAD_GUARD_MS = 2500UL;      // no new upload this close to next sample
constexpr uint32_t RETRY_BACKOFF_MS = 5000UL;
constexpr uint8_t UPLOAD_QUEUE_SIZE = 36;         // one full session + metadata
constexpr size_t PATH_LEN = 96, READING_LEN = 900, KEY_LEN = 40;

// ---- Live (automatic) mode ----
// true: after power-on the ESP32 measures every 5 s by itself, prints DATA
// to USB and updates Firebase. No need to type "read". Send liveoff to stop.
constexpr bool LIVE_MODE_DEFAULT = true;
constexpr uint32_t LIVE_CAL_PAUSE_MS = 30000UL;   // short pause after a cal command
constexpr uint8_t LIVE_RESERVED_SLOTS = 4;

Adafruit_ADS1115 ads;
OneWire oneWire(TEMP_PIN);
DallasTemperature temperatureSensor(&oneWire);
Preferences prefs;

float ph7V = NAN, ph4V = NAN, turb0V = NAN, turbStdV = NAN;
float turbStdNTU = NAN, tdsFactor = NAN, tempOffset = 0.0f;
// Which way the turbidity signal moves in cloudier water: -1 = goes DOWN
// (DFRobot SEN0189), +1 = goes UP (some modules / wiring). NAN = not learned
// yet (assume -1, but switch automatically if muddy water pushes it up).
float turbDir = NAN;
uint8_t turbUpCount = 0;
bool streaming = false;
uint16_t sampleReadings = 0;
uint32_t lastStartMs = 0;
String commandBuffer;
bool discardCommand = false;

// ---- Firebase state ----
struct UploadItem {
  char method[6];       // "PUT" or "PATCH"
  char path[PATH_LEN];     // e.g. /water_quality/sessions/x/readings/01
  char liveKey[KEY_LEN];   // non-empty: write body to latest AND live/<key>
  char body[READING_LEN];  // JSON
};
UploadItem uploadQueue[UPLOAD_QUEUE_SIZE];
uint8_t queueHead = 0, queueCount = 0;
char latestBody[READING_LEN];
bool liveMode = LIVE_MODE_DEFAULT, livePaused = false;
uint32_t livePauseStartMs = 0, liveCounter = 0;
bool latestPending = false;
char sessionId[40] = "";
uint32_t bootId = 0;
uint16_t sessionCounter = 0, manualCounter = 0;
uint32_t nextUploadAttemptMs = 0, uploadedCount = 0, droppedCount = 0;
int lastHttpCode = 0;
bool wifiWasConnected = false;
bool wifiEnabled = true;  // false after "disconnect"
uint32_t lastAuthWarnMs = 0;
uint8_t consecutiveFailures = 0;
WiFiClientSecure secureClient;
HTTPClient http;

// Explicit prototypes keep Arduino's automatic prototype generation compatible
// with the custom Measurement type.
struct Measurement {
  float a0, a1, a3, rawTemp, temp, ph, turb, turbUnclipped, tds;
  const char *phQ, *turbQ, *tempQ, *tdsQ;       // calibrated / estimate / ...
  const char *phTr, *turbTr, *tempTr, *tdsTr;   // STABLE / RISING / ...
  float phD, turbD, tempD, tdsD;                // change since previous reading
  float phAvg, turbAvg, tempAvg, tdsAvg;        // average of last 30 s
  const char *turbLevel;                        // Clear / Slightly cloudy / ...
  float turbSignalPct;                          // sensor signal, % of clear-water reference
};
struct Trend {
  float v[TREND_N];
  uint8_t n, head;
};
Trend phTrend, turbTrend, tempTrend, tdsTrend;
Measurement acquire();
void computeTurbidity(Measurement &m);
const char *updateTrend(Trend &t, float x, float threshold, float &delta, float &avg);
void updateTrends(Measurement &m);
void printWarnings(const Measurement &m);
bool outputMeasurement(Measurement *out = nullptr);
void queueReading(const Measurement &m, bool manual);
void queueLiveReading(const Measurement &m);
void buildReadingJson(char *body, size_t len, const Measurement &m,
                      const char *session, unsigned long index);

bool phReady() {
  return isfinite(ph7V) && isfinite(ph4V) &&
         ph7V > 0.02f && ph4V > 0.02f && fabsf(ph7V - ph4V) >= 0.05f;
}

bool turbReady() {
  return isfinite(turb0V) && isfinite(turbStdV) &&
         isfinite(turbStdNTU) && turbStdNTU > 0 &&
         turb0V > 0.02f && turbStdV > 0.02f &&
         // Analog turbidity sensors output LESS voltage in cloudier water.
         fabsf(turbStdV - turb0V) >= TURB_MIN_SPAN_V;
}

bool tdsReady() {
  return isfinite(tdsFactor) && tdsFactor >= 0.1f && tdsFactor <= 10.0f;
}

bool turbClearRefReady() { return isfinite(turb0V) && turb0V > 0.5f; }

bool channelOK(float v) { return isfinite(v) && v >= 0 && v <= ADC_MAX_V; }

// Rate-limited warnings so the monitor stays readable in live mode.
enum WarnId { W_ADC_PH, W_ADC_TURB, W_ADC_TDS, W_PH_CAL, W_PH_BRACKET, W_PH_RANGE,
              W_TURB_EST, W_TURB_NEG, W_TURB_HIGH, W_TDS_DEFAULT, W_TDS_RANGE,
              W_TEMP_MISSING, W_TURB_REF, W_COUNT };
uint32_t warnLastMs[W_COUNT];
bool warnShown[W_COUNT];
void warnEvery(uint8_t id, uint32_t periodMs, const char *msg) {
  const uint32_t now = millis();
  if (warnShown[id] && now - warnLastMs[id] < periodMs) return;
  warnShown[id] = true;
  warnLastMs[id] = now;
  Serial.println(msg);
}

// =============================== Firebase ================================

bool timeSynced() { return time(nullptr) > 1700000000; }

// Live readings run when live mode is on, no 30-reading session is running,
// and we are not in the pause that follows a calibration command.
bool liveRunning() {
  if (!liveMode || streaming) return false;
  if (livePaused && millis() - livePauseStartMs < LIVE_CAL_PAUSE_MS) return false;
  if (livePaused) {
    livePaused = false;
    Serial.println("# LIVE: calibration pause over; automatic readings resumed.");
  }
  return true;
}

// Writes "2026-11-25T14:03:10+06:00" (quoted) or null if NTP is not synced.
void jsonTimeNow(char *buf, size_t len) {
  if (!timeSynced()) { snprintf(buf, len, "null"); return; }
  time_t now = time(nullptr);
  struct tm local;
  localtime_r(&now, &local);
  strftime(buf, len, "\"%Y-%m-%dT%H:%M:%S+06:00\"", &local);
}

bool enqueueUpload(const char *method, const char *path, const char *body,
                   const char *liveKey) {
  if (queueCount >= UPLOAD_QUEUE_SIZE) {
    ++droppedCount;
    Serial.printf("# FB_WARN: upload queue full; dropped %s\n", path);
    return false;
  }
  UploadItem &item = uploadQueue[(queueHead + queueCount) % UPLOAD_QUEUE_SIZE];
  snprintf(item.method, sizeof(item.method), "%s", method);
  snprintf(item.path, sizeof(item.path), "%s", path);
  snprintf(item.liveKey, sizeof(item.liveKey), "%s", liveKey);
  snprintf(item.body, sizeof(item.body), "%s", body);
  ++queueCount;
  return true;
}

void beginFirebaseSession() {
  ++sessionCounter;
  if (timeSynced()) {
    time_t now = time(nullptr);
    struct tm local;
    localtime_r(&now, &local);
    strftime(sessionId, sizeof(sessionId), "%Y%m%d_%H%M%S", &local);
  } else {
    // No internet time yet: still unique across reboots thanks to bootId.
    snprintf(sessionId, sizeof(sessionId), "boot%08lX_%u",
             (unsigned long)bootId, sessionCounter);
  }
  char t[40], path[PATH_LEN], body[300];
  jsonTimeNow(t, sizeof(t));
  snprintf(path, sizeof(path), "/water_quality/sessions/%s/info", sessionId);
  snprintf(body, sizeof(body),
           "{\"status\":\"running\",\"started_at\":%s,\"interval_ms\":%lu,"
           "\"target\":%u,\"device\":\"Water_Quality_USB v2.0\","
           "\"uploaded_at\":{\".sv\":\"timestamp\"}}",
           t, (unsigned long)INTERVAL_MS, READINGS_PER_SAMPLE);
  enqueueUpload("PUT", path, body, "");
  Serial.printf("# FB_SESSION,%s\n", sessionId);
}

void endFirebaseSession(const char *status) {
  if (!sessionId[0]) return;
  char t[40], path[PATH_LEN], body[300];
  jsonTimeNow(t, sizeof(t));
  snprintf(path, sizeof(path), "/water_quality/sessions/%s/info", sessionId);
  snprintf(body, sizeof(body),
           "{\"status\":\"%s\",\"ended_at\":%s,\"valid_readings\":%u}",
           status, t, sampleReadings);
  enqueueUpload("PATCH", path, body, "");
  sessionId[0] = '\0';
}

// Number as text, or nanText ("null" for JSON, "NA" for USB) when missing.
void fmtNum(char *buf, size_t len, float v, uint8_t decimals, const char *nanText) {
  if (isfinite(v)) snprintf(buf, len, "%.*f", decimals, v);
  else snprintf(buf, len, "%s", nanText);
}

void buildReadingJson(char *body, size_t len, const Measurement &m,
                      const char *session, unsigned long index) {
  char t[40];
  jsonTimeNow(t, sizeof(t));
  char v[4][16], d[4][16], a[4][16];
  const float vals[4] = {m.ph, m.turb, m.temp, m.tds};
  const float dels[4] = {m.phD, m.turbD, m.tempD, m.tdsD};
  const float avgs[4] = {m.phAvg, m.turbAvg, m.tempAvg, m.tdsAvg};
  for (uint8_t i = 0; i < 4; ++i) {
    fmtNum(v[i], sizeof(v[i]), vals[i], 2, "null");
    fmtNum(d[i], sizeof(d[i]), dels[i], 2, "null");
    fmtNum(a[i], sizeof(a[i]), avgs[i], 2, "null");
  }
  snprintf(body, len,
           "{\"session\":\"%s\",\"reading\":%lu,"
           "\"pH\":%s,\"turbidity_NTU\":%s,\"turbidity_level\":\"%s\",\"temperature_C\":%s,\"tds_ppm\":%s,"
           "\"change\":{\"pH\":%s,\"turbidity_NTU\":%s,\"temperature_C\":%s,\"tds_ppm\":%s},"
           "\"avg_30s\":{\"pH\":%s,\"turbidity_NTU\":%s,\"temperature_C\":%s,\"tds_ppm\":%s},"
           "\"trend\":{\"pH\":\"%s\",\"turbidity\":\"%s\",\"temperature\":\"%s\",\"tds\":\"%s\"},"
           "\"quality\":{\"pH\":\"%s\",\"turbidity\":\"%s\",\"temperature\":\"%s\",\"tds\":\"%s\"},"
           "\"measured_at\":%s,\"uptime_ms\":%lu,"
           "\"uploaded_at\":{\".sv\":\"timestamp\"}}",
           session, index, v[0], v[1], m.turbLevel, v[2], v[3], d[0], d[1], d[2], d[3],
           a[0], a[1], a[2], a[3], m.phTr, m.turbTr, m.tempTr, m.tdsTr,
           m.phQ, m.turbQ, m.tempQ, m.tdsQ,
           t, (unsigned long)millis());
}

void queueReading(const Measurement &m, bool manual) {
  char path[PATH_LEN], body[READING_LEN];
  if (manual) {
    ++manualCounter;
    snprintf(path, sizeof(path), "/water_quality/manual/boot%08lX_%u",
             (unsigned long)bootId, manualCounter);
  } else {
    snprintf(path, sizeof(path), "/water_quality/sessions/%s/readings/%02u",
             sessionId, sampleReadings);
  }
  buildReadingJson(body, sizeof(body), m, manual ? "manual" : sessionId,
                   manual ? manualCounter : sampleReadings);
  enqueueUpload("PUT", path, body, "");
  // "latest" is only the newest row, so it is overwritten rather than queued.
  snprintf(latestBody, sizeof(latestBody), "%s", body);
  latestPending = true;
}

// Live mode: ONE request updates both /water_quality/latest and the history
// /water_quality/live/<date>/<time>, so uploads keep up with a 5 s interval.
void queueLiveReading(const Measurement &m) {
  ++liveCounter;
  char key[KEY_LEN], reading[READING_LEN];
  if (timeSynced()) {
    time_t now = time(nullptr);
    struct tm local;
    localtime_r(&now, &local);
    strftime(key, sizeof(key), "%Y-%m-%d/%H%M%S", &local);
  } else {
    snprintf(key, sizeof(key), "boot%08lX/%06lu", (unsigned long)bootId,
             (unsigned long)liveCounter);
  }
  buildReadingJson(reading, sizeof(reading), m, "live", liveCounter);
  snprintf(latestBody, sizeof(latestBody), "%s", reading);
  // Keep some queue space free for 30-reading sessions while offline.
  if (queueCount < UPLOAD_QUEUE_SIZE - LIVE_RESERVED_SLOTS) {
    if (enqueueUpload("PATCH", "/water_quality", reading, key)) { latestPending = false; return; }
  }
  latestPending = true;  // offline backlog: history row skipped, "latest" still updates
  static uint32_t lastSkipMsg = 0;
  if (millis() - lastSkipMsg > 60000UL) {
    lastSkipMsg = millis();
    Serial.println("# LIVE_WARN: upload backlog; live history rows skipped until Wi-Fi catches up.");
  }
}

int firebaseSend(const char *method, const char *path, const char *body) {
  String url = String(FIREBASE_URL) + path + ".json";
  if (FIREBASE_AUTH[0]) url += String("?auth=") + FIREBASE_AUTH;
  // Always start from a clean TLS socket. Reusing a connection that Firebase
  // has already closed leaves the client stuck on "connection refused".
  secureClient.stop();
  if (!http.begin(secureClient, url)) return -1;
  http.addHeader("Content-Type", "application/json");
  int code = http.sendRequest(method, (uint8_t *)body, strlen(body));
  if (code < 200 || code >= 300) {
    String reply = (code > 0) ? http.getString() : http.errorToString(code);
    char tlsError[100] = "";
    if (code < 0) secureClient.lastError(tlsError, sizeof(tlsError));
    Serial.printf("# FB_ERROR,%d,%s,%s,tls=%s,heap=%lu,rssi=%d\n", code, path,
                  reply.c_str(), tlsError, (unsigned long)ESP.getFreeHeap(), WiFi.RSSI());
  }
  http.end();
  secureClient.stop();  // free the ~40 KB TLS buffers after every request
  return code;
}

const char *wifiStatusText() {
  switch (WiFi.status()) {
    case WL_CONNECTED:      return "connected";
    case WL_NO_SSID_AVAIL:  return "network name not found - check WIFI_SSID / use 2.4 GHz";
    case WL_CONNECT_FAILED: return "connect failed - check WIFI_PASSWORD";
    case WL_IDLE_STATUS:    return "connecting";
    case WL_DISCONNECTED:   return "disconnected / still trying";
    default:                return "not connected";
  }
}

// Step-by-step check of every link between the ESP32 and Firebase.
void firebaseTest() {
  if (streaming) { Serial.println("# ERROR: Send stop before fbtest."); return; }
  const char *host = strstr(FIREBASE_URL, "://");
  host = host ? host + 3 : FIREBASE_URL;
  Serial.println("# FBTEST step 1/4: Wi-Fi");
  if (WiFi.status() != WL_CONNECTED) {
    Serial.printf("#   FAIL: %s (SSID \"%s\")\n", wifiStatusText(), WIFI_SSID);
    return;
  }
  Serial.printf("#   OK: ip=%s, rssi=%d dBm (below -80 is too weak), dns=%s\n",
                WiFi.localIP().toString().c_str(), WiFi.RSSI(),
                WiFi.dnsIP().toString().c_str());
  Serial.printf("# FBTEST step 2/4: DNS lookup of %s\n", host);
  IPAddress ip;
  if (!WiFi.hostByName(host, ip)) {
    Serial.println("#   FAIL: name not found. Check the URL, or the network blocks DNS (try a phone hotspot).");
    return;
  }
  Serial.printf("#   OK: %s\n", ip.toString().c_str());
  Serial.println("# FBTEST step 3/4: secure (HTTPS) connection");
  secureClient.stop();
  if (!secureClient.connect(host, 443)) {
    char err[100] = "";
    secureClient.lastError(err, sizeof(err));
    Serial.printf("#   FAIL: %s, heap=%lu. The network may block Firebase (university/office Wi-Fi): try a phone hotspot.\n",
                  err, (unsigned long)ESP.getFreeHeap());
    return;
  }
  secureClient.stop();
  Serial.println("#   OK");
  Serial.println("# FBTEST step 4/4: write /water_quality/test");
  const int code = firebaseSend("PUT", "/water_quality/test",
                                "{\"ok\":true,\"at\":{\".sv\":\"timestamp\"}}");
  if (code >= 200 && code < 300) {
    Serial.println("#   OK: Firebase write works. Look for water_quality/test in the console.");
  } else if (code == 401 || code == 403) {
    Serial.println("#   FAIL: permission denied. Fix the database Rules or FIREBASE_AUTH.");
  } else if (code == 404) {
    Serial.println("#   FAIL: database not found. Copy the exact URL from the Realtime Database page.");
  } else {
    Serial.printf("#   FAIL: HTTP %d (see FB_ERROR line above).\n", code);
  }
}

// While a session runs, only upload in the quiet part of the 5 s interval.
bool uploadWindowOpen(uint32_t now) {
  if (!streaming && !liveRunning()) return true;
  return uint32_t(now - lastStartMs) < INTERVAL_MS - UPLOAD_GUARD_MS;
}

void serviceFirebase() {
  if (!wifiEnabled) return;
  const bool connected = WiFi.status() == WL_CONNECTED;
  if (connected != wifiWasConnected) {
    wifiWasConnected = connected;
    if (connected) {
      Serial.printf("# WIFI_CONNECTED,ip=%s,rssi=%d\n",
                    WiFi.localIP().toString().c_str(), WiFi.RSSI());
    } else {
      Serial.println("# WIFI_LOST; rows are kept in the upload queue.");
    }
  }
  static uint32_t lastWifiWaitMsg = 0;
  if (!connected && (queueCount || latestPending) && millis() - lastWifiWaitMsg > 15000UL) {
    lastWifiWaitMsg = millis();
    Serial.printf("# FB_WAITING: no Wi-Fi (%s); %u rows waiting to upload.\n",
                  wifiStatusText(), queueCount);
  }
  if (!connected || (!queueCount && !latestPending)) return;
  const uint32_t now = millis();
  if (int32_t(now - nextUploadAttemptMs) < 0 || !uploadWindowOpen(now)) return;

  int code;
  if (queueCount) {
    UploadItem &item = uploadQueue[queueHead];
    if (item.liveKey[0]) {
      // One request writes the same reading to /latest and /live/<date>/<time>.
      String wrapped;
      wrapped.reserve(2 * strlen(item.body) + 64);
      wrapped = "{\"latest\":";
      wrapped += item.body;
      wrapped += ",\"live/";
      wrapped += item.liveKey;
      wrapped += "\":";
      wrapped += item.body;
      wrapped += "}";
      code = firebaseSend(item.method, item.path, wrapped.c_str());
    } else {
      code = firebaseSend(item.method, item.path, item.body);
    }
    const bool ok = code >= 200 && code < 300;
    if (ok) {
      ++uploadedCount;
      Serial.printf("# FB_OK,uploaded %s (still waiting: %u)\n", item.path, queueCount - 1);
    }
    if (ok || code == 400) {  // 400 = malformed; retrying will never succeed
      if (!ok) ++droppedCount;
      queueHead = (queueHead + 1) % UPLOAD_QUEUE_SIZE;
      --queueCount;
    }
  } else {
    code = firebaseSend("PUT", "/water_quality/latest", latestBody);
    if (code >= 200 && code < 300) {
      latestPending = false;
      Serial.printf("# FB_OK,uploaded /water_quality/latest (total uploads: %lu)\n",
                    (unsigned long)uploadedCount);
    }
  }
  lastHttpCode = code;
  if (code >= 200 && code < 300) {
    consecutiveFailures = 0;
  } else {
    nextUploadAttemptMs = millis() + RETRY_BACKOFF_MS;
    // Network-level failures several times in a row: restart the Wi-Fi link.
    if (code < 0 && ++consecutiveFailures >= 5 && wifiEnabled) {
      consecutiveFailures = 0;
      Serial.println("# FB_WARN: repeated connection failures; reconnecting Wi-Fi.");
      WiFi.disconnect();
      WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    }
    if ((code == 401 || code == 403) && millis() - lastAuthWarnMs > 30000UL) {
      lastAuthWarnMs = millis();
      Serial.println("# FB_ERROR: Permission denied. Set FIREBASE_AUTH or allow writes to /water_quality in the database rules.");
    }
  }
}

void showNetwork() {
  const bool connected = WiFi.status() == WL_CONNECTED;
  char t[40];
  jsonTimeNow(t, sizeof(t));
  Serial.printf("# WIFI,ssid=%s,status=%s,ip=%s,rssi=%d\n", WIFI_SSID,
                wifiStatusText(),
                connected ? WiFi.localIP().toString().c_str() : "-",
                connected ? WiFi.RSSI() : 0);
  Serial.printf("# FB,url=%s,time=%s,queued=%u,latest_pending=%s,uploaded=%lu,dropped=%lu,last_http=%d,heap=%lu\n",
                FIREBASE_URL, t, queueCount, latestPending ? "yes" : "no",
                (unsigned long)uploadedCount, (unsigned long)droppedCount, lastHttpCode,
                (unsigned long)ESP.getFreeHeap());
}

// Tell the dashboard whether the device is running or stopped.
void queueDeviceState(const char *state) {
  char body[120];
  snprintf(body, sizeof(body), "{\"state\":\"%s\",\"at\":{\".sv\":\"timestamp\"}}", state);
  enqueueUpload("PUT", "/water_quality/device", body, "");
}

void ensureNetwork() {
  if (wifiEnabled) return;
  wifiEnabled = true;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.println("# Wi-Fi switched on again.");
}

// stop / disconnect: no more readings, nothing more sent to Firebase.
void stopEverything(bool wifiOff) {
  const bool wasRunning = streaming || liveMode;
  streaming = false;
  liveMode = false;
  livePaused = false;
  sessionId[0] = '\0';
  // Drop anything still waiting to upload.
  queueHead = queueCount = 0;
  latestPending = false;
  // One last message so the dashboard shows "stopped" (only if online now).
  if (wasRunning && wifiEnabled && WiFi.status() == WL_CONNECTED) {
    firebaseSend("PUT", "/water_quality/device",
                 "{\"state\":\"stopped\",\"at\":{\".sv\":\"timestamp\"}}");
  }
  if (wifiOff && wifiEnabled) {
    wifiEnabled = false;
    WiFi.disconnect(true);
    WiFi.mode(WIFI_OFF);
    wifiWasConnected = false;
  }
  Serial.println(wifiOff ? "# STOPPED + DISCONNECTED: no readings, no uploads, Wi-Fi off."
                         : "# STOPPED: no readings and no uploads to Firebase.");
  Serial.println("# Send liveon for continuous readings, or start for 30 readings.");
}

void setupNetwork() {
  bootId = esp_random();
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);  // non-blocking; serviceFirebase reports status
  configTime(BD_UTC_OFFSET_S, 0, "pool.ntp.org", "time.google.com");
  // Encrypted HTTPS without certificate pinning (simplest for a capstone).
  secureClient.setInsecure();
  secureClient.setHandshakeTimeout(5);  // seconds; ESP32 TLS needs ~1-2 s
  http.setReuse(false);
  http.setConnectTimeout(HTTP_TIMEOUT_MS);
  http.setTimeout(HTTP_TIMEOUT_MS);
}

// ============================ Measurement ================================

float medianOf(float *values, uint8_t count) {
  for (uint8_t i = 1; i < count; ++i) {
    float current = values[i];
    int j = i - 1;
    while (j >= 0 && values[j] > current) {
      values[j + 1] = values[j];
      --j;
    }
    values[j + 1] = current;
  }
  return values[count / 2];
}

float medianVoltageN(uint8_t channel, uint8_t samples) {
  float values[64];
  if (samples > 64) samples = 64;
  for (uint8_t i = 0; i < samples; ++i) {
    values[i] = ads.computeVolts(ads.readADC_SingleEnded(channel));
    delay(2);
  }
  return medianOf(values, samples);
}

float medianVoltage(uint8_t channel) {
  float values[ADC_SAMPLES];
  for (uint8_t i = 0; i < ADC_SAMPLES; ++i) {
    values[i] = ads.computeVolts(ads.readADC_SingleEnded(channel));
    delay(2);
  }
  for (uint8_t i = 1; i < ADC_SAMPLES; ++i) {
    float current = values[i];
    int j = i - 1;
    while (j >= 0 && values[j] > current) {
      values[j + 1] = values[j];
      --j;
    }
    values[j + 1] = current;
  }
  return values[ADC_SAMPLES / 2];
}

float rawTDS(float voltage, float temperatureC) {
  if (!isfinite(voltage) || voltage < 0 || !isfinite(temperatureC)) return NAN;
  const float coefficient = 1.0f + 0.02f * (temperatureC - 25.0f);
  if (coefficient <= 0) return NAN;
  const float v = voltage / coefficient;
  return (133.42f * v * v * v - 255.86f * v * v + 857.39f * v) * 0.5f;
}

// Rolling median of the last TURB_FILTER_N turbidity signals: a single bubble
// or bump cannot move the result, but a real change shows within ~15 s.
float turbHistory[TURB_FILTER_N];
uint8_t turbHistoryN = 0, turbHistoryHead = 0;

float filteredTurbidityVoltage(float v) {
  turbHistory[turbHistoryHead] = v;
  turbHistoryHead = (turbHistoryHead + 1) % TURB_FILTER_N;
  if (turbHistoryN < TURB_FILTER_N) ++turbHistoryN;
  float tmp[TURB_FILTER_N];
  for (uint8_t i = 0; i < turbHistoryN; ++i) tmp[i] = turbHistory[i];
  return medianOf(tmp, turbHistoryN);
}

float lastTurbOut = NAN;  // last reported turbidity, for the step limit
float turbSmoothV = NAN;  // smoothed turbidity signal

float measureTurbiditySignal() {
  float tmp[TURB_REF_READINGS];
  for (uint8_t i = 0; i < TURB_REF_READINGS; ++i) {
    tmp[i] = medianVoltageN(TURB_CHANNEL, TURB_ADC_SAMPLES) * TURB_DIVIDER;
  }
  return medianOf(tmp, TURB_REF_READINGS);
}

void resetTurbidityFilter() {
  turbHistoryN = turbHistoryHead = 0;
  lastTurbOut = NAN;
  turbSmoothV = NAN;
}

// Plain-language level, more honest than a precise NTU without a standard.
const char *turbidityLevel(float ntu) {
  if (!isfinite(ntu)) return "NA";
  if (ntu < 25) return "Clear";
  if (ntu < 100) return "Slightly cloudy";
  if (ntu < 500) return "Cloudy";
  return "Very cloudy";
}

// Turbidity: two-point calibration if a standard was measured; otherwise an
// estimate from the DFRobot SEN0189 curve. Never blocks the other sensors.
void computeTurbidity(Measurement &m) {
  m.turbLevel = "NA";
  m.turbSignalPct = NAN;
  if (!channelOK(m.a1) || m.a1 * TURB_DIVIDER <= 0.02f) {
    m.turb = m.turbUnclipped = NAN;
    m.turbQ = "invalid_adc";
    return;
  }
  // Spike filter (median of 3), then smoothing of the real signal.
  const float vm = filteredTurbidityVoltage(m.a1 * TURB_DIVIDER);
  turbSmoothV = isfinite(turbSmoothV) ? turbSmoothV + TURB_SMOOTHING * (vm - turbSmoothV) : vm;
  const float vRaw = turbSmoothV;
  // Auto-learn the direction: if the signal stays clearly ABOVE the clear-water
  // reference for 4 readings (20 s), this sensor's signal rises in cloudy water.
  if (turbClearRefReady() && isnan(turbDir)) {
    if (vRaw > turb0V * (1.0f + TURB_AUTODIR_FRAC)) {
      if (++turbUpCount >= 4) {
        turbDir = 1.0f;
        prefs.putFloat("turbdir", turbDir);
        Serial.println("# TURBIDITY: this sensor's signal goes UP in cloudy water; direction learned and saved.");
        Serial.println("#   (If this was clean water instead, send calturb0 in clean water and calturbmud in muddy water.)");
      }
    } else {
      turbUpCount = 0;
    }
  }
  const float dir = isnan(turbDir) ? -1.0f : turbDir;
  // v = signal mirrored so that "cloudier" is always "lower than turb0V".
  const float v = (dir < 0 || !turbClearRefReady()) ? vRaw : 2.0f * turb0V - vRaw;
  m.turbSignalPct = turbClearRefReady() ? 100.0f * v / turb0V : NAN;
  if (turbClearRefReady() && v > turb0V * 1.005f && !isnan(turbDir)) {
    warnEvery(W_TURB_REF, 60000UL,
              "# WARN: This water reads CLEARER than your clear-water reference, so turbidity is 0. "
              "If it is not clean water, redo calturb0 in clean water.");
  }
  if (turbReady()) {
    m.turbUnclipped = (vRaw - turb0V) * turbStdNTU / (turbStdV - turb0V);
    m.turbQ = "calibrated";
    m.turb = fminf(TURB_MAX_NTU, fmaxf(0.0f, m.turbUnclipped));
  } else {
    // Soft noise band: the scale starts at the edge of the clear-water noise,
    // so values rise smoothly from 0 (1, 2, 5, 10 ...) instead of jumping.
    float vAdj = v;
    if (turbClearRefReady()) vAdj = fminf(v + TURB_DEADBAND_V, turb0V);
    float veq = turbClearRefReady() ? vAdj * (TURB_CURVE_CLEAR_V / turb0V) : vAdj;
    if (veq < TURB_CURVE_MIN_V) veq = TURB_CURVE_MIN_V;  // curve peaks here (~3000 NTU)
    m.turbUnclipped = -1120.4f * veq * veq + 5742.3f * veq - 4352.9f;
    m.turbQ = turbClearRefReady() ? "estimate" : "estimate_no_clear_ref";
    if (turbClearRefReady() && vAdj >= turb0V) m.turb = 0.0f;  // clear water
    else m.turb = fminf(TURB_MAX_NTU, fmaxf(0.0f, m.turbUnclipped));
  }
  // Step limit, then hard range 0..1000 NTU.
  if (isfinite(lastTurbOut)) {
    m.turb = fminf(lastTurbOut + TURB_MAX_STEP_NTU,
                   fmaxf(lastTurbOut - TURB_MAX_STEP_NTU, m.turb));
  }
  m.turb = roundf(10.0f * fminf(TURB_MAX_NTU, fmaxf(0.0f, m.turb))) / 10.0f;  // 1 decimal
  lastTurbOut = m.turb;
  m.turbLevel = turbidityLevel(m.turb);
}

Measurement acquire() {
  Measurement m;
  temperatureSensor.requestTemperatures();  // waits for a completed conversion
  m.rawTemp = temperatureSensor.getTempCByIndex(0);
  if (m.rawTemp == DEVICE_DISCONNECTED_C || !isfinite(m.rawTemp) ||
      m.rawTemp < -55 || m.rawTemp > 125) m.rawTemp = NAN;
  m.temp = isfinite(m.rawTemp) ? m.rawTemp + tempOffset : NAN;
  m.tempQ = !isfinite(m.temp) ? "sensor_missing" : (tempOffset != 0 ? "calibrated" : "ok");
  m.a0 = medianVoltage(PH_CHANNEL);
  m.a1 = medianVoltageN(TURB_CHANNEL, TURB_ADC_SAMPLES);
  m.a3 = medianVoltage(TDS_CHANNEL);

  // pH: needs cal7 + cal4; otherwise NA (other sensors unaffected).
  if (!channelOK(m.a0)) { m.ph = NAN; m.phQ = "invalid_adc"; }
  else if (!phReady()) { m.ph = NAN; m.phQ = "not_calibrated"; }
  else {
    m.ph = 7.0f + (m.a0 * PH_DIVIDER - ph7V) * (4.0f - 7.0f) / (ph4V - ph7V);
    m.phQ = "calibrated";
    if (m.ph < 0 || m.ph > 14) { m.ph = NAN; m.phQ = "out_of_range"; }
  }

  computeTurbidity(m);

  // TDS: default DFRobot factor 1.0 until caltds; 25 C if no temperature.
  if (!channelOK(m.a3)) { m.tds = NAN; m.tdsQ = "invalid_adc"; }
  else {
    const bool hasTemp = isfinite(m.temp);
    const float raw = rawTDS(m.a3, hasTemp ? m.temp : 25.0f);
    m.tds = raw * (tdsReady() ? tdsFactor : 1.0f);
    m.tdsQ = tdsReady() ? (hasTemp ? "calibrated" : "calibrated_no_temp_comp")
                        : (hasTemp ? "default_factor" : "default_factor_no_temp_comp");
  }
  m.phTr = m.turbTr = m.tempTr = m.tdsTr = "NA";
  m.phD = m.turbD = m.tempD = m.tdsD = NAN;
  m.phAvg = m.turbAvg = m.tempAvg = m.tdsAvg = NAN;
  return m;
}

// Adds x to the 30 s window. Returns STABLE / RISING / FALLING / UNSTABLE
// (SETTLING until 3 readings exist; NA if x is missing).
const char *updateTrend(Trend &t, float x, float threshold, float &delta, float &avg) {
  delta = NAN;
  avg = NAN;
  if (!isfinite(x)) return "NA";
  if (t.n) delta = x - t.v[(t.head + TREND_N - 1) % TREND_N];
  t.v[t.head] = x;
  t.head = (t.head + 1) % TREND_N;
  if (t.n < TREND_N) ++t.n;
  float lo = x, hi = x, sum = 0;
  for (uint8_t i = 0; i < t.n; ++i) {
    const float y = t.v[(t.head + TREND_N - 1 - i) % TREND_N];
    lo = fminf(lo, y);
    hi = fmaxf(hi, y);
    sum += y;
  }
  avg = sum / t.n;
  if (t.n < 3) return "SETTLING";
  if (hi - lo <= threshold) return "STABLE";
  const float change = x - t.v[(t.head + TREND_N - t.n) % TREND_N];  // vs oldest
  if (change > threshold) return "RISING";
  if (change < -threshold) return "FALLING";
  return "UNSTABLE";
}

void updateTrends(Measurement &m) {
  m.phTr = updateTrend(phTrend, m.ph, PH_STABLE, m.phD, m.phAvg);
  m.turbTr = updateTrend(turbTrend, m.turb,
                         isfinite(m.turb) ? fmaxf(TURB_STABLE_MIN, TURB_STABLE_FRAC * m.turb) : 0,
                         m.turbD, m.turbAvg);
  m.tempTr = updateTrend(tempTrend, m.temp, TEMP_STABLE, m.tempD, m.tempAvg);
  m.tdsTr = updateTrend(tdsTrend, m.tds,
                        isfinite(m.tds) ? fmaxf(TDS_STABLE_MIN, TDS_STABLE_FRAC * m.tds) : 0,
                        m.tdsD, m.tdsAvg);
}

void printWarnings(const Measurement &m) {
  if (!strcmp(m.phQ, "invalid_adc"))
    warnEvery(W_ADC_PH, 30000UL, "# WARN: pH sensor signal out of range; pH shown as NA. Check the pH sensor wiring.");
  if (!strcmp(m.turbQ, "invalid_adc"))
    warnEvery(W_ADC_TURB, 30000UL, "# WARN: Turbidity sensor signal out of range; turbidity shown as NA. Check its wiring.");
  if (!strcmp(m.tdsQ, "invalid_adc"))
    warnEvery(W_ADC_TDS, 30000UL, "# WARN: TDS sensor signal out of range; TDS shown as NA. Check the TDS wiring.");
  if (!strcmp(m.phQ, "not_calibrated"))
    warnEvery(W_PH_CAL, 60000UL, "# WARN: pH not calibrated (needs cal7 and cal4); pH shown as NA.");
  if (!strcmp(m.phQ, "out_of_range"))
    warnEvery(W_PH_RANGE, 30000UL, "# WARN: pH computed outside 0-14; check probe and redo cal7/cal4.");
  if (isfinite(m.ph) && (m.ph < 4 || m.ph > 7))
    warnEvery(W_PH_BRACKET, 60000UL, "# WARN: pH outside the 4-7 calibration range; value is extrapolated.");
  if (!strcmp(m.turbQ, "estimate"))
    warnEvery(W_TURB_EST, 60000UL, "# NOTE: Turbidity is an ESTIMATE (no NTU standard). Changes/trend are meaningful; absolute NTU is approximate.");
  if (!strcmp(m.turbQ, "estimate_no_clear_ref"))
    warnEvery(W_TURB_EST, 60000UL, "# NOTE: Turbidity is a rough ESTIMATE. Put the sensor in clean clear water and send calturb0 to improve it.");
  if (isfinite(m.turbUnclipped) && m.turbUnclipped < 0)
    warnEvery(W_TURB_NEG, 60000UL, "# WARN: Turbidity below the clear-water reference; shown as 0 NTU.");
  if (isfinite(m.turbUnclipped) && m.turbUnclipped >= TURB_MAX_NTU)
    warnEvery(W_TURB_HIGH, 60000UL, "# WARN: Turbidity above 1000 NTU; shown as 1000 NTU (upper limit).");
  if (!strncmp(m.tdsQ, "default_factor", 14))
    warnEvery(W_TDS_DEFAULT, 60000UL, "# NOTE: TDS uses the default DFRobot formula (not calibrated with caltds).");
  if (!isfinite(m.temp))
    warnEvery(W_TEMP_MISSING, 30000UL, "# WARN: DS18B20 temperature missing (NA); TDS uses 25 °C compensation.");
  if (isfinite(m.tds) && m.tds > 1000)
    warnEvery(W_TDS_RANGE, 60000UL, "# WARN: TDS above 1000 ppm (outside SEN0244 nominal range).");
}

// Short label after a value that is not from a full calibration.
const char *qualityTag(const char *q) {
  if (!strncmp(q, "estimate", 8)) return " (estimate)";
  if (!strncmp(q, "default_factor", 14)) return " (uncalibrated)";
  if (!strcmp(q, "calibrated_no_temp_comp")) return " (no temp. compensation)";
  return "";
}

// "pH = 7.02", "Turbidity = 44.53 NTU (estimate)", "TDS = NA"
void printValue(const char *name, float v, const char *unit, const char *quality, bool last) {
  if (isfinite(v)) Serial.printf("%s = %.2f%s%s", name, v, unit, qualityTag(quality));
  else Serial.printf("%s = NA", name);
  Serial.print(last ? "\n" : " | ");
}

// "pH: STABLE (+0.01)"
void printTrend(const char *name, const char *trend, float d, const char *unit, bool last) {
  if (isfinite(d)) Serial.printf("%s: %s (%+.2f%s)", name, trend, d, unit);
  else Serial.printf("%s: %s", name, trend);
  Serial.print(last ? "\n" : " | ");
}

bool outputMeasurement(Measurement *out) {
  Measurement m = acquire();
  updateTrends(m);
  printWarnings(m);
  if (!isfinite(m.ph) && !isfinite(m.turb) && !isfinite(m.temp) && !isfinite(m.tds)) {
    Serial.println("# WARN: No sensor produced a value this time; check power and ADS1115 wiring.");
    return false;
  }
  // DATA order is unchanged for the PC logger; a missing value is written as NA.
  char p[16], tu[16], te[16], td[16];
  fmtNum(p, sizeof(p), m.ph, 2, "NA");
  fmtNum(tu, sizeof(tu), m.turb, 2, "NA");
  fmtNum(te, sizeof(te), m.temp, 2, "NA");
  fmtNum(td, sizeof(td), m.tds, 2, "NA");
  Serial.printf("DATA,%s,%s,%s,%s\n", p, tu, te, td);
  // Human-readable copy (starts with # so the PC logger ignores it).
  Serial.print("# RESULT | ");
  printValue("pH", m.ph, "", m.phQ, false);
  if (isfinite(m.turb)) {
    Serial.printf("Turbidity = %.1f NTU (%s, %s) | ", m.turb, m.turbLevel,
                  m.turbQ[0] == 'c' ? "calibrated" : "estimate");
  } else {
    printValue("Turbidity", m.turb, " NTU", m.turbQ, false);
  }
  printValue("Temperature", m.temp, " °C", m.tempQ, false);
  printValue("TDS", m.tds, " ppm", m.tdsQ, true);
  Serial.print("# TREND  | ");
  printTrend("pH", m.phTr, m.phD, "", false);
  printTrend("Turbidity", m.turbTr, m.turbD, " NTU", false);
  printTrend("Temperature", m.tempTr, m.tempD, " °C", false);
  printTrend("TDS", m.tdsTr, m.tdsD, " ppm", true);
  if (out) *out = m;
  return true;
}

// ============================ Calibration ================================

void showCalibration() {
  Serial.printf("# CAL,pH7_V=%.6f,pH4_V=%.6f,Turb0_V=%.6f,TurbStandard_V=%.6f,TurbStandard_NTU=%.2f,TDSfactor=%.6f,TempOffset_C=%.4f\n",
                ph7V, ph4V, turb0V, turbStdV, turbStdNTU, tdsFactor, tempOffset);
  Serial.printf("# CAL_STATUS,pH=%s,Turbidity=%s,TDS=%s\n",
                phReady() ? "READY" : "MISSING (pH shown as NA)",
                turbReady() ? "READY (2-point)"
                    : turbClearRefReady() ? "ESTIMATE (clear-water reference)"
                                          : "ESTIMATE (no reference; send calturb0 in clear water)",
                tdsReady() ? "READY" : "DEFAULT FORMULA (not calibrated)");
}

void showCalStatus() {
  Serial.printf("# CAL_STATUS | pH: %s | Turbidity: %s | TDS: %s\n",
                phReady() ? "calibrated" : "NOT calibrated (shown as NA)",
                turbReady() ? "calibrated"
                    : turbClearRefReady() ? (isnan(turbDir) ? "estimate (send calturbmud in muddy water)"
                                                            : "estimate (no NTU standard)")
                                          : "estimate (send calturb0 in clear water)",
                tdsReady() ? "calibrated" : "default formula");
}

void loadCalibration() {
  ph7V = prefs.getFloat("ph7v", NAN);
  ph4V = prefs.getFloat("ph4v", NAN);
  turb0V = prefs.getFloat("turb0", NAN);
  turbStdV = prefs.getFloat("turbv", NAN);
  turbStdNTU = prefs.getFloat("turbntu", NAN);
  tdsFactor = prefs.getFloat("tdsf", NAN);
  tempOffset = prefs.getFloat("tempoff", 0.0f);
  turbDir = prefs.getFloat("turbdir", NAN);
  if (!(turbDir == 1.0f || turbDir == -1.0f)) turbDir = NAN;
  if (!isfinite(tempOffset) || fabsf(tempOffset) > 10) tempOffset = 0;
}

bool saveValue(const char *key, float value) {
  if (prefs.putFloat(key, value) != sizeof(float)) {
    Serial.println("# ERROR: Could not save calibration to ESP32 flash.");
    return false;
  }
  return true;
}

float commandNumber(const String &cmd) {
  const String argument = cmd.substring(cmd.indexOf('=') + 1);
  char *end = nullptr;
  const float value = strtof(argument.c_str(), &end);
  if (end == argument.c_str() || *end != '\0' || !isfinite(value)) return NAN;
  return value;
}

void calibrate(const String &cmd) {
  if (streaming) {
    Serial.println("# ERROR: Send stop before calibration.");
    return;
  }
  Measurement m = acquire();
  const float needed = (cmd == "cal7" || cmd == "cal4") ? m.a0
                     : cmd.startsWith("calturb") ? m.a1
                     : cmd.startsWith("caltds") ? m.a3 : 1.0f;
  if (!channelOK(needed)) {
    Serial.println("# ERROR: The ADC channel for this sensor is invalid; check its wiring/divider.");
    return;
  }
  bool saved = false;
  if (cmd == "cal7" || cmd == "cal4") {
    const float v = m.a0 * PH_DIVIDER;
    if (v <= 0.02f || (cmd == "cal4" && isfinite(ph7V) && fabsf(v - ph7V) < 0.05f) ||
        (cmd == "cal7" && isfinite(ph4V) && fabsf(v - ph4V) < 0.05f)) {
      Serial.println("# ERROR: pH references invalid or too similar; use separate pH 7 and 4 buffers.");
      return;
    }
    if (cmd == "cal7") { saved = saveValue("ph7v", v); if (saved) ph7V = v; }
    else { saved = saveValue("ph4v", v); if (saved) ph4V = v; }
  } else if (cmd == "calturb0") {
    Serial.println("# Measuring clear-water reference (keep the sensor still, about 5 s)...");
    const float v = measureTurbiditySignal();
    resetTurbidityFilter();
    turbUpCount = 0;
    if (v <= 0.02f) { Serial.println("# ERROR: Turbidity signal near zero."); return; }
    saved = saveValue("turb0", v);
    if (saved) {
      turb0V = v;
      // A new zero invalidates the previous standard until it is measured again.
      saved = saveValue("turbv", NAN) && saved;
      turbStdV = NAN;
      Serial.println("# Clear-water reference saved. Turbidity now shows an ESTIMATE; no NTU standard needed.");
    }
  } else if (cmd == "calturbmud") {
    // Learns which way the signal moves, using any clearly muddy/cloudy water.
    if (!turbClearRefReady()) {
      Serial.println("# ERROR: Do calturb0 in clean water first, then calturbmud in muddy water.");
      return;
    }
    Serial.println("# Measuring muddy water (stir it, keep the sensor still, about 5 s)...");
    const float v = measureTurbiditySignal();
    const float change = (v - turb0V) / turb0V;
    if (fabsf(change) < TURB_MIN_RESPONSE) {
      Serial.printf("# ERROR: The turbidity sensor barely changed (%.2f%%) between clean and muddy water.\n",
                    100.0f * change);
      Serial.println("# Check: 1) the small switch on the turbidity board is on 'A' (analog), not 'D';");
      Serial.println("#        2) the gap between the two probe legs is fully in the water, no bubbles;");
      Serial.println("#        3) the water is really cloudy (stir the mud just before measuring);");
      Serial.println("#        4) wiring: sensor A out -> divider -> ADS1115 A1, 5V and GND connected.");
      return;
    }
    turbDir = change > 0 ? 1.0f : -1.0f;
    saved = saveValue("turbdir", turbDir);
    resetTurbidityFilter();
    Serial.printf("# Turbidity direction learned: signal goes %s in cloudy water (changed %.1f%%).\n",
                  turbDir > 0 ? "UP" : "DOWN", 100.0f * change);
  } else if (cmd.startsWith("calturb=")) {
    const float standard = commandNumber(cmd), v = m.a1 * TURB_DIVIDER;
    if (!isfinite(standard) || standard <= 0 || !isfinite(turb0V) ||
        v <= 0.02f || fabsf(v - turb0V) < TURB_MIN_SPAN_V) {
      Serial.println("# ERROR: The standard does not read differently from your clear-water reference.");
      Serial.println("# Check: calturb0 done in clean clear water? Standard well mixed, no bubbles, sensor fully immersed?");
      return;
    }
    saved = saveValue("turbv", v);
    saved = saveValue("turbntu", standard) && saved;
    if (saved) { turbStdV = v; turbStdNTU = standard; }
  } else if (cmd.startsWith("caltds=")) {
    const float standard = commandNumber(cmd), raw = rawTDS(m.a3, m.temp);
    const float factor = standard / raw;
    if (!isfinite(standard) || standard <= 0 || standard > 1000 ||
        !isfinite(raw) || raw < 5 || !isfinite(factor) || factor < 0.1f || factor > 10) {
      Serial.println("# ERROR: Invalid TDS calibration; use the labelled ppm standard and valid temperature.");
      return;
    }
    saved = saveValue("tdsf", factor);
    if (saved) tdsFactor = factor;
  } else if (cmd.startsWith("caltemp=")) {
    const float reference = commandNumber(cmd), offset = reference - m.rawTemp;
    if (!isfinite(reference) || !isfinite(m.rawTemp) || fabsf(offset) > 10 ||
        reference < -55 || reference > 125) {
      Serial.println("# ERROR: Invalid temperature reference or offset larger than 10 C.");
      return;
    }
    saved = saveValue("tempoff", offset);
    if (saved) {
      tempOffset = offset;
      // Compensation changed: recalibrate TDS instead of silently reusing its factor.
      saved = saveValue("tdsf", NAN) && saved;
      tdsFactor = NAN;
    }
  } else {
    Serial.println("# ERROR: Unknown calibration command; use help.");
    return;
  }
  if (saved) Serial.println("# Calibration saved.");
  showCalStatus();
}

// ============================== Commands =================================

void handleCommand(String cmd) {
  cmd.trim();
  cmd.toLowerCase();
  if (!cmd.length()) return;
  if (cmd == "help") {
    Serial.println("# Commands: liveon, start, stop, disconnect, read, showcal, cal7, cal4, calturb0, calturb=20, caltds=750, caltemp=28.50, wifi, fbtest, channels");
    Serial.println("# start/run = 30 readings, 5 s apart. calturb0 = clear-water turbidity reference (no NTU standard needed).");
    Serial.println("# wifi = show Wi-Fi, internet time and Firebase upload queue.");
    Serial.println("# fbtest = check Wi-Fi, DNS, HTTPS and a test write to Firebase, step by step.");
    Serial.println("# liveon = continuous reading + upload every 5 s (also starts by itself at power-up). stop = stop readings and uploads.");
    Serial.println("# disconnect = stop + switch Wi-Fi off. liveon/start switch it back on.");
    Serial.println("# turbcheck = shows whether this water is clearer or cloudier than your clear-water reference.");
    Serial.println("# calturbmud = with the sensor in muddy water: learns which way the turbidity signal moves.");
  } else if (cmd == "turbcheck") {
    // Shows the turbidity sensor responding, without voltages.
    if (!turbClearRefReady()) {
      Serial.println("# TURBCHECK: no clear-water reference yet. Put the sensor in clean water and send calturb0.");
    } else {
      float tmp[5];
      for (uint8_t i = 0; i < 5; ++i) tmp[i] = medianVoltageN(TURB_CHANNEL, TURB_ADC_SAMPLES) * TURB_DIVIDER;
      const float change = 100.0f * (medianOf(tmp, 5) - turb0V) / turb0V;
      Serial.printf("# TURBCHECK: sensor signal changed %+.1f%% from your clear-water reference "
                    "(direction: %s).\n", change,
                    isnan(turbDir) ? "not learned yet, assuming DOWN = cloudier"
                                   : (turbDir > 0 ? "UP = cloudier" : "DOWN = cloudier"));
      if (fabsf(change) < 0.3f) Serial.println("# TURBCHECK: same as clean water, so about 0 NTU is correct.");
      else Serial.println("# TURBCHECK: the sensor sees a difference. In muddy water, send calturbmud to lock the direction.");
    }
  } else if (cmd == "fbtest") {
    firebaseTest();
  } else if (cmd == "stop" || cmd == "liveoff") {
    stopEverything(false);
  } else if (cmd == "disconnect") {
    stopEverything(true);
  } else if (cmd == "showcal") {
    showCalStatus();
  } else if (cmd == "caldetails") {
    showCalibration();  // technical calibration values, only on request
  } else if (cmd == "wifi") {
    showNetwork();
  } else if (cmd == "read") {
    Measurement m;
    if (streaming) Serial.println("# WARN: Wait for this sample to finish or send stop before a manual read.");
    else if (outputMeasurement(&m)) queueReading(m, true);
  } else if (cmd == "channels") {
    for (uint8_t i = 0; i < 4; ++i) Serial.printf("# ADS1115 A%u = %.6f V\n", i, medianVoltage(i));
    Serial.println("# Map: A0=pH/2; A1=turbidity/2; A2=unused; A3=TDS direct.");
  } else if (cmd == "start" || cmd == "run") {
    if (!phReady() || !turbReady() || !tdsReady()) {
      Serial.println("# NOTE: Some sensors are not fully calibrated; their values are marked in RESULT.");
      showCalStatus();
    }
    ensureNetwork();
    if (streaming) endFirebaseSession("restarted");
    queueDeviceState("running");
    streaming = true;
    sampleReadings = 0;
    beginFirebaseSession();
    lastStartMs = millis(); // first acquisition after one full five-second interval
    Serial.println("# STARTED,interval_ms=5000,target=30");
  } else if (cmd == "liveon") {
    ensureNetwork();
    if (streaming) endFirebaseSession("stopped");
    streaming = false;
    liveMode = true;
    livePaused = false;
    lastStartMs = millis();
    queueDeviceState("running");
    Serial.println("# LIVE: ON - automatic reading + Firebase upload every 5 s (stop to end).");
  } else if (cmd.startsWith("cal")) {
    // Do not upload buffer/standard solutions as if they were water samples.
    if (liveMode && !streaming) {
      livePaused = true;
      livePauseStartMs = millis();
      Serial.println("# LIVE: paused 30 s for calibration, then readings resume by themselves.");
    }
    calibrate(cmd);
  } else {
    Serial.println("# ERROR: Unknown command; use help.");
  }
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.setTimeOut(100);
  if (!ads.begin(0x48, &Wire)) {
    while (true) { Serial.println("# ERROR: ADS1115 not found at 0x48."); delay(2000); }
  }
  ads.setGain(GAIN_ONE);
  ads.setDataRate(RATE_ADS1115_128SPS);
  temperatureSensor.begin();
  temperatureSensor.setResolution(12);
  temperatureSensor.setWaitForConversion(true);
  if (!prefs.begin("wqusb_v1", false)) {
    while (true) { Serial.println("# ERROR: Cannot open calibration storage."); delay(2000); }
  }
  loadCalibration();
  // Always start automatic readings on power-up/reset; "stop" lasts until then.
  liveMode = LIVE_MODE_DEFAULT;
  commandBuffer.reserve(80);
  setupNetwork();
  Serial.println("# READY: Water_Quality_USB v2.0 + Firebase; 115200 baud; Newline.");
  Serial.println(liveMode ? "# LIVE: ON - automatic reading + Firebase upload every 5 s (send stop to end)."
                          : "# LIVE: OFF. Send liveon for continuous readings or start for 30.");
  Serial.println("# DATA order: pH,Turbidity_NTU,Temperature_C,TDS_ppm (NA = missing); PC adds timestamp.");
  showCalStatus();
}

void loop() {
  while (Serial.available()) {
    const char c = static_cast<char>(Serial.read());
    if (c == '\r') continue;
    if (c == '\n') {
      if (!discardCommand) handleCommand(commandBuffer);
      commandBuffer = "";
      discardCommand = false;
    } else if (!discardCommand && commandBuffer.length() < 79) {
      commandBuffer += c;
    } else {
      commandBuffer = "";
      discardCommand = true;
    }
  }
  const uint32_t now = millis();
  if (!streaming && liveRunning() && uint32_t(now - lastStartMs) >= INTERVAL_MS) {
    lastStartMs = now;
    Measurement m;
    if (outputMeasurement(&m)) queueLiveReading(m);
  } else if (streaming && uint32_t(now - lastStartMs) >= INTERVAL_MS) {
    lastStartMs = now;
    Measurement m;
    if (outputMeasurement(&m)) {
      ++sampleReadings;
      queueReading(m, false);
      Serial.printf("# PROGRESS,%u/%u\n", sampleReadings, READINGS_PER_SAMPLE);
      if (sampleReadings >= READINGS_PER_SAMPLE) {
        streaming = false;
        endFirebaseSession("complete");
        Serial.println("# SESSION_DONE");
      }
    }
  }
  serviceFirebase();
  delay(2);
}
