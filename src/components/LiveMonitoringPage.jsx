import { useEffect, useRef, useState } from "react";
import { getAutoStopInfo, attachSessionEvents, connectSerial, connectFirebase, disconnectSerial, getSerialSession, isSerialSupported, SERIAL_BAUD_RATES, FIREBASE_DEFAULT_URL, FIREBASE_DEFAULT_PATH } from "../api";
import ConcernBadge from "./ConcernBadge";
import GaugeChart from "./GaugeChart";
import { XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend, Area, AreaChart } from "recharts";
import { Radio, Unplug, Square, Activity, Clock, Database, Plug, Usb, Terminal, AlertCircle, CheckCircle2, ArrowRight, Info, ChevronDown, Cloud, Link2, Volume2, Sparkles } from "lucide-react";
import { buildLiveBrief, findStableStreak, speakBrief, STABLE_WINDOW_MS, STABLE_MIN_READINGS } from "../utils/liveBrief";
import { getVoiceLanguage, generateAiAudioWav, getSelectedAiVoice } from "../utils/geminiVoiceSummary";
import { speechVoice } from "../utils/speechVoice";
import { Save, Square as StopIcon } from "lucide-react";
import BulletChart from "./BulletChart";
import { PARAMS, toneOf } from "../utils/paramBands";
import { History } from "lucide-react";
import EventTimeline from "./EventTimeline";
import { ChartTooltip } from "./DashboardPage";

const BAUD_KEY = "aquasense-baud";
const SOURCE_KEY = "aquasense-live-source";
const FB_URL_KEY = "aquasense-firebase-url";
const FB_PATH_KEY = "aquasense-firebase-path-v2";
const AUTO_BRIEF_KEY = "aquasense-live-auto-brief";

function readPref(key, fallback) {
    try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function writePref(key, value) {
    try { localStorage.setItem(key, value); } catch { /* ignore */ }
}

function readBaud() {
    try {
        const v = Number(localStorage.getItem(BAUD_KEY));
        if (SERIAL_BAUD_RATES.includes(v)) return v;
    } catch { /* ignore */ }
    return 115200;
}

// No new reading for this long → the device is treated as offline.
const OFFLINE_MS = 3 * 60 * 1000;
// How long Connect & record waits for proof that the device is actually sending.
const CHECK_MS = { firebase: 15000, serial: 12000 };

const fmtAgo = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return `${s}s ago`;
    const m = Math.round(s / 60);
    if (m < 90) return `${m} min ago`;
    const h = Math.round(m / 60);
    return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
};

const fmtDuration = (ms) => {
    const t = Math.max(0, Math.floor(ms / 1000));
    return [Math.floor(t / 3600), Math.floor((t % 3600) / 60), t % 60].map((n) => String(n).padStart(2, "0")).join(":");
};

export default function LiveMonitoringPage({ onViewSession }) {
    const supported = isSerialSupported();
    const [baud, setBaud] = useState(readBaud);
    const [source, setSource] = useState(() => (readPref(SOURCE_KEY, "firebase") === "serial" ? "serial" : "firebase"));
    const [fbUrl, setFbUrl] = useState(() => readPref(FB_URL_KEY, FIREBASE_DEFAULT_URL));
    const [fbPath, setFbPath] = useState(() => readPref(FB_PATH_KEY, FIREBASE_DEFAULT_PATH));
    const isFb = source === "firebase";
    const [connected, setConnected] = useState(false);
    const [latest, setLatest] = useState(null);
    const [history, setHistory] = useState([]);
    const [sessionInfo, setSessionInfo] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    // The session that just ended: { sessionId, rows, kind, reason, text, at, voice } — kind: manual | silent | unplugged | lost
    const [ended, setEnded] = useState(null);
    const [speaking, setSpeaking] = useState(false);
    const [raw, setRaw] = useState([]); // serial console lines
    const [consoleOpen, setConsoleOpen] = useState(false);
    const [now, setNow] = useState(() => Date.now());
    const samplesSeen = useRef(new Set());
    // Every reading of this session, for the voice briefs: { at, measurements, label, live }
    const readingsRef = useRef([]);
    const lastStableBriefAt = useRef(0);
    const [autoBrief, setAutoBrief] = useState(() => readPref(AUTO_BRIEF_KEY, "1") !== "0");
    const [brief, setBrief] = useState(null); // { text, reason, at }
    const [dbHistory, setDbHistory] = useState(null); // readings already stored in Firebase when we connected
    const [lastLiveAt, setLastLiveAt] = useState(null);
    const [checking, setChecking] = useState(false);
    const [notConnected, setNotConnected] = useState(null); // { source, lastAt, lines }
    const dbHistoryRef = useRef(null);
    const rawCountRef = useRef(0);
    // Session events for the timeline: { id, at, kind, text }
    const [events, setEvents] = useState([]);
    const eventId = useRef(0);
    const prevTones = useRef({});
    const gotLiveRef = useRef(false);
    const prevDeviceState = useRef("off");
    const addEvent = (kind, text) => setEvents((prev) => [...prev, { id: ++eventId.current, at: Date.now(), kind, text }].slice(-200));
    const addEventRef = useRef(addEvent);
    const eventsRef = useRef([]);
    useEffect(() => { eventsRef.current = events; }, [events]);
    // Store the timeline with the saved session (plus a final "saved" entry).
    const saveEvents = (sessionId, rows, lostText) => attachSessionEvents(sessionId, [
        ...eventsRef.current,
        { at: Date.now(), kind: lostText ? "lost" : "saved", text: lostText || `Session saved · ${Number(rows).toLocaleString()} readings` },
    ]).catch(() => { /* timeline is optional */ });
    const saveEventsRef = useRef(saveEvents);
    const [sampleCount, setSampleCount] = useState(0);
    const sessionStartRef = useRef(0);

    // Restore an ongoing session if the user navigated away and back
    useEffect(() => {
        getSerialSession().then((s) => {
            if (s.connected && s.session) {
                setConnected(true);
                setSessionInfo(s.session);
                sessionStartRef.current = new Date(s.session.startedAt).getTime();
                if (s.session.source) setSource(s.session.source);
            }
        });
    }, []);

    // Live events from the serial reader
    useEffect(() => {
        const onReading = (event) => {
            const msg = JSON.parse(event.detail);
            if (msg.type !== "reading" || msg.data.error) return;
            const d = msg.data;
            if (d.sampleId && !samplesSeen.current.has(d.sampleId)) {
                samplesSeen.current.add(d.sampleId);
                setSampleCount(samplesSeen.current.size);
            }
            const tsMs = new Date(d.timestamp).getTime();
            // Readings already stored in Firebase before we connected are history, not live.
            const live = !(tsMs < sessionStartRef.current - 30000);
            readingsRef.current.push({ at: live ? Date.now() : tsMs, measurements: d.measurements, label: d.label, live });
            if (!gotLiveRef.current) addEventRef.current("online", "Device online · first reading received");
            gotLiveRef.current = true;
            setLastLiveAt(Date.now());
            // Log when a parameter crosses its WHO / KEBS limit, and when it comes back.
            for (const p of PARAMS.slice(0, 3)) {
                const v = d.measurements[p.key];
                const tone = toneOf(p.key, v);
                const before = prevTones.current[p.key];
                if (tone === "danger" && before !== "danger") {
                    addEventRef.current("alert", `${p.label} out of limit · ${Number(v).toFixed(p.digits)}${p.unit ? ` ${p.unit}` : ""} (limit ${p.limitText})`);
                } else if (tone && tone !== "danger" && before === "danger") {
                    addEventRef.current("ok", `${p.label} back within limit · ${Number(v).toFixed(p.digits)}${p.unit ? ` ${p.unit}` : ""}`);
                }
                if (tone) prevTones.current[p.key] = tone;
            }
            setLatest(d);
            setHistory((prev) => [...prev, {
                time: new Date(d.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
                pH: d.measurements.pH,
                TDS: d.measurements.TDS_ppm,
                Turbidity: d.measurements.Turbidity_NTU,
            }].slice(-60));
            setSessionInfo((prev) => (prev ? { ...prev, readingCount: d.rowNo ?? prev.readingCount + 1, lastAt: Date.now() } : prev));
        };
        const onRaw = (e) => { rawCountRef.current++; setRaw((prev) => [...prev.slice(-79), e.detail]); };
        const onLost = (e) => {
            const d = e.detail || {};
            addEventRef.current("lost", d.kind === "silent" ? "Device stopped sending · session stopped automatically" : d.reason || "Connection lost");
            setConnected(false);
            finishRef.current(d.kind || "lost", d, d.reason);
        };
        window.addEventListener("mock-ws-message", onReading);
        window.addEventListener("serial-raw", onRaw);
        const onHistory = (e) => { dbHistoryRef.current = e.detail; setDbHistory(e.detail); };
        window.addEventListener("firebase-history", onHistory);
        window.addEventListener("serial-lost", onLost);
        return () => {
            window.removeEventListener("mock-ws-message", onReading);
            window.removeEventListener("serial-raw", onRaw);
            window.removeEventListener("serial-lost", onLost);
            window.removeEventListener("firebase-history", onHistory);
        };
    }, []);

    // 1-second clock for duration + "no data" hint
    useEffect(() => {
        if (!connected) return;
        const t = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(t);
    }, [connected]);

    const [voiceStatus, setVoiceStatus] = useState(null); // null | "preparing" | "speaking" | "no-voice"
    const briefCallbacks = {
        onPreparing: () => setVoiceStatus("preparing"),
        onStart: () => { setVoiceStatus("speaking"); setSpeaking(true); },
        onEnd: () => { setVoiceStatus((v) => (v === "no-voice" ? v : null)); setSpeaking(false); },
        onNoVoice: () => setVoiceStatus("no-voice"),
    };

    const giveBrief = (reason, stable = null) => {
        const lang = getVoiceLanguage();
        const rows = reason === "stable" ? readingsRef.current.filter((r) => r.live) : readingsRef.current;
        const text = buildLiveBrief(rows, { reason, lang, stable });
        setBrief({ text, reason, at: Date.now() });
        addEvent("brief", { stop: "Voice brief · session ended", stable: "Readings stable for 2 min · voice brief given", manual: "Voice brief given on request" }[reason]);
        window.dispatchEvent(new CustomEvent("aquasense:live-brief-text", { detail: text }));
        speakBrief(text, lang, briefCallbacks);
    };
    const giveBriefRef = useRef(giveBrief);

    // A session ended (stopped, unplugged or gone silent): it is already saved. Prepare the voice brief
    // (text now, AI audio in the background) but don't play it — the visitor presses Play.
    const finishSession = async (kind, res, reason) => {
        const lang = getVoiceLanguage();
        const rows = readingsRef.current;
        const text = rows.length ? buildLiveBrief(rows, { reason: "stop", lang }) : null;
        const at = Date.now();
        if (res?.sessionId) {
            await saveEvents(res.sessionId, res.rows, kind === "manual" ? null : `Session stopped automatically · ${reason || "device disconnected"}`);
        }
        setEnded({ sessionId: res?.sessionId || null, rows: res?.rows || 0, kind, reason, text, at, lang, voice: text ? "preparing" : null });
        if (text) {
            setBrief({ text, reason: "stop", at });
            addEvent("brief", "Voice brief ready · press play to hear it");
            window.dispatchEvent(new CustomEvent("aquasense:live-brief-text", { detail: text }));
            // Pre-load the AI voice so Play starts instantly (falls back to the browser voice if unavailable).
            generateAiAudioWav(text, getSelectedAiVoice(), lang)
                .then((url) => setEnded((e) => (e && e.at === at ? { ...e, voice: url ? "ready" : "browser" } : e)))
                .catch(() => setEnded((e) => (e && e.at === at ? { ...e, voice: "browser" } : e)));
        }
    };
    const finishRef = useRef(finishSession);
    useEffect(() => { giveBriefRef.current = giveBrief; addEventRef.current = addEvent; saveEventsRef.current = saveEvents; finishRef.current = finishSession; });

    const playEndedBrief = () => {
        if (!ended?.text) return;
        speakBrief(ended.text, ended.lang || getVoiceLanguage(), briefCallbacks);
        setSpeaking(true);
    };
    const stopEndedBrief = () => { speechVoice.stop(); setSpeaking(false); setVoiceStatus(null); };
    // Keep the Play / Stop button in step with the voice.
    useEffect(() => {
        if (!speaking) return;
        const t = setInterval(() => { if (!speechVoice.isSpeaking() && !speechVoice.isPaused()) setSpeaking(false); }, 400);
        return () => clearInterval(t);
    }, [speaking]);

    // The floating voice assistant asks for a brief while this page is open.
    useEffect(() => {
        const onAsk = () => giveBriefRef.current("manual");
        window.addEventListener("aquasense:live-brief", onAsk);
        return () => window.removeEventListener("aquasense:live-brief", onAsk);
    }, []);

    // Auto brief once the live readings have stayed steady for 2 minutes.
    useEffect(() => {
        if (!connected || !autoBrief) return;
        const live = readingsRef.current.filter((r) => r.live);
        if (live.length < STABLE_MIN_READINGS) return;
        const streak = findStableStreak(live);
        if (!streak || streak.count < STABLE_MIN_READINGS) return;
        if (now - streak.startAt < STABLE_WINDOW_MS) return;
        if (streak.startAt < lastStableBriefAt.current) return; // already announced this steady period
        lastStableBriefAt.current = Date.now();
        giveBriefRef.current("stable", streak);
    }, [now, latest, connected, autoBrief]);

    const toggleAutoBrief = () => setAutoBrief((v) => { writePref(AUTO_BRIEF_KEY, v ? "0" : "1"); return !v; });

    // Resolves true once the device proves it is sending: a new reading arrives, or (Firebase)
    // the newest reading already in the database is recent.
    const waitForDevice = (fb) => new Promise((resolve) => {
        const until = Date.now() + CHECK_MS[fb ? "firebase" : "serial"];
        const tick = () => {
            if (gotLiveRef.current) return resolve(true);
            const lastTs = dbHistoryRef.current?.last?.timestamp;
            if (fb && lastTs && Date.now() - new Date(lastTs).getTime() < OFFLINE_MS) return resolve(true);
            if (Date.now() > until) return resolve(false);
            setTimeout(tick, 250);
        };
        tick();
    });

    const handleConnect = async () => {
        setLoading(true);
        setError(null);
        setEnded(null);
        setNotConnected(null);
        dbHistoryRef.current = null;
        rawCountRef.current = 0;
        try {
            samplesSeen.current = new Set();
            readingsRef.current = [];
            lastStableBriefAt.current = 0;
            sessionStartRef.current = Date.now();
            setBrief(null);
            setDbHistory(null);
            setLastLiveAt(null);
            setSampleCount(0);
            setHistory([]);
            setLatest(null);
            setRaw([]);
            setEvents([]);
            prevTones.current = {};
            gotLiveRef.current = false;
            writePref(SOURCE_KEY, source);
            if (isFb) {
                writePref(FB_URL_KEY, fbUrl.trim());
                writePref(FB_PATH_KEY, fbPath.trim());
                await connectFirebase(fbUrl, fbPath);
            } else {
                writePref(BAUD_KEY, String(baud));
                await connectSerial("USB", baud);
            }
            addEvent("connect", isFb ? "Database connected · device is sending" : `USB port open at ${baud.toLocaleString()} baud`);

            // Only record when the hardware is really sending; otherwise close and say so.
            setChecking(true);
            const alive = await waitForDevice(isFb);
            setChecking(false);
            if (!alive) {
                await disconnectSerial().catch(() => { /* nothing recorded */ });
                setEvents([]);
                const lastTs = dbHistoryRef.current?.last?.timestamp;
                setNotConnected({ source: isFb ? "firebase" : "serial", lastAt: lastTs ? new Date(lastTs).getTime() : null, lines: rawCountRef.current });
                return;
            }
            setConnected(true);
            const s = await getSerialSession();
            setSessionInfo(s.session);
            setNow(Date.now());
        } catch (err) {
            if (err.code !== "cancelled") setError(err.message || "Connection failed.");
        } finally {
            setLoading(false);
        }
    };

    const handleDisconnect = async () => {
        setLoading(true);
        try {
            const res = await disconnectSerial();
            setConnected(false);
            if (res.sessionId) await finishSession("manual", res);
            else setError("Session stopped. No valid readings were received, so nothing was saved.");
        } catch (err) {
            setError(err.message || "Could not stop the session cleanly.");
        } finally {
            setLoading(false);
        }
    };

    const m = latest?.measurements;
    const started = sessionInfo?.startedAt ? new Date(sessionInfo.startedAt).getTime() : null;
    const waitingTooLong = connected && !latest && started && now - started > 6000;
    // Database/port connection and the device itself are separate: the device is "online"
    // only once it actually sends a new reading.
    const deviceState = !connected ? "off" : !lastLiveAt ? "waiting" : now - lastLiveAt > OFFLINE_MS ? "offline" : "online";
    const STATUS = {
        off: ["badge-neutral", "Not connected"],
        waiting: ["badge-review", "Waiting for device"],
        online: ["badge-safe", "Device online · recording"],
        offline: ["badge-danger", "Device offline"],
    };

    // Timeline entries when the device goes quiet or comes back.
    useEffect(() => {
        const before = prevDeviceState.current;
        prevDeviceState.current = deviceState;
        if (before === "online" && deviceState === "offline") addEventRef.current("offline", "Device offline · no reading for 3 min");
        else if (before === "offline" && deviceState === "online") addEventRef.current("online", "Device back online");
    }, [deviceState]);
    // Auto-stop countdown (the data layer stops and saves the session after this much silence).
    const autoStop = connected ? getAutoStopInfo() : { lastAt: null, limit: OFFLINE_MS };
    const silentFor = autoStop.lastAt ? now - autoStop.lastAt : 0;
    const ignored = raw.filter((r) => !r.ok).length;
    const understood = raw.length - ignored;

    return (
        <div className="space-y-6">
            <div className="page-header">
                <div>
                    <span className="page-title-accent" aria-hidden="true" />
                    <h2 className="section-title">Live monitor</h2>
                    <p className="section-subtitle">Stream readings from your Firebase database or a USB sensor. Each session is saved automatically when you stop or the device disconnects.</p>
                </div>
                <span className={`badge ${STATUS[deviceState][0]}`} role="status">
                    {deviceState === "online" ? <span className="live-dot" style={{ width: 6, height: 6 }} /> : <span className="dot" />}
                    {STATUS[deviceState][1]}
                </span>
            </div>

            {!supported && !isFb && (
                <div className="callout danger" role="alert">
                    <AlertCircle size={18} className="text-[var(--danger)] flex-shrink-0 mt-0.5" />
                    <div className="text-[13.5px] text-[var(--text-primary)]">
                        <p className="font-semibold">This browser can’t read USB devices.</p>
                        <p className="text-[var(--text-secondary)] mt-0.5">Open AquaSense in <b>Google Chrome</b> or <b>Microsoft Edge</b> on a computer (Windows, macOS, Linux or ChromeOS). Safari, Firefox and phones don’t support Web Serial. The page must be served from <span className="kbd">https://</span> or <span className="kbd">localhost</span>.</p>
                    </div>
                </div>
            )}

            {/* Connection panel */}
            <div className="card p-4 sm:p-5">
                <div className="flex flex-wrap gap-1 p-1 mb-4 rounded-[var(--radius-sm)] bg-[var(--bg-secondary)] border border-[var(--border-card)] w-fit" role="tablist" aria-label="Data source">
                    {[["firebase", Cloud, "Firebase (cloud)"], ["serial", Usb, "USB cable"]].map(([key, Icon, label]) => (
                        <button key={key} type="button" role="tab" aria-selected={source === key} disabled={connected}
                            onClick={() => { setSource(key); setError(null); }}
                            className={`flex items-center gap-1.5 px-3 h-8 rounded-[6px] text-[13px] font-medium transition-colors disabled:cursor-not-allowed ${source === key ? "bg-[var(--bg-card)] text-[var(--text-primary)] shadow-sm" : "text-[var(--text-muted)] hover:text-[var(--text-secondary)]"}`}>
                            <Icon size={14} />{label}
                        </button>
                    ))}
                </div>
                <div className="flex flex-col md:flex-row md:items-end gap-3">
                    {isFb ? (
                    <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-[1fr_200px] gap-3">
                        <div>
                            <label className="field-label" htmlFor="fb-url">Database URL</label>
                            <input id="fb-url" className="input-field font-mono text-[13px]" value={fbUrl} onChange={(e) => setFbUrl(e.target.value)} disabled={connected} placeholder="https://your-project-default-rtdb.firebaseio.com/" spellCheck={false} />
                        </div>
                        <div>
                            <label className="field-label" htmlFor="fb-path">Path (optional)</label>
                            <input id="fb-path" className="input-field font-mono text-[13px]" value={fbPath} onChange={(e) => setFbPath(e.target.value)} disabled={connected} placeholder="e.g. water_quality" spellCheck={false} />
                        </div>
                    </div>
                    ) : (
                    <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-[1fr_180px] gap-3">
                        <div>
                            <span className="field-label">Device</span>
                            <div className="flex items-center gap-2 h-[38px] px-3 rounded-[var(--radius-sm)] border border-[var(--border-card)] bg-[var(--bg-secondary)] text-[13px] text-[var(--text-secondary)]">
                                <Usb size={15} className="text-[var(--primary)] flex-shrink-0" />
                                <span className="truncate">{connected ? "USB serial device connected" : "You’ll pick your ESP32 / Arduino in the browser popup"}</span>
                            </div>
                        </div>
                        <div>
                            <label className="field-label" htmlFor="baud">Baud rate</label>
                            <select id="baud" className="input-field" value={baud} onChange={(e) => setBaud(Number(e.target.value))} disabled={connected}>
                                {SERIAL_BAUD_RATES.map((b) => <option key={b} value={b}>{b.toLocaleString()}{b === 115200 ? " (ESP32 default)" : ""}</option>)}
                            </select>
                        </div>
                    </div>
                    )}
                    <div className="flex gap-2">
                        {!connected ? (
                            <button type="button" onClick={handleConnect} disabled={loading || (!isFb && !supported) || (isFb && !fbUrl.trim())} className="btn-primary min-w-[160px]">
                                <Plug size={16} />
                                {checking ? "Checking for device…" : loading ? "Connecting…" : "Connect & record"}
                            </button>
                        ) : (
                            <button type="button" onClick={handleDisconnect} disabled={loading} className="btn-danger min-w-[160px]">
                                <Square size={14} fill="currentColor" />
                                {loading ? "Saving…" : "Stop & save"}
                            </button>
                        )}
                    </div>
                </div>
                <p className="text-[12px] text-[var(--text-muted)] mt-2">
                    {isFb
                        ? <>Recording starts only when your board is actually sending readings; otherwise you’ll see that it isn’t connected yet. Leave Path empty to watch the whole database. Database rules must allow <span className="kbd">".read": true</span>.</>
                        : <>The baud rate must match <span className="kbd">Serial.begin(…)</span> in your board’s code.</>}
                </p>

                {notConnected && !connected && (
                    <div className="callout warning mt-3" role="alert">
                        <Unplug size={18} className="text-[var(--warning)] flex-shrink-0 mt-0.5" />
                        <div className="flex-1 text-[13.5px]">
                            <p className="font-semibold text-[var(--text-primary)]">Your device isn’t connected yet</p>
                            <p className="text-[var(--text-secondary)] mt-0.5">
                                {notConnected.source === "firebase"
                                    ? <>The database is reachable, but your board hasn’t sent a new reading{notConnected.lastAt ? <> (last reading {fmtAgo(Date.now() - notConnected.lastAt)})</> : ""}. Nothing was recorded.</>
                                    : <>The USB port opened, but no readings came through{notConnected.lines ? " (only lines that aren’t readings)" : ""}. Nothing was recorded.</>}
                            </p>
                            <p className="text-[var(--text-secondary)] mt-1">
                                {notConnected.source === "firebase"
                                    ? "Power the board, check its Wi-Fi, and make sure your sketch is uploaded and running (open the Arduino IDE Serial Monitor to see it sending). Then try again."
                                    : "Check that your sketch is uploaded and running, the Arduino IDE Serial Monitor is closed (it blocks the port), and the baud rate matches. Then try again."}
                            </p>
                        </div>
                        <button type="button" className="btn-secondary btn-sm" onClick={handleConnect} disabled={loading}>Try again</button>
                    </div>
                )}

                {error && (
                    <div className="callout danger mt-3" role="alert">
                        <AlertCircle size={16} className="text-[var(--danger)] flex-shrink-0 mt-0.5" />
                        <p className="text-[13px] text-[var(--text-primary)]">{error}</p>
                    </div>
                )}

                {connected && (
                    <div className="mt-4 pt-4 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-2 text-[12.5px]" aria-label="Connection status">
                        <StatusStep ok label={sessionInfo?.source === "firebase" ? "Database connected" : "Port open"} />
                        <span className="text-[var(--text-muted)]">→</span>
                        <StatusStep
                            ok={deviceState === "online"}
                            warn={deviceState === "waiting"}
                            bad={deviceState === "offline"}
                            label={deviceState === "online" ? (silentFor > autoStop.limit / 2
                                    ? `No new reading for ${fmtAgo(silentFor).replace(" ago", "")} · stops and saves in ${fmtAgo(Math.max(0, autoStop.limit - silentFor)).replace(" ago", "")}`
                                    : `Device sending · last reading ${fmtAgo(now - lastLiveAt)}`)
                                : deviceState === "offline" ? `Device offline · no reading for ${fmtAgo(now - lastLiveAt).replace(" ago", "")}`
                                : "Waiting for your device to send a reading"}
                        />
                    </div>
                )}

                {connected && sessionInfo && (
                    <div className="mt-4 pt-4 border-t border-[var(--border-subtle)] grid grid-cols-2 sm:grid-cols-4 gap-4 text-[13px]">
                        {sessionInfo.source === "firebase"
                            ? <Meta icon={Link2} label="Source" value={sessionInfo.url?.replace(/^https?:\/\//, "") || "Firebase"} mono />
                            : <Meta icon={Radio} label="Baud rate" value={(sessionInfo.baudRate || baud).toLocaleString()} mono />}
                        <Meta icon={Database} label="Session" value={sessionInfo.id.substring(0, 8)} mono />
                        <Meta icon={Clock} label="Duration" value={started ? fmtDuration(now - started) : "00:00:00"} mono />
                        <Meta icon={Activity} label="Readings · samples" value={`${Number(sessionInfo.readingCount || 0).toLocaleString()}${sampleCount ? ` · ${sampleCount}` : ""}`} mono />
                    </div>
                )}
            </div>

            {/* Session ended: saved + its voice brief (shown once, right under Connect) */}
            {ended && (
                <div className={`card p-4 sm:p-5 animate-fade-in ${ended.kind === "manual" ? "" : "tint-warning"}`} role="status">
                    <div className="flex flex-col sm:flex-row sm:items-start gap-4">
                        <span className={`icon-tile ${ended.sessionId ? "success" : "warning"}`} style={{ width: 40, height: 40, borderRadius: 11 }}>
                            {ended.kind === "manual" ? <Save size={19} /> : <Unplug size={19} />}
                        </span>
                        <div className="flex-1 min-w-0">
                            <p className="text-[15px] font-semibold text-[var(--text-primary)]">
                                {ended.kind === "manual" ? "Session stopped and saved"
                                    : ended.kind === "silent" ? "Your device stopped sending — session saved automatically"
                                    : ended.kind === "unplugged" ? "Device disconnected — session saved automatically"
                                    : "Connection ended — session saved automatically"}
                            </p>
                            <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
                                {ended.sessionId
                                    ? `${Number(ended.rows).toLocaleString()} reading${Number(ended.rows) === 1 ? "" : "s"} saved to Files.`
                                    : "No readings had been recorded, so nothing was saved."}
                                {ended.kind === "silent" && ended.reason ? ` ${ended.reason.replace(", so the session was stopped and saved.", ".")}` : ""}
                            </p>
                            {ended.text && (
                                <p className="mt-2.5 text-[13px] leading-relaxed text-[var(--text-secondary)] p-3 rounded-[10px] bg-[var(--bg-secondary)] border border-[var(--border-subtle)]">{ended.text}</p>
                            )}
                        </div>
                        <div className="flex sm:flex-col gap-2 flex-shrink-0">
                            {ended.text && (speaking ? (
                                <button type="button" className="btn-secondary btn-sm" onClick={stopEndedBrief}><StopIcon size={13} fill="currentColor" /> Stop</button>
                            ) : (
                                <button type="button" className="btn-primary btn-sm" onClick={playEndedBrief}>
                                    <Volume2 size={14} /> Play brief
                                </button>
                            ))}
                            {ended.sessionId && (
                                <button type="button" className="btn-secondary btn-sm" onClick={() => { stopEndedBrief(); onViewSession(ended.sessionId); }}>
                                    Open analysis <ArrowRight size={14} />
                                </button>
                            )}
                        </div>
                    </div>
                    {ended.text && (
                        <p className="mt-2 text-[12px] text-[var(--text-muted)]">
                            {voiceStatus === "preparing" ? "Preparing the natural AI voice…"
                                : voiceStatus === "no-voice" ? (ended.lang === "bn" ? "The AI voice isn’t available right now and this device has no Bangla voice. Press Play again in a moment." : "The AI voice isn’t available right now. Press Play again in a moment.")
                                : ended.voice === "preparing" ? "Preparing the natural AI voice… you can already press Play."
                                : ended.voice === "ready" ? "Natural AI voice ready."
                                : "AI voice unavailable right now — Play will try again, then use your device’s voice."}
                        </p>
                    )}
                </div>
            )}

            {/* Voice brief */}
            <div className="card p-4 sm:p-5">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                        <span className="icon-tile" style={{ width: 36, height: 36, borderRadius: 10 }}><Sparkles size={17} /></span>
                        <div className="min-w-0">
                            <h3 className="card-title">Voice brief</h3>
                            <p className="card-subtitle">Spoken summary when you stop, when readings stay steady for 2 minutes, or on request.</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-3">
                        <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)] cursor-pointer select-none">
                            <input type="checkbox" checked={autoBrief} onChange={toggleAutoBrief} className="accent-[var(--primary)] w-4 h-4" />
                            Auto briefs
                        </label>
                        <button type="button" className="btn-secondary btn-sm" onClick={() => giveBrief("manual")} disabled={!latest || voiceStatus === "preparing"}>
                            <Volume2 size={14} /> {voiceStatus === "preparing" && !ended ? "Preparing voice…" : "Brief me now"}
                        </button>
                    </div>
                </div>
                {brief && !(brief.reason === "stop" && ended?.text === brief.text) && (
                    <div className="mt-3 p-3 rounded-[10px] bg-[var(--bg-secondary)] border border-[var(--border-subtle)] animate-fade-in">
                        <p className="text-[11.5px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                            {{ stop: "Session ended", stable: "Readings stable for 2 min", manual: "On request" }[brief.reason]} · {new Date(brief.at).toLocaleTimeString()}
                        </p>
                        <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--text-primary)]">{brief.text}</p>
                    </div>
                )}
            </div>

            {/* Empty state */}
            {!connected && !latest && (
                <div className="card py-12 px-6 flex flex-col items-center text-center">
                    <span className="icon-tile neutral" style={{ width: 48, height: 48, borderRadius: 12 }}>
                        <Unplug size={22} />
                    </span>
                    <p className="mt-4 text-[15px] font-semibold text-[var(--text-primary)]">{isFb ? "Not connected to Firebase" : "No sensor connected"}</p>
                    <p className="mt-1 text-[13.5px] text-[var(--text-muted)] max-w-md">
                        {isFb
                            ? <>Check the database URL above and select <b className="text-[var(--text-secondary)]">Connect &amp; record</b> to watch readings as they arrive.</>
                            : <>Plug in your ESP32 or Arduino over USB, choose the baud rate and select <b className="text-[var(--text-secondary)]">Connect &amp; record</b>.</>}
                    </p>
                    <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-3 text-left w-full max-w-2xl">
                        {(isFb ? [
                            [Cloud, "1. Board uploads", "Your ESP32 writes pH, TDS, turbidity (and temp) to Firebase."],
                            [Radio, "2. Connect", "Enter the database URL and click Connect & record."],
                            [Activity, "3. Record", "Watch readings live, then Stop & save to analyse."],
                        ] : [
                            [Usb, "1. Plug in", "Connect the board by USB. Close the Arduino Serial Monitor."],
                            [Radio, "2. Connect", "Click Connect and pick the board in the browser popup."],
                            [Activity, "3. Record", "Watch readings live, then Stop & save to analyse."],
                        ]).map(([Icon, t, d]) => (
                            <div key={t} className="p-3 rounded-[10px] bg-[var(--bg-secondary)] border border-[var(--border-card)]">
                                <p className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]"><Icon size={14} className="text-[var(--primary)]" />{t}</p>
                                <p className="text-[12.5px] text-[var(--text-muted)] mt-1">{d}</p>
                            </div>
                        ))}
                    </div>
                    <FormatHelp firebase={isFb} />
                </div>
            )}

            {connected && !latest && (
                <div className={`callout ${waitingTooLong ? "warning" : ""}`}>
                    {waitingTooLong ? <Info size={16} className="text-[var(--warning)] flex-shrink-0 mt-0.5" /> : <span className="w-4 h-4 mt-0.5 rounded-full border-2 border-[var(--border-card)] border-t-[var(--primary)] animate-spin flex-shrink-0" />}
                    <div className="text-[13.5px] text-[var(--text-secondary)]">
                        {sessionInfo?.source === "firebase" ? (
                            <>
                                <p className="font-semibold text-[var(--text-primary)]">Database connected — your device isn’t sending yet.</p>
                                <p className="mt-0.5">Live readings will appear here as soon as your hardware uploads a new one. Make sure the board is powered and on Wi-Fi.</p>
                                {dbHistory?.last ? (
                                    <p className="mt-1.5 text-[12.5px] text-[var(--text-muted)]">
                                        Last reading stored in the database: {dbHistory.last.timestamp ? `${new Date(dbHistory.last.timestamp).toLocaleString()} (${fmtAgo(now - new Date(dbHistory.last.timestamp).getTime())})` : "time unknown"}
                                        {" "}· pH {dbHistory.last.measurements.pH}, TDS {dbHistory.last.measurements.TDS_ppm} ppm, turbidity {dbHistory.last.measurements.Turbidity_NTU} NTU · {dbHistory.count} stored reading{dbHistory.count === 1 ? "" : "s"} (not part of this session)
                                    </p>
                                ) : dbHistory && (
                                    <p className="mt-1.5 text-[12.5px] text-[var(--text-muted)]">No readings found at this path yet. Readings need pH, TDS and turbidity fields — check the Path if your board writes somewhere else.</p>
                                )}
                            </>
                        ) : !waitingTooLong ? "Connected — waiting for the first reading…"
                            : raw.length === 0
                            ? "Connected, but nothing has been received yet. Check that the board is running and printing with Serial.println, and that the baud rate matches."
                            : `Receiving data, but ${ignored} line(s) couldn’t be read as a reading. Open the serial console below to see what the board is sending — the format may need adjusting, or the baud rate is wrong (garbled text).`}
                    </div>
                </div>
            )}

            {/* Current reading */}
            {latest && m && (
                <div className="card p-5 sm:p-6 animate-fade-in">
                    <div className="card-header">
                        <div>
                            <h3 className="card-title">Current reading{latest.sampleId ? ` · ${latest.sampleId}` : ""}</h3>
                            <p className="card-subtitle">
                                {new Date(latest.timestamp).toLocaleTimeString()} · reading #{latest.rowNo} · green arc shows the safe range
                            </p>
                        </div>
                        <ConcernBadge status={latest.concernStatus} />
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                        {[
                            [m.pH, 0, 14, 6.5, 8.5, "pH", ""],
                            [m.TDS_ppm, 0, 2000, 0, 1000, "TDS", "ppm"],
                            [m.Turbidity_NTU, 0, 20, 0, 5, "Turbidity", "NTU"],
                            [m.Temperature_C, 0, 50, 10, 35, "Temperature", "°C"],
                        ].map(([v, min, max, sMin, sMax, label, unit]) => (
                            <div key={label} className="rounded-[10px] bg-[var(--bg-secondary)] border border-[var(--border-subtle)] pt-3 pb-2 flex items-center justify-center min-h-[150px]">
                                {v == null ? (
                                    <div className="text-center">
                                        <p className="text-[22px] font-semibold text-[var(--text-muted)]">—</p>
                                        <p className="text-[12.5px] text-[var(--text-secondary)] mt-1">{label}</p>
                                        <p className="text-[11.5px] text-[var(--text-muted)]">not sent by device</p>
                                    </div>
                                ) : (
                                    <GaugeChart value={v} min={min} max={max} safeMin={sMin} safeMax={sMax} label={label} unit={unit} size={150} />
                                )}
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Against limits (bullet charts) + event timeline */}
            {(connected || events.length > 0) && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {latest && m ? (
                        <div className="card p-5 sm:p-6 animate-fade-in">
                            <div className="card-header">
                                <div>
                                    <h3 className="card-title">Against limits</h3>
                                    <p className="card-subtitle">Latest reading on WHO / KEBS bands</p>
                                </div>
                            </div>
                            <BulletChart values={m} valueLabel="Latest reading" />
                        </div>
                    ) : <div className="hidden lg:block" />}
                    <div className="card p-5 sm:p-6">
                        <div className="card-header">
                            <div>
                                <h3 className="card-title flex items-center gap-2"><History size={15} className="text-[var(--primary)]" />Session timeline</h3>
                                <p className="card-subtitle">Connection, device and limit events in this session</p>
                            </div>
                        </div>
                        <EventTimeline events={events} live />
                    </div>
                </div>
            )}

            {/* Timeline */}
            {history.length > 0 && (
                <div className="card p-5 sm:p-6 animate-fade-in">
                    <div className="card-header">
                        <div>
                            <h3 className="card-title">Live timeline</h3>
                            <p className="card-subtitle">Last {history.length} readings</p>
                        </div>
                    </div>
                    <ResponsiveContainer width="100%" height={300}>
                        <AreaChart data={history} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                            <defs>
                                {["1", "2", "3"].map((n) => (
                                    <linearGradient key={n} id={`live${n}`} x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="0%" stopColor={`var(--chart-${n})`} stopOpacity={0.18} />
                                        <stop offset="100%" stopColor={`var(--chart-${n})`} stopOpacity={0} />
                                    </linearGradient>
                                ))}
                            </defs>
                            <CartesianGrid vertical={false} />
                            <XAxis dataKey="time" minTickGap={40} tickLine={false} />
                            <YAxis tickLine={false} axisLine={false} />
                            <Tooltip content={<ChartTooltip />} />
                            <Legend iconType="circle" iconSize={8} wrapperStyle={{ paddingTop: 8 }} />
                            <Area type="monotone" dataKey="pH" stroke="var(--chart-1)" fill="url(#live1)" strokeWidth={2} isAnimationActive={false} dot={false} />
                            <Area type="monotone" dataKey="TDS" stroke="var(--chart-2)" fill="url(#live2)" strokeWidth={2} isAnimationActive={false} dot={false} />
                            <Area type="monotone" dataKey="Turbidity" stroke="var(--chart-3)" fill="url(#live3)" strokeWidth={2} isAnimationActive={false} dot={false} />
                        </AreaChart>
                    </ResponsiveContainer>
                </div>
            )}

            {/* Serial console */}
            {(connected || raw.length > 0) && (
                <div className="card">
                    <button type="button" onClick={() => setConsoleOpen((o) => !o)} className="w-full flex items-center justify-between gap-3 p-4 text-left" aria-expanded={consoleOpen}>
                        <span className="flex items-center gap-2">
                            <Terminal size={16} className="text-[var(--primary)]" />
                            <span className="card-title">{sessionInfo?.source === "firebase" ? "Data console" : "Serial console"}</span>
                            <span className="badge badge-safe">{understood} read</span>
                            {ignored > 0 && <span className="badge badge-neutral">{ignored} ignored</span>}
                        </span>
                        <ChevronDown size={16} className={`text-[var(--text-muted)] transition-transform ${consoleOpen ? "rotate-180" : ""}`} />
                    </button>
                    {consoleOpen && (
                        <div className="border-t border-[var(--border-card)]">
                            <div className="max-h-[260px] overflow-auto p-3 font-mono text-[12px] leading-relaxed bg-[var(--bg-secondary)]">
                                {raw.length === 0 && <p className="text-[var(--text-muted)]">Nothing received yet…</p>}
                                {raw.map((r, i) => (
                                    <div key={i} className="flex gap-2 items-start">
                                        {r.ok ? <CheckCircle2 size={13} className="text-[var(--success)] mt-[3px] flex-shrink-0" /> : <span className="w-[13px] text-center text-[var(--text-muted)] flex-shrink-0">·</span>}
                                        <span className={r.ok ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"}>{r.line}</span>
                                    </div>
                                ))}
                            </div>
                            <p className="px-4 py-2 text-[12px] text-[var(--text-muted)]">✓ = understood as a reading. Lines without pH, TDS and turbidity (boot messages, Wi-Fi logs) are ignored.</p>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

function FormatHelp({ firebase }) {
    const [open, setOpen] = useState(false);
    if (firebase) return (
        <div className="mt-6 w-full max-w-2xl text-left">
            <button type="button" className="text-[13px] font-medium text-[var(--primary)] inline-flex items-center gap-1" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
                How should the data look in Firebase? <ChevronDown size={14} className={open ? "rotate-180" : ""} />
            </button>
            {open && (
                <div className="mt-2 p-3 rounded-[10px] bg-[var(--bg-secondary)] border border-[var(--border-card)] text-[12.5px] text-[var(--text-secondary)] space-y-2">
                    <p>Each reading is an object with <b>ph</b>, <b>tds</b> and <b>turbidity</b> (temperature, sample ID and timestamp are optional). Either a list of readings, or one object your board keeps updating:</p>
                    <pre className="font-mono text-[12px] text-[var(--text-primary)] whitespace-pre-wrap">{`readings/
  -Nx1a…: {"sample_id":"S001","ph":7.21,"tds":357,"turbidity":1.31,"temp":29.3,"timestamp":1764050000000}
  -Nx1b…: {...}

sensor: {"ph":7.21,"tds":357,"turbidity":1.31,"temperature":29.3}`}</pre>
                    <p>Put the folder name (e.g. <span className="kbd">readings</span>) in Path, or leave it empty to watch everything.</p>
                </div>
            )}
        </div>
    );
    return (
        <div className="mt-6 w-full max-w-2xl text-left">
            <button type="button" className="text-[13px] font-medium text-[var(--primary)] inline-flex items-center gap-1" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
                What should the board print? <ChevronDown size={14} className={open ? "rotate-180" : ""} />
            </button>
            {open && (
                <div className="mt-2 p-3 rounded-[10px] bg-[var(--bg-secondary)] border border-[var(--border-card)] text-[12.5px] text-[var(--text-secondary)] space-y-2">
                    <p>One reading per line (<span className="kbd">Serial.println</span>). Any of these work — sample ID and temperature are optional:</p>
                    <pre className="font-mono text-[12px] text-[var(--text-primary)] whitespace-pre-wrap">{`{"sample_id":"S001","ph":7.21,"tds":357,"turbidity":1.31,"temp":29.3}
Sample: S001, pH: 7.21, TDS: 357 ppm, Turbidity: 1.31 NTU, Temp: 29.3 C
S001,1,7.21,357,1.31,29.3      (sample, reading no., pH, TDS, turbidity, temp)
7.21,357,1.31,29.3             (pH, TDS, turbidity, temp)`}</pre>
                    <p>Sending a sample ID lets Analysis group the 30 readings of each sample together.</p>
                </div>
            )}
        </div>
    );
}

function StatusStep({ ok, warn, bad, label }) {
    const tone = ok ? "var(--success)" : bad ? "var(--danger)" : warn ? "var(--warning)" : "var(--text-muted)";
    return (
        <span className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-full border border-[var(--border-card)] bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
            <span className={`w-2 h-2 rounded-full ${warn ? "animate-pulse" : ""}`} style={{ background: tone }} />
            {label}
        </span>
    );
}

function Meta({ icon: Icon, label, value, mono }) {
    return (
        <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[12px] text-[var(--text-muted)]"><Icon size={13} />{label}</p>
            <p className={`mt-0.5 font-medium text-[var(--text-primary)] truncate ${mono ? "font-mono tabular" : ""}`}>{value}</p>
        </div>
    );
}
