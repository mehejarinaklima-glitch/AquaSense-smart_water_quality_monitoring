// Spoken briefs for the Live monitor: built from the readings received so far.
// Three moments trigger one: the session stops, the readings stay steady for 2 minutes,
// or the user asks (voice assistant button / "Voice brief").
import { PH_MIN, PH_MAX, TDS_MAX_PPM, TURBIDITY_MAX_NTU } from "./whoKebsRule";
import { speechVoice } from "./speechVoice";
import { generateAiAudioWav, getSelectedAiVoice, toBanglaDigits } from "./geminiVoiceSummary";

export const STABLE_WINDOW_MS = 2 * 60 * 1000;
export const STABLE_MIN_READINGS = 3;

// How much a value may wander and still count as "steady" (max − min over the streak).
const STABLE_TOLERANCE = {
    pH: () => 0.3,
    TDS_ppm: (avg) => Math.max(15, avg * 0.05),
    Turbidity_NTU: (avg) => Math.max(1.5, avg * 0.1),
    Temperature_C: () => 0.8,
};

const KEYS = ["pH", "TDS_ppm", "Turbidity_NTU", "Temperature_C"];

/**
 * Finds the run of most-recent readings whose values all stay within tolerance.
 * readings: [{ at: ms, measurements }]  (oldest first)
 * Returns { startAt, count } or null.
 */
export function findStableStreak(readings) {
    if (!readings.length) return null;
    let start = readings.length - 1;
    for (let i = readings.length - 2; i >= 0; i--) {
        const slice = readings.slice(i);
        const ok = KEYS.every((k) => {
            const vals = slice.map((r) => r.measurements[k]).filter((v) => v != null && Number.isFinite(v));
            if (vals.length < 2) return true;
            const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
            return Math.max(...vals) - Math.min(...vals) <= STABLE_TOLERANCE[k](avg);
        });
        if (!ok) break;
        start = i;
    }
    return { startAt: readings[start].at, count: readings.length - start };
}

const round = (v, d) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(d)));
const avgOf = (rows, k) => {
    const vals = rows.map((r) => r.measurements[k]).filter((v) => v != null && Number.isFinite(v));
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
};

function problems(m) {
    const out = [];
    if (m.pH != null && m.pH < PH_MIN) out.push({ key: "phLow", value: round(m.pH, 2) });
    if (m.pH != null && m.pH > PH_MAX) out.push({ key: "phHigh", value: round(m.pH, 2) });
    if (m.TDS_ppm != null && m.TDS_ppm > TDS_MAX_PPM) out.push({ key: "tds", value: Math.round(m.TDS_ppm) });
    if (m.Turbidity_NTU != null && m.Turbidity_NTU > TURBIDITY_MAX_NTU) out.push({ key: "turb", value: round(m.Turbidity_NTU, 1) });
    return out;
}

function minutesText(ms, lang) {
    const min = Math.max(0, Math.round(ms / 60000));
    const hrs = Math.round(min / 60);
    const days = Math.round(min / 1440);
    if (lang === "bn") {
        if (min < 1) return "এক মিনিটেরও কম";
        if (min < 90) return `${toBanglaDigits(min)} মিনিট`;
        if (min < 2880) return `প্রায় ${toBanglaDigits(hrs)} ঘণ্টা`;
        return `প্রায় ${toBanglaDigits(days)} দিন`;
    }
    if (min < 1) return "under a minute";
    if (min < 90) return min === 1 ? "1 minute" : `${min} minutes`;
    if (min < 2880) return `about ${hrs} hours`;
    return `about ${days} days`;
}

const T = {
    en: {
        intro: { stop: "Session finished.", stable: "Readings have been stable for two minutes.", manual: "Here is your live water brief." },
        none: "No readings have been received yet, so there is nothing to report.",
        count: (n, dur) => `${n} ${n === 1 ? "reading was" : "readings were"} recorded over ${dur}.`,
        valuesLatest: "The latest reading shows",
        valuesStable: "The steady values are",
        valuesSession: "At the end of the session, the water showed",
        end: ".",
        ph: (v) => `pH ${v}`,
        tds: (v) => `TDS ${v} parts per million`,
        turb: (v) => `turbidity ${v} NTU`,
        temp: (v) => `temperature ${v} degrees Celsius`,
        and: "and",
        safe: "All three key parameters are within WHO and KEBS drinking-water limits, so this water looks safe at screening level.",
        unsafe: "This water does not meet drinking-water limits.",
        phLow: (v) => `pH ${v} is too acidic; the safe range is ${PH_MIN} to ${PH_MAX}.`,
        phHigh: (v) => `pH ${v} is too alkaline; the safe range is ${PH_MIN} to ${PH_MAX}.`,
        tdsBad: (v) => `TDS ${v} is above the ${TDS_MAX_PPM} limit.`,
        turbBad: (v) => `Turbidity ${v} NTU is above the ${TURBIDITY_MAX_NTU} NTU limit, so the water is cloudy.`,
        share: (ok, n) => `${ok} of ${n} readings were within all limits.`,
        trendSteady: "Values are steady now.",
        trendMoving: "Values are still changing, so wait for them to settle before recording a result.",
        adviceUnsafe: "Treat or filter this water before drinking, and re-test.",
        adviceSafe: "You can save this result.",
    },
    bn: {
        intro: { stop: "সেশন শেষ হয়েছে।", stable: "দুই মিনিট ধরে মানগুলো স্থির আছে।", manual: "এখনকার পানির সংক্ষিপ্ত বিবরণ।" },
        none: "এখনো কোনো রিডিং পাওয়া যায়নি, তাই জানানোর মতো কিছু নেই।",
        count: (n, dur) => `${dur} ধরে ${toBanglaDigits(n)}টি রিডিং নেওয়া হয়েছে।`,
        valuesLatest: "সর্বশেষ রিডিংয়ে",
        valuesStable: "স্থির মানগুলো হলো",
        valuesSession: "সেশনের শেষে পানিতে পাওয়া গেছে",
        end: "।",
        ph: (v) => `পিএইচ ${toBanglaDigits(v)}`,
        tds: (v) => `টিডিএস ${toBanglaDigits(v)} পিপিএম`,
        turb: (v) => `ঘোলাটেভাব ${toBanglaDigits(v)} এনটিইউ`,
        temp: (v) => `তাপমাত্রা ${toBanglaDigits(v)} ডিগ্রি সেলসিয়াস`,
        and: "এবং",
        safe: "তিনটি প্রধান মানই WHO ও KEBS পানীয় জলের সীমার মধ্যে আছে, তাই প্রাথমিকভাবে পানি নিরাপদ মনে হচ্ছে।",
        unsafe: "এই পানি পানীয় জলের মান পূরণ করে না।",
        phLow: (v) => `পিএইচ ${toBanglaDigits(v)}, যা বেশি অম্লীয়; নিরাপদ সীমা ${toBanglaDigits(PH_MIN)} থেকে ${toBanglaDigits(PH_MAX)}।`,
        phHigh: (v) => `পিএইচ ${toBanglaDigits(v)}, যা বেশি ক্ষারীয়; নিরাপদ সীমা ${toBanglaDigits(PH_MIN)} থেকে ${toBanglaDigits(PH_MAX)}।`,
        tdsBad: (v) => `টিডিএস ${toBanglaDigits(v)}, যা ${toBanglaDigits(TDS_MAX_PPM)} সীমার বেশি।`,
        turbBad: (v) => `ঘোলাটেভাব ${toBanglaDigits(v)} এনটিইউ, যা ${toBanglaDigits(TURBIDITY_MAX_NTU)} এনটিইউ সীমার বেশি, তাই পানি ঘোলা।`,
        share: (ok, n) => `${toBanglaDigits(n)}টি রিডিংয়ের মধ্যে ${toBanglaDigits(ok)}টি সব সীমার মধ্যে ছিল।`,
        trendSteady: "মানগুলো এখন স্থির।",
        trendMoving: "মানগুলো এখনো বদলাচ্ছে, ফলাফল নেওয়ার আগে স্থির হওয়া পর্যন্ত অপেক্ষা করুন।",
        adviceUnsafe: "পান করার আগে পানি বিশুদ্ধ বা ফিল্টার করুন এবং আবার পরীক্ষা করুন।",
        adviceSafe: "আপনি এই ফলাফল সংরক্ষণ করতে পারেন।",
    },
};

/**
 * Builds the spoken text.
 * readings: [{ at, measurements, label }] oldest first.
 * reason: "stop" | "stable" | "manual"
 * stable: { startAt, count } from findStableStreak (optional)
 */
export function buildLiveBrief(readings, { reason = "manual", lang = "en", stable = null, now = Date.now() } = {}) {
    const t = T[lang] || T.en;
    if (!readings.length) return t.none;

    const parts = [t.intro[reason] || t.intro.manual];
    const n = readings.length;
    parts.push(t.count(n, minutesText((reason === "stop" ? readings[n - 1].at : now) - readings[0].at, lang)));

    // Which values to describe: the steady window, the session average, or the latest reading.
    let m, lead;
    if (reason === "stable" && stable) {
        const rows = readings.slice(-stable.count);
        m = Object.fromEntries(KEYS.map((k) => [k, avgOf(rows, k)]));
        lead = t.valuesStable;
    } else if (reason === "stop" && n > 1) {
        // Final values: the average of the closing steady run, or the last reading.
        const s = findStableStreak(readings);
        const rows = s && s.count >= STABLE_MIN_READINGS ? readings.slice(-s.count) : readings.slice(-1);
        m = Object.fromEntries(KEYS.map((k) => [k, avgOf(rows, k)]));
        lead = t.valuesSession;
    } else {
        m = readings[n - 1].measurements;
        lead = t.valuesLatest;
    }
    const vals = [t.ph(round(m.pH, 2)), t.tds(Math.round(m.TDS_ppm)), t.turb(round(m.Turbidity_NTU, 1))];
    if (m.Temperature_C != null) vals.push(t.temp(round(m.Temperature_C, 1)));
    parts.push(`${lead} ${vals.slice(0, -1).join(", ")} ${t.and} ${vals[vals.length - 1]}${t.end}`);

    const bad = problems(m);
    if (bad.length === 0) {
        parts.push(t.safe);
    } else {
        parts.push(t.unsafe);
        for (const b of bad) parts.push(b.key === "tds" ? t.tdsBad(b.value) : b.key === "turb" ? t.turbBad(b.value) : t[b.key](b.value));
    }

    if (reason !== "stable" && n > 1) {
        const ok = readings.filter((r) => r.label === "Safe").length;
        parts.push(t.share(ok, n));
    }
    if (reason === "manual" && n >= 2) {
        const s = stable || findStableStreak(readings);
        parts.push(s && s.count >= STABLE_MIN_READINGS && now - s.startAt >= STABLE_WINDOW_MS ? t.trendSteady : t.trendMoving);
    }
    if (reason !== "manual") parts.push(bad.length ? t.adviceUnsafe : t.adviceSafe);

    return parts.join(" ");
}

/** Speaks the text with the selected neural voice when available, otherwise the browser voice. */
// If the neural voice takes longer than this, speak with the browser voice instead.
// Gemini usually needs 6–15 s for a Bangla brief; waiting only 5 s made it fall back to the device voice.
const NEURAL_WAIT_MS = 30000;
let briefToken = 0;

export async function speakBrief(text, lang = "en", { onPreparing, onStart, onEnd, onNoVoice } = {}) {
    const token = ++briefToken; // a newer brief cancels this one
    speechVoice.stop();
    let rate = 1;
    try { rate = parseFloat(localStorage.getItem("aquasense_voice_rate")) || 1; } catch { /* ignore */ }
    const speakWithBrowser = () => {
        if (token !== briefToken) return;
        speechVoice.speak(text, { rate, lang, onStart, onEnd, onError: (e) => { if (e?.code === "no-voice") onNoVoice?.(); onEnd?.(); } });
    };
    onPreparing?.();
    let wavUrl = null;
    try {
        wavUrl = await Promise.race([
            generateAiAudioWav(text, getSelectedAiVoice(), lang),
            new Promise((resolve) => setTimeout(() => resolve(null), NEURAL_WAIT_MS)),
        ]);
    } catch { /* fall back */ }
    if (token !== briefToken) return;
    if (wavUrl) speechVoice.playNeuralAudio(wavUrl, { rate: 1, onStart, onEnd, onError: speakWithBrowser });
    else speakWithBrowser();
}
