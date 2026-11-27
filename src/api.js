import localforage from 'localforage';
import { v4 as uuidv4 } from 'uuid';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { classifySample } from './utils/whoKebsRule';

// ── Storage Configuration ──
localforage.config({
  name: 'WaterQualityDashboard',
  storeName: 'files_store'
});

export const WS_URL = "ws://localhost:4000"; // Mock WS URL

// Normalize column names
function normalizeColumnName(col) {
    const lower = col.toLowerCase().trim().replace(/[\s_-]+/g, "_");
    const map = {
        ph: "pH", "p_h": "pH",
        tds: "TDS_ppm", tds_ppm: "TDS_ppm", "tds_(ppm)": "TDS_ppm", "tds(ppm)": "TDS_ppm", tdsppm: "TDS_ppm",
        turbidity: "Turbidity_NTU", turbidity_ntu: "Turbidity_NTU", "turbidity_(ntu)": "Turbidity_NTU", turbidityntu: "Turbidity_NTU", turb: "Turbidity_NTU",
        temperature: "Temperature_C", temperature_c: "Temperature_C", "temperature_(c)": "Temperature_C", temp: "Temperature_C", temp_c: "Temperature_C", "temp_(°c)": "Temperature_C", "temperature_(°c)": "Temperature_C",
        sample_id: "Sample_ID", sampleid: "Sample_ID", sample: "Sample_ID", id: "Sample_ID",
        sample_name: "Sample_Name", samplename: "Sample_Name", name: "Sample_Name",
        label: "Label",
        // Optional location + time columns (used by the sampling-site map)
        latitude: "Latitude", lat: "Latitude",
        longitude: "Longitude", lon: "Longitude", lng: "Longitude", long: "Longitude",
        location: "Location", site: "Location", site_name: "Location", area: "Location", place: "Location", sampling_site: "Location", station: "Location",
        timestamp: "Timestamp", time: "Timestamp", datetime: "Timestamp", date_time: "Timestamp", date: "Timestamp",
    };
    return map[lower] || col;
}

function normalizeRow(rawRow) {
    const normalized = {};
    for (const [key, value] of Object.entries(rawRow)) {
        const normalKey = normalizeColumnName(key);
        // Empty cells stay empty (null) instead of silently becoming 0.
        if (value === null || value === undefined || (typeof value === "string" && value.trim() === "")) {
            normalized[normalKey] = null;
        } else {
            normalized[normalKey] = isNaN(Number(value)) ? value : Number(value);
        }
    }
    return normalized;
}

// Excel stores dates as day serials (e.g. 46262.36); CSVs usually hold text.
function toIsoTime(v) {
    if (v == null || v === "") return null;
    if (typeof v === "number" && v > 20000 && v < 80000) {
        const ms = Math.round((v - 25569) * 86400 * 1000);
        return new Date(ms).toISOString();
    }
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function processRows(rawRows) {
    const rows = rawRows.map(normalizeRow);
    const results = rows
        .filter((r) => r.pH != null && r.TDS_ppm != null && r.Turbidity_NTU != null)
        .map((r, idx) => {
            const measurements = {
                pH: Number(r.pH),
                TDS_ppm: Number(r.TDS_ppm),
                Turbidity_NTU: Number(r.Turbidity_NTU),
                // Temperature is optional: keep it empty when not recorded.
                Temperature_C: r.Temperature_C == null ? null : Number(r.Temperature_C),
            };

            if ([measurements.pH, measurements.TDS_ppm, measurements.Turbidity_NTU].some((v) => !Number.isFinite(v))) return null;
            if (measurements.Temperature_C !== null && !Number.isFinite(measurements.Temperature_C)) measurements.Temperature_C = null;

            const classification = classifySample(measurements);
            return {
                sampleId: r.Sample_ID || r.sample_id || `Sample-${idx + 1}`,
                sampleName: r.Sample_Name || r.sample_name || "",
                originalLabel: r.Label || null,
                location: (r.Location != null || r.Latitude != null || r.Longitude != null)
                    ? { name: r.Location != null ? String(r.Location) : "", lat: r.Latitude ?? null, lon: r.Longitude ?? null }
                    : null,
                timestamp: toIsoTime(r.Timestamp),
                ...classification,
            };
        })
        .filter(Boolean);

    const summary = {
        total: results.length,
        safe: results.filter((r) => r.label === "Safe").length,
        unsafe: results.filter((r) => r.label === "Unsafe").length,
        lowerConcern: results.filter((r) => r.concernStatus === "Lower Screening Concern").length,
        reviewRequired: results.filter((r) => r.concernStatus === "Review Required").length,
        higherConcern: results.filter((r) => r.concernStatus === "Higher Screening Concern").length,
    };

    return { summary, rows: results };
}

// ── Upload ──
export const uploadFile = async (file) => {
    return new Promise((resolve, reject) => {
        const ext = file.name.split('.').pop().toLowerCase();
        
        const processData = async (rawRows) => {
            if (!rawRows || rawRows.length === 0) {
                return reject(new Error("File is empty or could not be parsed."));
            }
            
            const { summary, rows } = processRows(rawRows);
            
            if (rows.length === 0) {
                return reject(new Error("No valid rows found. Ensure your file has columns for pH, TDS, Turbidity."));
            }
            
            const fileId = uuidv4();
            const metadata = {
                id: fileId,
                type: "upload",
                originalName: file.name,
                uploadedAt: new Date().toISOString(),
                sampleCount: summary.total,
                safeCount: summary.safe,
                unsafeCount: summary.unsafe,
                summary,
            };
            
            const record = { metadata, summary, rows };
            await localforage.setItem(fileId, record);
            
            // Return every row so charts and the voice summary describe the whole dataset,
            // not only the first page.
            resolve({
                fileId,
                metadata,
                summary,
                rows,
                pagination: { total: rows.length, page: 1, limit: rows.length, returned: rows.length, totalPages: 1 }
            });
        };

        if (ext === 'csv') {
            Papa.parse(file, {
                header: true,
                skipEmptyLines: true,
                complete: (results) => processData(results.data).catch(reject),
                error: (err) => reject(err)
            });
        } else if (ext === 'xlsx' || ext === 'xls') {
            const reader = new FileReader();
            reader.onload = (e) => {
                try {
                    const data = new Uint8Array(e.target.result);
                    const workbook = XLSX.read(data, { type: 'array' });
                    const sheetName = workbook.SheetNames.includes("Data") ? "Data" : workbook.SheetNames[0];
                    const sheet = workbook.Sheets[sheetName];
                    const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: null });
                    processData(rawRows).catch(reject);
                } catch {
                    reject(new Error("This Excel file could not be read. Please check that it is a valid .xlsx or .xls file."));
                }
            };
            reader.onerror = () => reject(new Error("Error reading Excel file."));
            reader.readAsArrayBuffer(file);
        } else {
            reject(new Error("Unsupported file format. Please upload .csv, .xlsx, or .xls"));
        }
    });
};

// ── File Management ──
export const getFiles = async () => {
    const keys = await localforage.keys();
    const files = [];
    for (const key of keys) {
        const item = await localforage.getItem(key);
        if (item && item.metadata) {
            files.push(item.metadata);
        }
    }
    files.sort((a, b) => new Date(b.uploadedAt || b.startedAt) - new Date(a.uploadedAt || a.startedAt));
    return { files };
};

// Default limit is high enough to load whole datasets; the table itself only renders 500 rows at a time.
export const getFileResults = async (id, page = 1, limit = 100000) => {
    const item = await localforage.getItem(id);
    if (!item) throw new Error("File not found.");
    
    let rows = item.rows || [];
    const offset = (page - 1) * limit;
    const paginatedRows = rows.slice(offset, offset + limit);
    
    return {
        fileId: id,
        summary: item.summary,
        metadata: item.metadata,
        ml: item.ml || null,
        rows: paginatedRows,
        pagination: {
            total: rows.length,
            page,
            limit,
            returned: paginatedRows.length,
            totalPages: Math.ceil(rows.length / limit)
        }
    };
};

// Saves the hybrid ML model's results with the dataset, so Analysis shows them again next time.
export const saveMlResult = async (id, result) => {
    if (!id) return;
    const item = await localforage.getItem(id);
    if (!item) return;
    item.ml = result;
    await localforage.setItem(id, item);
};

export const deleteFile = async (id) => {
    await localforage.removeItem(id);
    return { deleted: true, id };
};

// Flat, human-readable CSV (rows are stored with nested objects internally).
export function rowsToCsv(rows) {
    const flat = rows.map((r) => {
        const m = r.measurements || {};
        const bad = (r.contributions || []).filter((c) => !c.withinRange).map((c) => c.parameter).join(" ");
        return {
            Sample_ID: r.sampleId ?? "",
            Sample_Name: r.sampleName ?? "",
            Timestamp: r.timestamp ?? "",
            pH: m.pH ?? "",
            TDS_ppm: m.TDS_ppm ?? "",
            Turbidity_NTU: m.Turbidity_NTU ?? "",
            Temperature_C: m.Temperature_C ?? "",
            Location: r.location?.name ?? "",
            Latitude: r.location?.lat ?? "",
            Longitude: r.location?.lon ?? "",
            Result: r.label ?? "",
            Concern_Status: r.concernStatus ?? "",
            Out_Of_Range: bad,
        };
    });
    return Papa.unparse(flat);
}

export const triggerDownload = async (id) => {
    const item = await localforage.getItem(id);
    if (!item || !item.rows) return;

    // BOM so Excel shows "°" and Bangla text correctly
    const blob = new Blob(["\uFEFF" + rowsToCsv(item.rows)], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const name = (item.metadata.originalName || `download-${id}`).replace(/\.(xlsx?|csv)$/i, "") + ".csv";

    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", name);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const downloadFile = (_id) => {
    // We changed `triggerDownload` to handle the actual download async
    // This is just a dummy to keep existing UI hrefs from crashing if not replaced
    return "#";
};

// ── Serial / USB (REAL HARDWARE via Web Serial API) ──
// Works in Google Chrome / Microsoft Edge on a laptop. Needs https:// or localhost.
// Reads the same lines your Arduino IDE Serial Monitor shows.
//
// Events dispatched on window (the Live monitor page listens to these):
//   "mock-ws-message"  – one parsed reading (name kept for compatibility)
//   "serial-raw"       – every raw line + whether it was understood (for the on-page serial console)
//   "serial-lost"      – the device disconnected / stopped unexpectedly; session already saved

export const SERIAL_BAUD_RATES = [9600, 19200, 38400, 57600, 74880, 115200, 230400];

let serialPort = null;
let serialReader = null;
let readLoopPromise = null;
let serialActive = false;
let serialSession = null; // { id, startedAt, rows, baudRate }

// ── Auto-stop watchdog ──
// If the device stops sending (cable pulled, board reset, sketch stopped from the Arduino IDE,
// Wi-Fi lost), the session is stopped and saved by itself. The wait adapts to how often the
// board normally sends: 3× its usual gap between readings, between 1 and 5 minutes.
const SILENCE_DEFAULT_MS = 3 * 60 * 1000;
const SILENCE_MIN_MS = 60 * 1000;
const SILENCE_MAX_MS = 5 * 60 * 1000;
let lastIngestAt = null;
let ingestTimes = [];
let watchdog = null;

function silenceLimit() {
    if (ingestTimes.length < 3) return SILENCE_DEFAULT_MS;
    const gaps = ingestTimes.slice(1).map((t, i) => t - ingestTimes[i]);
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    return Math.min(SILENCE_MAX_MS, Math.max(SILENCE_MIN_MS, avg * 3));
}

/** For the Live monitor: when the last reading arrived and how long silence is allowed before auto-stop. */
export const getAutoStopInfo = () => ({ lastAt: lastIngestAt, limit: silenceLimit() });

function startWatchdog() {
    stopWatchdog();
    lastIngestAt = Date.now(); // counts from the start of the session until the first reading
    ingestTimes = [];
    watchdog = setInterval(async () => {
        if (!serialSession || !lastIngestAt) return;
        const limit = silenceLimit();
        if (Date.now() - lastIngestAt < limit) return;
        stopWatchdog();
        const res = serialSession.source === "firebase" ? await disconnectFirebase() : await disconnectSerial();
        emit("serial-lost", { sessionId: res.sessionId, rows: res.rows, kind: "silent", limit,
            reason: `No new reading for ${Math.round(limit / 60000 * 10) / 10} min, so the session was stopped and saved.` });
    }, 3000);
}
function stopWatchdog() {
    clearInterval(watchdog);
    watchdog = null;
}
let deviceGone = false;

const emit = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));

// Turn ONE line of Serial text into numbers. Supports 3 styles:
//   1) JSON:      {"sample_id":"S001","ph":7.2,"tds":310,"turbidity":2.5,"temp":27.4}
//   2) Labelled:  Sample: S001, pH: 7.2, TDS: 310 ppm, Turbidity: 2.5 NTU, Temp: 27.4 C
//   3) Plain CSV: 7.2,310,2.5,27.4            (order: pH, TDS, Turbidity, Temperature)
//                 S001,7.2,310,2.5,27.4       (optional sample ID first)
// Sample ID and temperature are optional.
export function parseReading(rawLine) {
    const line = rawLine.trim();
    if (!line) return null;

    let pH = NaN, TDS_ppm = NaN, Turbidity_NTU = NaN, Temperature_C = NaN, sampleId = null;

    if (line.startsWith("{")) {
        try {
            const raw = Object.fromEntries(Object.entries(JSON.parse(line)).map(([k, v]) => [k.toLowerCase(), v]));
            const num = (v) => (v === undefined || v === null || v === "" ? NaN : Number(v));
            pH = num(raw.ph);
            TDS_ppm = num(raw.tds ?? raw.tds_ppm);
            Turbidity_NTU = num(raw.turbidity ?? raw.turbidity_ntu ?? raw.turb ?? raw.ntu);
            Temperature_C = num(raw.temp ?? raw.temperature ?? raw.temperature_c ?? raw.temp_c);
            const sid = raw.sample_id ?? raw.sampleid ?? raw.sample ?? raw.id;
            if (sid !== undefined && sid !== null && String(sid).trim()) sampleId = String(sid).trim();
        } catch { /* not valid JSON, fall through */ }
    }

    if (Number.isNaN(pH)) {
        const grab = (re) => { const m = line.match(re); return m ? parseFloat(m[1]) : NaN; };
        pH = grab(/\bp\.?h\b[^0-9-]*(-?\d+\.?\d*)/i);
        TDS_ppm = grab(/\btds(?:_?ppm)?\b[^0-9-]*(-?\d+\.?\d*)/i);
        Turbidity_NTU = grab(/\bturb\w*[^0-9-]*(-?\d+\.?\d*)/i);
        Temperature_C = grab(/\btemp\w*[^0-9-]*(-?\d+\.?\d*)/i);
        const sm = line.match(/\bsample(?:[ _-]?id)?\s*[:=#]?\s*([A-Za-z]*-?\d+[A-Za-z0-9-]*)/i);
        if (sm) sampleId = sm[1];
    }

    if (Number.isNaN(pH)) {
        let parts = line.split(/[,;\t ]+/).filter(Boolean);
        if (parts.length >= 4 && Number.isNaN(Number(parts[0]))) { sampleId = parts[0]; parts = parts.slice(1); }
        let nums = parts.map(Number);
        // "S001,1,7.21,357,1.31,29.3" → sample ID, reading number, pH, TDS, turbidity, temp (same as the Excel export)
        if (sampleId && nums.length === 5) nums = nums.slice(1);
        if (nums.length >= 3 && nums.length <= 4 && nums.every((n) => !Number.isNaN(n))) {
            [pH, TDS_ppm, Turbidity_NTU, Temperature_C = NaN] = nums;
        }
    }

    // pH, TDS and Turbidity are required. Temperature and sample ID are optional.
    if ([pH, TDS_ppm, Turbidity_NTU].some((v) => v === undefined || !Number.isFinite(v))) return null;
    // Physically impossible values usually mean a garbled line (wrong baud rate, partial line).
    if (pH < 0 || pH > 14 || TDS_ppm < 0 || Turbidity_NTU < 0) return null;
    return {
        pH, TDS_ppm, Turbidity_NTU,
        Temperature_C: Number.isFinite(Temperature_C) ? Temperature_C : null,
        sampleId,
    };
}

function handleLine(line) {
    const text = line.trim();
    if (!text || !serialSession) return;
    const parsed = parseReading(text);
    emit("serial-raw", { line: text.slice(0, 240), ok: !!parsed, at: Date.now() });
    if (!parsed) return; // boot messages, "WiFi connected", etc.
    ingestReading(parsed);
}

// Records one parsed reading in the current session and tells the Live monitor page.
function ingestReading(parsed, timestampOverride = null) {
    if (serialSession) {
        lastIngestAt = Date.now();
        ingestTimes = [...ingestTimes, lastIngestAt].slice(-6);
    }
    if (!serialSession) return;
    const { sampleId, ...m } = parsed;
    const timestamp = timestampOverride || new Date().toISOString();
    const classification = classifySample(m);
    const rowNo = serialSession.rows.length + 1;
    serialSession.rows.push({
        Sample_ID: sampleId || `Live-${rowNo}`,
        Timestamp: timestamp,
        ...m,
    });

    // Same event the Live Monitoring page already listens to
    emit("mock-ws-message", JSON.stringify({
        type: "reading",
        data: { timestamp, sampleId: sampleId || null, rowNo, measurements: m, ...classification },
    }));
}

async function readLoop() {
    const decoder = new TextDecoder();
    let buffer = "";
    let failure = null;
    try {
        while (serialActive && !deviceGone && serialPort?.readable) {
            serialReader = serialPort.readable.getReader();
            try {
                while (true) {
                    const { value, done } = await serialReader.read();
                    if (done) break;
                    buffer += decoder.decode(value, { stream: true });
                    const lines = buffer.split(/\r\n|\r|\n/);
                    buffer = lines.pop(); // keep the unfinished last piece
                    if (buffer.length > 4096) buffer = ""; // no newline for a long time → garbage, drop it
                    lines.forEach(handleLine);
                }
            } finally {
                serialReader.releaseLock();
            }
        }
    } catch (err) {
        failure = err;
        console.error("Serial read error:", err);
    }
    // Ended while we still wanted data → cable pulled / board reset / port lost.
    if (serialActive) {
        serialActive = false; // so disconnectSerial() doesn't wait for this (already finishing) loop
        const res = await disconnectSerial({ fromReadLoop: true });
        emit("serial-lost", { sessionId: res.sessionId, rows: res.rows, kind: "unplugged", reason: failure?.message || "The device stopped sending data." });
    }
}

function onDeviceDisconnect(e) {
    if (serialActive && e.target === serialPort) {
        deviceGone = true;
        try { serialReader?.cancel(); } catch { /* reading loop will finish and save */ }
    }
}

export const isSerialSupported = () => typeof navigator !== "undefined" && "serial" in navigator;

export const getSerialPorts = async () => {
    // The browser only lets the user pick the port when they click Connect,
    // so we show one placeholder entry.
    return {
        connected: serialActive,
        ports: [{ path: "USB", manufacturer: "choose your ESP32/Arduino after clicking Connect" }],
    };
};

export const connectSerial = async (_path, baudRate = 115200) => {
    if (!isSerialSupported()) {
        throw new Error("This browser cannot read USB devices. Please use Google Chrome or Microsoft Edge on a computer.");
    }
    if (serialActive) throw new Error("A device is already connected. Stop the current session first.");

    let port;
    try {
        // Opens the browser's port-picker popup (must come from a button click)
        port = await navigator.serial.requestPort();
    } catch (err) {
        if (err?.name === "NotFoundError") {
            const e = new Error("No device was selected.");
            e.code = "cancelled";
            throw e;
        }
        throw err;
    }
    try {
        await port.open({ baudRate }); // must equal Serial.begin(...) in your Arduino code
    } catch (err) {
        if (err?.name === "InvalidStateError") {
            // already open in this tab (e.g. previous session not closed) → reuse
        } else {
            throw new Error("Could not open the port. Close the Arduino IDE Serial Monitor (or any other app using the board), unplug and re-plug the USB cable, then try again.");
        }
    }

    serialPort = port;
    serialSession = { id: uuidv4(), startedAt: new Date().toISOString(), rows: [], baudRate };
    serialActive = true;
    deviceGone = false;
    navigator.serial.addEventListener?.("disconnect", onDeviceDisconnect);
    readLoopPromise = readLoop();
    startWatchdog();
    return { success: true };
};

export const disconnectSerial = async ({ fromReadLoop = false } = {}) => {
    if (fbSource || serialSession?.source === "firebase") return disconnectFirebase();
    const wasActive = serialActive && !fromReadLoop;
    serialActive = false;
    try { navigator.serial?.removeEventListener?.("disconnect", onDeviceDisconnect); } catch { /* ignore */ }
    try { await serialReader?.cancel(); } catch { /* already closed */ }
    if (wasActive) { try { await readLoopPromise; } catch { /* ignore */ } }
    try { await serialPort?.close(); } catch { /* ignore */ }
    serialPort = null;
    return saveSession();
};

async function saveSession() {
    stopWatchdog();
    const session = serialSession;
    serialSession = null;

    // Save the session to browser storage
    if (session && session.rows.length > 0) {
        const { summary, rows } = processRows(session.rows);
        const started = new Date(session.startedAt);
        const pad = (n) => String(n).padStart(2, "0");
        const metadata = {
            id: session.id,
            type: "session",
            originalName: `${session.source === "firebase" ? "Firebase" : "Live"}-Session-${started.getFullYear()}-${pad(started.getMonth() + 1)}-${pad(started.getDate())}_${pad(started.getHours())}${pad(started.getMinutes())}.csv`,
            startedAt: session.startedAt,
            endedAt: new Date().toISOString(),
            source: session.source || "serial",
            baudRate: session.baudRate,
            sampleCount: summary.total,
            safeCount: summary.safe,
            unsafeCount: summary.unsafe,
            summary,
        };
        await localforage.setItem(session.id, { metadata, summary, rows });
        return { sessionId: session.id, rows: rows.length };
    }
    return { sessionId: null, rows: 0 };
}

// Saves the Live monitor's event timeline with a recorded session, so Analysis can show it later.
export const attachSessionEvents = async (id, events) => {
    if (!id || !events?.length) return;
    const item = await localforage.getItem(id);
    if (!item) return;
    item.metadata = { ...item.metadata, events: events.map(({ at, kind, text }) => ({ at, kind, text })) };
    await localforage.setItem(id, item);
};

export const getSerialSession = async () => {
    if ((serialActive || fbSource) && serialSession) {
        return {
            connected: true,
            session: {
                id: serialSession.id,
                source: serialSession.source || "serial",
                portPath: serialSession.source === "firebase" ? serialSession.url : "USB",
                url: serialSession.url,
                startedAt: serialSession.startedAt,
                baudRate: serialSession.baudRate,
                readingCount: serialSession.rows.length,
            },
        };
    }
    return { connected: false, session: null };
};

// ── Firebase Realtime Database (cloud, via the REST streaming API) ──
// Opens `<url>/<path>.json` as a live stream. Readings already in the database are shown first,
// then every new or changed reading appears as it arrives.
// Works with either layout an ESP32 typically writes:
//   • a list of readings  (push IDs / numbered keys → {ph, tds, turbidity, temp, timestamp})
//   • one "current value" object that the board keeps overwriting
// Database rules must allow reading without sign-in (".read": true) for this to work.

export const FIREBASE_DEFAULT_URL = "https://capstone-5c6c1-default-rtdb.firebaseio.com/";
export const FIREBASE_DEFAULT_PATH = "water_quality";

let fbSource = null; // EventSource
let fbTree = null;   // local copy of the database
let fbSeen = new Map(); // path → last values seen there
let fbIngested = new Set(); // reading contents already recorded (a "latest" copy duplicates a list entry)
let fbPrimed = false; // false until the first snapshot (readings stored before we connected) is read

const normKey = (k) => String(k).toLowerCase().replace(/[^a-z0-9]/g, "");

// Turn one database object into a reading, or null if it isn't one.
function readingFromObject(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    const f = {};
    for (const [k, v] of Object.entries(obj)) if (v === null || typeof v !== "object") f[normKey(k)] = v;
    const pick = (...keys) => { for (const k of keys) if (f[k] !== undefined && f[k] !== null && f[k] !== "") return f[k]; return undefined; };
    const num = (v) => (v === undefined ? NaN : Number(v));
    const pH = num(pick("ph", "phvalue", "phlevel"));
    const TDS_ppm = num(pick("tds", "tdsppm", "tdsvalue"));
    const Turbidity_NTU = num(pick("turbidity", "turbidityntu", "turb", "ntu", "turbidityvalue"));
    const temp = num(pick("temp", "temperature", "temperaturec", "tempc", "watertemp"));
    if ([pH, TDS_ppm, Turbidity_NTU].some((v) => !Number.isFinite(v))) return null;
    if (pH < 0 || pH > 14 || TDS_ppm < 0 || Turbidity_NTU < 0) return null;
    const sid = pick("sampleid", "sample", "id");
    return {
        reading: {
            pH, TDS_ppm, Turbidity_NTU,
            Temperature_C: Number.isFinite(temp) ? temp : null,
            sampleId: sid !== undefined ? String(sid) : null,
        },
        timestamp: firebaseTime(pick("measuredat", "timestamp", "time", "datetime", "date", "createdat", "ts", "uploadedat")),
    };
}

function firebaseTime(v) {
    if (v === undefined) return null;
    if (typeof v === "number" || /^\d+(\.\d+)?$/.test(String(v))) {
        const n = Number(v);
        if (n > 1e12) return new Date(n).toISOString();          // milliseconds
        if (n > 1e9) return new Date(n * 1000).toISOString();    // seconds
        return null;                                             // e.g. millis() since boot – not a clock time
    }
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// Every reading in the tree, in database key order (push IDs sort by time).
function collectReadings(node, path, out, depth = 0) {
    const r = readingFromObject(node);
    if (r) { out.push({ path, ...r }); return out; }
    if (!node || typeof node !== "object" || depth > 6) return out;
    const keys = Object.keys(node).sort((a, b) => {
        const na = Number(a), nb = Number(b);
        return Number.isFinite(na) && Number.isFinite(nb) ? na - nb : a < b ? -1 : a > b ? 1 : 0;
    });
    for (const k of keys) collectReadings(node[k], `${path}/${k}`, out, depth + 1);
    return out;
}

function applyAt(path, data, merge) {
    const parts = path.split("/").filter(Boolean);
    if (parts.length === 0) {
        fbTree = merge && fbTree && typeof fbTree === "object" ? { ...fbTree, ...data } : data;
        return;
    }
    if (!fbTree || typeof fbTree !== "object") fbTree = {};
    let node = fbTree;
    for (const p of parts.slice(0, -1)) {
        if (!node[p] || typeof node[p] !== "object") node[p] = {};
        node = node[p];
    }
    const last = parts[parts.length - 1];
    if (merge) {
        if (!node[last] || typeof node[last] !== "object") node[last] = {};
        for (const [k, v] of Object.entries(data || {})) {
            if (v === null) delete node[last][k]; else node[last][k] = v;
        }
    } else if (data === null) {
        delete node[last];
    } else {
        node[last] = data;
    }
}

function scanTree() {
    const fresh = [];
    for (const item of collectReadings(fbTree, "", [])) {
        const sig = JSON.stringify(item.reading) + (item.timestamp || "");
        if (fbSeen.get(item.path) === sig) continue;
        fbSeen.set(item.path, sig);
        fresh.push({ ...item, sig });
    }
    // Oldest first, so the timeline reads left → right.
    fresh.sort((a, b) => (a.timestamp && b.timestamp ? a.timestamp.localeCompare(b.timestamp) : 0));
    // The first snapshot is what was already in the database: history, not live data from the device.
    if (!fbPrimed) {
        fbPrimed = true;
        const unique = fresh.filter((f) => !f.timestamp || !fbIngested.has(f.sig) && fbIngested.add(f.sig));
        const last = unique[unique.length - 1];
        emit("firebase-history", {
            count: unique.length,
            last: last ? { timestamp: last.timestamp, measurements: { pH: last.reading.pH, TDS_ppm: last.reading.TDS_ppm, Turbidity_NTU: last.reading.Turbidity_NTU, Temperature_C: last.reading.Temperature_C } } : null,
        });
        return;
    }
    for (const { path, reading, timestamp, sig } of fresh) {
        const dup = timestamp && fbIngested.has(sig);
        emit("serial-raw", { line: `${path || "/"}  ${JSON.stringify(reading)}${dup ? "  (same reading, skipped)" : ""}`.slice(0, 240), ok: !dup, at: Date.now() });
        if (dup) continue;
        if (timestamp) fbIngested.add(sig);
        ingestReading(reading, timestamp);
    }
}

function firebaseEndpoint(url, path = "") {
    let base = String(url || "").trim().replace(/\/+$/, "").replace(/\.json$/, "");
    if (!/^https:\/\//i.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(base)) base = `https://${base.replace(/^\w+:\/\//, "")}`;
    const p = String(path || "").trim().replace(/^\/+|\/+$/g, "").replace(/\.json$/, "");
    return `${base}/${p ? `${p}.json` : ".json"}`;
}

export const connectFirebase = async (url, path = "") => {
    if (serialActive || fbSource) throw new Error("A source is already connected. Stop the current session first.");
    const endpoint = firebaseEndpoint(url, path);

    // Check first so we can explain problems clearly (the stream itself only says "error").
    let res;
    try {
        res = await fetch(`${endpoint}?shallow=true`);
    } catch {
        throw new Error("Could not reach Firebase. Check your internet connection and the database URL.");
    }
    if (res.status === 401 || res.status === 403) {
        throw new Error(String(path || "").trim()
            ? "Permission denied. In Firebase console → Realtime Database → Rules, allow reading (\".read\": true) for this path."
            : "Permission denied for the whole database. Enter the folder your board writes to in Path (e.g. water_quality), or allow reading in Firebase → Realtime Database → Rules.");
    }
    if (res.status === 404) {
        throw new Error("No Realtime Database was found at this URL. Copy the exact URL shown at the top of Firebase console → Realtime Database → Data (it may end in .firebasedatabase.app).");
    }
    if (res.status === 423) throw new Error("This Firebase database is disabled. Re-enable it in the Firebase console.");
    if (!res.ok) throw new Error(`Firebase answered with an error (${res.status}).`);

    serialSession = { id: uuidv4(), startedAt: new Date().toISOString(), rows: [], source: "firebase", url: endpoint };
    fbTree = null;
    fbSeen = new Map();
    fbIngested = new Set();
    fbPrimed = false;

    await new Promise((resolve, reject) => {
        let opened = false;
        const es = new EventSource(endpoint);
        fbSource = es;
        const onData = (merge) => (e) => {
            try {
                const { path: p, data } = JSON.parse(e.data);
                applyAt(p || "/", data, merge);
                scanTree();
            } catch (err) {
                console.error("Firebase stream message could not be read:", err);
            }
        };
        es.addEventListener("put", onData(false));
        es.addEventListener("patch", onData(true));
        const lose = async (reason) => {
            if (fbSource !== es) return;
            const r = await disconnectFirebase();
            emit("serial-lost", { sessionId: r.sessionId, rows: r.rows, kind: "lost", reason });
        };
        es.addEventListener("cancel", () => lose("Firebase stopped the stream (permission denied by the database rules)."));
        es.addEventListener("auth_revoked", () => lose("Firebase access was revoked."));
        es.onopen = () => { opened = true; startWatchdog(); resolve(); };
        es.onerror = () => {
            if (!opened) {
                es.close();
                fbSource = null;
                serialSession = null;
                reject(new Error("Could not open the live stream from Firebase."));
            } else if (es.readyState === EventSource.CLOSED) {
                lose("The connection to Firebase was closed.");
            }
            // readyState CONNECTING → the browser reconnects on its own.
        };
    });
    return { success: true };
};

export const disconnectFirebase = async () => {
    try { fbSource?.close(); } catch { /* ignore */ }
    fbSource = null;
    fbTree = null;
    fbSeen = new Map();
    return saveSession();
};

// ── Predict (single sample) ──
export const predictSample = async (payload) => {
    const { pH, TDS_ppm, Turbidity_NTU, Temperature_C } = payload;
    if ([pH, TDS_ppm, Turbidity_NTU, Temperature_C].some((v) => typeof v !== "number" || Number.isNaN(v))) {
        throw new Error("pH, TDS_ppm, Turbidity_NTU, and Temperature_C must all be numbers.");
    }
    return classifySample({ pH, TDS_ppm, Turbidity_NTU, Temperature_C });
};

export default {
    uploadFile, getFiles, getFileResults, deleteFile, triggerDownload, downloadFile,
    getSerialPorts, connectSerial, disconnectSerial, getSerialSession,
    predictSample
};