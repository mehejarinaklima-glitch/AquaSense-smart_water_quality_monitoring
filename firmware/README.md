# AquaSense ESP32 firmware

Arduino sketch for the AquaSense sensor node. It reads pH, TDS, turbidity and temperature,
prints every reading over **USB serial** and uploads it to **Firebase Realtime Database** over Wi-Fi.
The AquaSense web app's *Live monitor* can read either source.

## Hardware

| Part | Connection |
|---|---|
| ESP32 dev board | — |
| ADS1115 16-bit ADC | VDD → 3V3, GND → GND, SDA → GPIO 21, SCL → GPIO 22, ADDR → GND (0x48) |
| pH sensor | 5 V power; signal → 10 kΩ / 10 kΩ divider → ADS1115 **A0** |
| Turbidity sensor (DFRobot SEN0189) | 5 V power; signal → *separate* 10 kΩ / 10 kΩ divider → **A1** |
| TDS sensor (DFRobot SEN0244) | 3V3 power; signal → **A3** directly (A2 unused) |
| DS18B20 temperature probe | 3V3 power; DATA → GPIO 4 with 4.7 kΩ pull-up to 3V3 |

All grounds common. ADS1115 inputs must stay between 0 and 3.3 V — keep the dividers on the 5 V sensors.

## Libraries (Arduino Library Manager)

- Adafruit ADS1X15
- OneWire
- DallasTemperature
- ESP32 board package (provides `WiFi`, `HTTPClient`, `Preferences`)

## Setup

1. Open `AquaSense_ESP32/AquaSense_ESP32.ino` in the Arduino IDE.
2. Edit the block marked **EDIT THESE BEFORE UPLOADING**:
   ```cpp
   const char *WIFI_SSID     = "YOUR_WIFI_SSID";
   const char *WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
   const char *FIREBASE_URL  = "https://<your-project>-default-rtdb.firebaseio.com";
   const char *FIREBASE_AUTH = "";   // database secret, only if your rules require it
   ```
   **Never commit real Wi-Fi passwords or database secrets.**
3. Select your ESP32 board and port, then upload.
4. Open the Serial Monitor at **115200 baud, Newline**.

## Serial commands

| Command | What it does |
|---|---|
| `help` | List commands |
| `read` | Take one reading now |
| `start` / `run` | Record a 30-reading session, 5 s apart |
| `stop` | Stop readings and uploads until `liveon`, `start` or reset |
| `disconnect` | Same as `stop` and switches Wi-Fi off |
| `liveon` / `liveoff` | Continuous live mode (a reading every 5 s) on / off |
| `wifi`, `fbtest` | Wi-Fi status / test a Firebase upload |
| `channels`, `showcal` | Raw ADC channels / stored calibration |
| `cal7`, `cal4` | pH calibration in pH 7 and pH 4 buffers |
| `calturb0`, `calturb=20` | Turbidity: clear-water reference / known NTU standard |
| `caltds=750`, `caltemp=28.50` | TDS and temperature calibration to a known value |

Calibration is stored in the ESP32's flash (NVS) and survives restarts.

## Data written to Firebase

```
/water_quality/latest                      most recent reading
/water_quality/live/<date>/<time>          continuous live readings
/water_quality/sessions/<session>/info     session start / end
/water_quality/sessions/<session>/readings/01..30
/water_quality/manual/<id>                 readings from the "read" command
```

Uploads are queued in RAM and retried when Wi-Fi returns, outside the sampling window so
timing stays at exactly 5 s.

## Known limitation — turbidity

Without an NTU calibration standard, turbidity is an **estimate** from the DFRobot SEN0189 curve,
referenced to your clear-water voltage (`calturb0`). If the turbidity value stays at 0 for every
sample, check that the sensor has 5 V power, that its A/D switch is on **A** (analog), and that the
divider output reaches ADS1115 A1.

## Credits

TDS conversion follows the DFRobot SEN0244 example (GNU LGPL); the original notice is kept in the sketch.
