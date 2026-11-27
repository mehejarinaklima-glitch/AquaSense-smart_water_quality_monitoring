import { toSpokenText } from "./speechVoice";

/**
 * AquaSense Assistant - Voice Briefing Engine
 * Generates short, professional spoken water quality briefings and voice Q&A answers
 * in plain English or simple, formal Bangla. No greetings or filler.
 */

const DEFAULT_API_KEY = ""; // no key in code: set VITE_GEMINI_API_KEY in .env, or paste one in the app settings

export const PRIMARY_TEXT_MODEL = "gemini-flash-lite-latest";
// Voice models, best first. 2.5 Flash TTS was the most consistent at a natural pace in testing;
// 3.8 sometimes read Bangla at about half speed with long pauses, so it is only the backup.
export const PRIMARY_AUDIO_MODEL = "gemini-2.5-flash-preview-tts";
export const FALLBACK_AUDIO_MODEL = "gemini-3.8-flash-tts";

export const VOICE_LANGUAGES = [
    { id: "en", label: "English", short: "EN" },
    { id: "bn", label: "বাংলা", short: "বাং" },
];

// Female voices only (Gemini prebuilt voices).
export const AI_VOICES = [
    { id: "Despina", name: "Despina", gender: "Female", desc: "Smooth and natural" },
    { id: "Kore", name: "Kore", gender: "Female", desc: "Clear and confident" },
    { id: "Sulafat", name: "Sulafat", gender: "Female", desc: "Warm and friendly" },
    { id: "Leda", name: "Leda", gender: "Female", desc: "Young and bright" },
    { id: "Achernar", name: "Achernar", gender: "Female", desc: "Soft and gentle" },
];
export const DEFAULT_AI_VOICE = "Despina";

export const SUMMARY_STYLES = [
    { id: "executive", label: "Overview", desc: "Overall result and how many samples are safe" },
    { id: "technical", label: "Readings", desc: "pH, dissolved solids and turbidity readings" },
    { id: "action", label: "Next Steps", desc: "Recommended treatment and actions" },
];

// In-memory audio cache to prevent repeated synthesis calls
const audioCache = new Map();

export function getGeminiApiKey() {
    if (typeof window !== "undefined") {
        const stored = localStorage.getItem("aquasense_gemini_api_key");
        if (stored && stored.trim()) return stored.trim();
    }
    if (typeof import.meta !== "undefined" && import.meta.env && import.meta.env.VITE_GEMINI_API_KEY) {
        return import.meta.env.VITE_GEMINI_API_KEY;
    }
    return DEFAULT_API_KEY;
}

export function setGeminiApiKey(key) {
    if (typeof window !== "undefined") {
        if (!key || !key.trim() || key.trim() === DEFAULT_API_KEY) {
            localStorage.removeItem("aquasense_gemini_api_key");
        } else {
            localStorage.setItem("aquasense_gemini_api_key", key.trim());
        }
    }
}

export function getVoiceMode() {
    if (typeof window !== "undefined") {
        return localStorage.getItem("aquasense_voice_mode") || "manual";
    }
    return "manual";
}

export function setVoiceMode(mode) {
    if (typeof window !== "undefined") {
        localStorage.setItem("aquasense_voice_mode", mode);
    }
}

export function getSelectedAiVoice() {
    if (typeof window !== "undefined") {
        const saved = localStorage.getItem("aquasense_ai_voice");
        // Older versions offered male voices; fall back to the default female voice.
        if (saved && AI_VOICES.some((v) => v.id === saved)) return saved;
    }
    return DEFAULT_AI_VOICE;
}

export function setSelectedAiVoice(voice) {
    if (typeof window !== "undefined") {
        localStorage.setItem("aquasense_ai_voice", voice);
    }
}

export function getSummaryStyle() {
    if (typeof window !== "undefined") {
        return localStorage.getItem("aquasense_summary_style") || "executive";
    }
    return "executive";
}

export function setSummaryStyle(style) {
    if (typeof window !== "undefined") {
        localStorage.setItem("aquasense_summary_style", style);
    }
}

export function getVoiceLanguage() {
    if (typeof window !== "undefined") {
        const lang = localStorage.getItem("aquasense_voice_lang");
        return lang === "bn" ? "bn" : "en";
    }
    return "en";
}

export function setVoiceLanguage(lang) {
    if (typeof window !== "undefined") {
        localStorage.setItem("aquasense_voice_lang", lang === "bn" ? "bn" : "en");
        window.dispatchEvent(new CustomEvent("aquasense:voice-lang", { detail: lang }));
    }
}

/**
 * Computes parameter metrics from dataset rows.
 */
export function extractDataMetrics(data) {
    const summary = data?.summary || {};
    const rows = data?.rows || [];
    const total = summary.total || rows.length || 0;
    const safe = summary.safe || 0;
    const unsafe = summary.unsafe || 0;
    const review = summary.reviewRequired || 0;
    const safePct = total > 0 ? ((safe / total) * 100).toFixed(1) : "0";
    const unsafePct = total > 0 ? ((unsafe / total) * 100).toFixed(1) : "0";

    let sumPH = 0, sumTDS = 0, sumTurb = 0, sumTemp = 0, tempCount = 0;
    let phLow = 0, phHigh = 0, tdsViolations = 0, turbViolations = 0;
    const validRows = rows.filter(r => r.measurements);

    validRows.forEach(r => {
        const m = r.measurements;
        const ph = m.pH ?? 7;
        const tds = m.TDS_ppm ?? 0;
        const turb = m.Turbidity_NTU ?? 0;

        sumPH += ph;
        sumTDS += tds;
        sumTurb += turb;
        // Temperature is optional: only average readings that actually include it.
        if (m.Temperature_C != null && Number.isFinite(m.Temperature_C)) { sumTemp += m.Temperature_C; tempCount++; }

        if (ph < 6.5) phLow++;
        if (ph > 8.5) phHigh++;
        if (tds > 1000) tdsViolations++;
        if (turb > 5.0) turbViolations++;
    });

    const count = validRows.length || 1;
    const avgPH = (sumPH / count).toFixed(1);
    const avgTDS = Math.round(sumTDS / count);
    const avgTurb = (sumTurb / count).toFixed(1);
    const avgTemp = tempCount ? (sumTemp / tempCount).toFixed(1) : null;

    const verdict = Number(safePct) >= 90 ? "Excellent" : Number(safePct) >= 70 ? "Good" : "Critical";

    // Sensor files often hold several readings per physical sample (same sample ID repeated).
    const uniqueSamples = new Set(rows.map(r => r.sampleId)).size;
    const isReadings = rows.length > 0 && uniqueSamples < rows.length;

    return {
        uniqueSamples,
        isReadings,
        total,
        safe,
        unsafe,
        review,
        safePct,
        unsafePct,
        avgPH,
        avgTDS,
        avgTurb,
        avgTemp,
        phLow,
        phHigh,
        phViolations: phLow + phHigh,
        tdsViolations,
        turbViolations,
        verdict,
    };
}

/** Clean dataset name for natural speech. */
function cleanDatasetName(fileName, lang = "en") {
    if (!fileName) return lang === "bn" ? "এই ডেটাসেট" : "this dataset";
    return fileName
        .replace(/\.[a-zA-Z0-9]+$/, "")
        .replace(/[_-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

const BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];

/** Converts Western digits to Bangla digits. */
export function toBanglaDigits(value) {
    return String(value).replace(/[0-9]/g, d => BN_DIGITS[Number(d)]);
}

function verdictWord(verdict, lang) {
    if (lang === "bn") {
        return verdict === "Excellent" ? "চমৎকার" : verdict === "Good" ? "ভালো" : "সন্তোষজনক নয়";
    }
    return verdict === "Excellent" ? "excellent" : verdict === "Good" ? "good" : "below standard";
}

/** "1 sample" / "3 samples" */
function pl(count, word) {
    return `${count} ${word}${Number(count) === 1 ? "" : "s"}`;
}

/** Joins a list as "a, b and c" (English) or "a, b এবং c" (Bangla). */
function joinList(items, lang) {
    const and = lang === "bn" ? " এবং " : " and ";
    if (items.length <= 1) return items.join("");
    return `${items.slice(0, -1).join(", ")}${and}${items[items.length - 1]}`;
}

function cleanModelText(text) {
    return text
        .replace(/[*_#`~[\]]/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

const LANGUAGE_RULES = {
    en: `LANGUAGE AND TONE:
- Write in plain, simple English that anyone can understand. Use short sentences and everyday words.
- Keep a calm, polite and professional tone, like a trained water quality officer speaking to the public.
- Avoid jargon. If you must use a technical term, explain it in a few words (for example "turbidity, or cloudiness").
- Say units in full: "parts per million", "NTU".`,
    bn: `LANGUAGE AND TONE:
- Write ONLY in standard Bangla (Bangladesh). Do not use English sentences.
- Use simple, everyday Bangla words that anyone can understand, with a polite and professional tone (use "আপনি" form, never "তুমি" or "তুই").
- Use "পানি" for water. Use Bangla digits (০-৯).
- End every sentence with the Bangla full stop "।".
- Common terms: pH = "পিএইচ", turbidity = "ঘোলাভাব", total dissolved solids = "দ্রবীভূত কঠিন পদার্থ", ppm = "প্রতি লিটারে মিলিগ্রাম", NTU = "এনটিইউ".`,
};

/**
 * Builds the summary prompt. No greetings or filler.
 */
function buildGeminiPrompt(data, fileName, style = "executive", lang = "en") {
    const m = extractDataMetrics(data);
    const friendlyName = cleanDatasetName(fileName, lang);

    let styleDirection = "";
    if (style === "technical") {
        styleDirection = `Focus on the measured readings:
Sentence 1: the average pH (${m.avgPH}) and how many samples (${m.phViolations}) are outside the safe range of 6.5 to 8.5.
Sentence 2: the average total dissolved solids (${m.avgTDS} ppm, ${m.tdsViolations} too high) and average turbidity (${m.avgTurb} NTU, ${m.turbViolations} too high).
Sentence 3: whether extra filtering is needed, and for which problem.`;
    } else if (style === "action") {
        styleDirection = `Focus on recommended actions:
Sentence 1: how many samples need treatment (${m.unsafe} out of ${m.total}).
Sentence 2: the treatment steps needed for the problems found (filtering for cloudiness if turbidity is high, pH adjustment if pH is out of range, reducing dissolved solids if they are high).
Sentence 3: disinfect with chlorine and re-test before the water is supplied.`;
    } else {
        styleDirection = `Give an overall summary:
Sentence 1: the overall water quality (${m.verdict}) and the percentage of samples that meet drinking water standards (${m.safePct} percent).
Sentence 2: how many samples passed (${m.safe}) and how many failed (${m.unsafe}) out of ${m.total}.
Sentence 3: what to do with the water: supply the safe sources, and hold the failed ones until treated.`;
    }

    return `You are AquaSense Assistant, a professional water quality assistant giving a short spoken update.

Dataset: "${friendlyName}"
Metrics: Total samples: ${m.total} | Safe: ${m.safe} (${m.safePct}%) | Unsafe: ${m.unsafe} (${m.unsafePct}%) | Under review: ${m.review}
Averages: pH: ${m.avgPH} (${m.phViolations} out of range) | Total dissolved solids: ${m.avgTDS} ppm (${m.tdsViolations} high) | Turbidity: ${m.avgTurb} NTU (${m.turbViolations} high)${datasetNote(m)}

RULES:
1. No greetings or filler. Never start with "Hello", "Hi", "Welcome", "Here is", "Sure" or similar.
2. Start directly with the main result.
3. Write EXACTLY 3 sentences.
4. Use the exact numbers given above.
5. No markdown, asterisks, bullet points, brackets or slashes.

${LANGUAGE_RULES[lang] || LANGUAGE_RULES.en}

WHAT TO COVER:
${styleDirection}`;
}

/** When rows are repeated readings, call them "readings" instead of "samples". */
function applyReadingWording(text, m, lang) {
    if (!m.isReadings) return text;
    return lang === "bn"
        ? text.replace(/নমুনার/g, "রিডিংয়ের").replace(/নমুনা/g, "রিডিং")
        : text.replace(/\bsamples\b/g, "readings").replace(/\bsample\b/g, "reading");
}

function datasetNote(m) {
    return m.isReadings
        ? `\nNOTE: The ${m.total} rows are repeated sensor readings taken from ${m.uniqueSamples} physical samples. Call them "readings" (Bangla: "রিডিং"), not "samples", and mention that they come from ${m.uniqueSamples} samples.`
        : "";
}

/**
 * Offline summaries (used when the AI service is unavailable). Always 3 sentences.
 */
export function generateFallbackSummary(data, fileName, style = "executive", lang = "en") {
    const m = extractDataMetrics(data);
    return applyReadingWording(buildFallbackSummary(m, fileName, style, lang), m, lang);
}

function buildFallbackSummary(m, fileName, style, lang) {
    const name = cleanDatasetName(fileName, lang);

    if (lang === "bn") {
        const n = toBanglaDigits;

        if (style === "technical") {
            const s1 = m.phViolations > 0
                ? `গড় পিএইচ ${n(m.avgPH)}, এবং ${n(m.phViolations)}টি নমুনা নিরাপদ সীমা ${n("6.5")} থেকে ${n("8.5")}-এর বাইরে রয়েছে।`
                : `গড় পিএইচ ${n(m.avgPH)}, এবং সব নমুনা নিরাপদ সীমা ${n("6.5")} থেকে ${n("8.5")}-এর মধ্যে রয়েছে।`;
            const s2 = `দ্রবীভূত কঠিন পদার্থের গড় পরিমাণ প্রতি লিটারে ${n(m.avgTDS)} মিলিগ্রাম, এবং গড় ঘোলাভাব ${n(m.avgTurb)} এনটিইউ।`;
            const problems = [];
            if (m.tdsViolations > 0) problems.push(`${n(m.tdsViolations)}টি নমুনায় দ্রবীভূত পদার্থ বেশি`);
            if (m.turbViolations > 0) problems.push(`${n(m.turbViolations)}টি নমুনা অতিরিক্ত ঘোলা`);
            const s3 = problems.length > 0
                ? `${joinList(problems, "bn")}, তাই এসব উৎসের পানি ফিল্টার করা প্রয়োজন।`
                : "সব মান নির্ধারিত সীমার মধ্যে আছে, তাই অতিরিক্ত ফিল্টারের প্রয়োজন নেই।";
            return `${s1} ${s2} ${s3}`;
        }

        if (style === "action") {
            const s1 = m.unsafe > 0
                ? `মোট ${n(m.total)}টি নমুনার মধ্যে ${n(m.unsafe)}টি নমুনার পানি পান করার আগে পরিশোধন করা প্রয়োজন।`
                : `মোট ${n(m.total)}টি নমুনার কোনোটিরই এই মুহূর্তে পরিশোধনের প্রয়োজন নেই।`;
            const steps = [];
            if (m.turbViolations > 0) steps.push("ঘোলাভাব কমাতে পানি ফিল্টার করা");
            if (m.phViolations > 0) steps.push("পিএইচ ঠিক করা");
            if (m.tdsViolations > 0) steps.push("রিভার্স অসমোসিস দিয়ে দ্রবীভূত পদার্থ কমানো");
            const s2 = steps.length > 0
                ? `প্রস্তাবিত পদক্ষেপ হলো ${joinList(steps, "bn")}।`
                : "নিয়মিত পর্যবেক্ষণ ও স্বাভাবিক জীবাণুমুক্তকরণ চালিয়ে যাওয়ার পরামর্শ দেওয়া হচ্ছে।";
            const s3 = "পরিশোধনের পর ক্লোরিন দিয়ে জীবাণুমুক্ত করুন এবং আবার পরীক্ষা করে তারপর পানি সরবরাহ করুন।";
            return `${s1} ${s2} ${s3}`;
        }

        const s1 = `${name}-এর সার্বিক পানির মান ${verdictWord(m.verdict, "bn")}, মোট নমুনার ${n(m.safePct)} শতাংশ খাবার পানির মান পূরণ করেছে।`;
        const s2 = m.unsafe > 0
            ? `মোট ${n(m.total)}টি নমুনার মধ্যে ${n(m.safe)}টি নিরাপদ এবং ${n(m.unsafe)}টি নিরাপদ নয়।`
            : `পরীক্ষা করা ${n(m.total)}টি নমুনার সবগুলোই নিরাপত্তা পরীক্ষায় উত্তীর্ণ হয়েছে।`;
        const s3 = m.unsafe > 0 && m.isReadings
            ? "নিরাপদ উৎসের পানি সরবরাহ করা যাবে, তবে যেসব উৎসে অনিরাপদ রিডিং পাওয়া গেছে সেগুলো পরিশোধন না হওয়া পর্যন্ত বন্ধ রাখুন।"
            : m.unsafe > 0
            ? `নিরাপদ উৎসের পানি সরবরাহ করা যাবে, তবে অনিরাপদ ${n(m.unsafe)}টি উৎসের পানি পরিশোধন না হওয়া পর্যন্ত বন্ধ রাখুন।`
            : "সব উৎসের পানি স্বাভাবিকভাবে সরবরাহ করা যাবে।";
        return `${s1} ${s2} ${s3}`;
    }

    // English
    if (style === "technical") {
        const s1 = m.phViolations > 0
            ? `The average pH is ${m.avgPH}, and ${pl(m.phViolations, "sample")} ${m.phViolations === 1 ? "is" : "are"} outside the safe range of 6.5 to 8.5.`
            : `The average pH is ${m.avgPH}, and all samples are within the safe range of 6.5 to 8.5.`;
        const s2 = `Total dissolved solids average ${m.avgTDS} parts per million, and turbidity, or cloudiness, averages ${m.avgTurb} NTU.`;
        const problems = [];
        if (m.tdsViolations > 0) problems.push(`${pl(m.tdsViolations, "sample")} ${m.tdsViolations === 1 ? "has" : "have"} high dissolved solids`);
        if (m.turbViolations > 0) problems.push(`${pl(m.turbViolations, "sample")} ${m.turbViolations === 1 ? "is" : "are"} too cloudy`);
        const s3 = problems.length > 0
            ? `Extra filtering is needed, because ${joinList(problems, "en")}.`
            : "All readings are within limits, so no extra filtering is needed.";
        return `${s1} ${s2} ${s3}`;
    }

    if (style === "action") {
        const s1 = m.unsafe > 0
            ? `Treatment is needed for ${m.unsafe} of the ${pl(m.total, "sample")} before the water is safe to drink.`
            : `None of the ${m.total} samples need treatment at this time.`;
        const steps = [];
        if (m.turbViolations > 0) steps.push("filtering the water to reduce cloudiness");
        if (m.phViolations > 0) steps.push("adjusting the pH");
        if (m.tdsViolations > 0) steps.push("reducing dissolved solids with reverse osmosis");
        const s2 = steps.length > 0
            ? `The recommended steps are ${joinList(steps, "en")}.`
            : "We recommend continuing regular monitoring and routine disinfection.";
        const s3 = "After treatment, disinfect the water with chlorine and test it again before it is supplied.";
        return `${s1} ${s2} ${s3}`;
    }

    const s1 = `Overall water quality for ${name} is ${verdictWord(m.verdict, "en")}, with ${m.safePct} percent of samples meeting drinking water standards.`;
    const s2 = m.unsafe > 0
        ? `Of the ${m.total} samples tested, ${m.safe} passed all safety checks and ${m.unsafe} did not.`
        : `All ${m.total} samples tested passed every safety check.`;
    const s3 = m.unsafe > 0 && m.isReadings
        ? "Water from the safe sources can be supplied, but any source with failed readings should be held until treated."
        : m.unsafe > 0
        ? `Water from the safe sources can be supplied, but ${m.unsafe === 1 ? "the failed source" : `the ${m.unsafe} failed sources`} should be held until treated.`
        : "All sources are cleared for normal supply.";
    return `${s1} ${s2} ${s3}`;
}

async function callGeminiText(prompt, maxOutputTokens) {
    const apiKey = getGeminiApiKey();
    if (!apiKey) return null;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${PRIMARY_TEXT_MODEL}:generateContent?key=${apiKey}`;
        const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: { temperature: 0.2, maxOutputTokens },
            }),
        });
        clearTimeout(timeoutId);

        if (response.ok) {
            const resData = await response.json();
            const text = resData?.candidates?.[0]?.content?.parts?.[0]?.text;
            if (text && text.trim()) return cleanModelText(text);
        }
    } catch (err) {
        clearTimeout(timeoutId);
        console.warn("Gemini text call notice:", err.message || err);
    }
    return null;
}

/**
 * Returns a 3-sentence summary from Gemini, or the offline summary if that fails.
 */
export async function generateWaterQualitySummary(data, fileName = "", style = "executive", lang = "en") {
    const prompt = buildGeminiPrompt(data, fileName, style, lang);
    // Bangla text uses more tokens than English.
    const text = await callGeminiText(prompt, lang === "bn" ? 500 : 220);
    return text || generateFallbackSummary(data, fileName, style, lang);
}

/** Matches a question against English and Bangla keywords. */
function matchesAny(q, words) {
    return words.some(w => q.includes(w));
}

/**
 * Offline answers to common questions, in English or Bangla.
 */
function getDeterministicAnswer(question, m, name, lang) {
    const q = (question || "").toLowerCase();
    const isViolation = matchesAny(q, ["violat", "limit", "exceed", "out of", "parameter", "সীমা", "লঙ্ঘন", "বাইরে"]);
    const isPH = matchesAny(q, ["ph", "পিএইচ", "অম্ল", "ক্ষার"]);
    const isTurb = matchesAny(q, ["turbid", "cloud", "clear", "ঘোলা"]);
    const isTDS = matchesAny(q, ["tds", "mineral", "solid", "দ্রবীভূত", "খনিজ", "লবণ"]);
    const isTreat = matchesAny(q, ["treat", "action", "fix", "clean", "recommend", "পরিশোধন", "ব্যবস্থা", "করণীয়", "সমাধান", "পরামর্শ"]);
    const isSafe = matchesAny(q, ["safe", "drink", "নিরাপদ", "পান", "খাওয়া", "খাবার"]);

    if (lang === "bn") {
        const n = toBanglaDigits;
        if (isViolation) {
            const parts = [];
            if (m.phViolations > 0) parts.push(`${n(m.phViolations)}টি নমুনায় পিএইচ`);
            if (m.tdsViolations > 0) parts.push(`${n(m.tdsViolations)}টি নমুনায় দ্রবীভূত পদার্থ`);
            if (m.turbViolations > 0) parts.push(`${n(m.turbViolations)}টি নমুনায় ঘোলাভাব`);
            return parts.length > 0
                ? `নিরাপদ সীমার বাইরে রয়েছে ${joinList(parts, "bn")}। মোট ${n(m.unsafe)}টি নমুনা নিরাপদ নয় এবং পরিশোধন প্রয়োজন।`
                : "কোনো মানই নিরাপদ সীমা অতিক্রম করেনি। পিএইচ, দ্রবীভূত পদার্থ এবং ঘোলাভাব সবই সীমার মধ্যে আছে।";
        }
        if (isPH && isTurb) {
            return `গড় পিএইচ ${n(m.avgPH)}, যেখানে নিরাপদ সীমা ${n("6.5")} থেকে ${n("8.5")}, এবং ${n(m.phViolations)}টি নমুনা এই সীমার বাইরে। গড় ঘোলাভাব ${n(m.avgTurb)} এনটিইউ, যেখানে সর্বোচ্চ সীমা ${n(5)}, এবং ${n(m.turbViolations)}টি নমুনা অতিরিক্ত ঘোলা।`;
        }
        if (isPH) {
            return m.phViolations > 0
                ? `গড় পিএইচ ${n(m.avgPH)}, যেখানে নিরাপদ সীমা ${n("6.5")} থেকে ${n("8.5")}। ${n(m.phViolations)}টি নমুনা এই সীমার বাইরে রয়েছে এবং সেগুলোর পিএইচ ঠিক করা প্রয়োজন।`
                : `গড় পিএইচ ${n(m.avgPH)}, যেখানে নিরাপদ সীমা ${n("6.5")} থেকে ${n("8.5")}। সব নমুনা এই সীমার মধ্যে রয়েছে।`;
        }
        if (isTurb) {
            return m.turbViolations > 0
                ? `গড় ঘোলাভাব ${n(m.avgTurb)} এনটিইউ, যেখানে সর্বোচ্চ সীমা ${n(5)} এনটিইউ। ${n(m.turbViolations)}টি নমুনা অতিরিক্ত ঘোলা এবং সেগুলো ফিল্টার করা প্রয়োজন।`
                : `গড় ঘোলাভাব ${n(m.avgTurb)} এনটিইউ, যেখানে সর্বোচ্চ সীমা ${n(5)} এনটিইউ। সব নমুনার পানি পরিষ্কার রয়েছে।`;
        }
        if (isTDS) {
            return m.tdsViolations > 0
                ? `দ্রবীভূত কঠিন পদার্থের গড় পরিমাণ প্রতি লিটারে ${n(m.avgTDS)} মিলিগ্রাম, যেখানে সর্বোচ্চ সীমা ${n(1000)}। ${n(m.tdsViolations)}টি নমুনা এই সীমা অতিক্রম করেছে এবং সেগুলোর পরিশোধন প্রয়োজন।`
                : `দ্রবীভূত কঠিন পদার্থের গড় পরিমাণ প্রতি লিটারে ${n(m.avgTDS)} মিলিগ্রাম, যেখানে সর্বোচ্চ সীমা ${n(1000)}। সব নমুনা এই সীমার মধ্যে রয়েছে।`;
        }
        if (isTreat) {
            return "প্রথমে ফিল্টার করে পানির ঘোলাভাব কমান এবং প্রয়োজন হলে পিএইচ ঠিক করুন। এরপর ক্লোরিন দিয়ে জীবাণুমুক্ত করে আবার পরীক্ষা করুন, তারপর পানি সরবরাহ করুন।";
        }
        if (isSafe) {
            return Number(m.safePct) >= 85
                ? `পানি মূলত নিরাপদ, মোট নমুনার ${n(m.safePct)} শতাংশ খাবার পানির মান পূরণ করেছে। ${m.unsafe > 0 ? `তবে ${n(m.unsafe)}টি নমুনা নিরাপদ নয়, তাই সেগুলোর পানি পান করার আগে পরিশোধন করুন।` : "সব নমুনার পানি পান করার জন্য নিরাপদ।"}`
                : `পানির মান উদ্বেগজনক, মাত্র ${n(m.safePct)} শতাংশ নমুনা খাবার পানির মান পূরণ করেছে। ${n(m.unsafe)}টি নমুনা নিরাপদ নয়, তাই পরিশোধন ছাড়া এই পানি পান করবেন না।`;
        }
        return `${name}-এর ${n(m.total)}টি নমুনার মধ্যে ${n(m.safe)}টি নিরাপদ এবং ${n(m.unsafe)}টি নিরাপদ নয়, অর্থাৎ ${n(m.safePct)} শতাংশ নমুনা মান পূরণ করেছে। আপনি পিএইচ, ঘোলাভাব, দ্রবীভূত পদার্থ বা পরিশোধন সম্পর্কে প্রশ্ন করতে পারেন।`;
    }

    // English
    if (isViolation) {
        const parts = [];
        if (m.phViolations > 0) parts.push(`pH in ${pl(m.phViolations, "sample")}`);
        if (m.tdsViolations > 0) parts.push(`dissolved solids in ${pl(m.tdsViolations, "sample")}`);
        if (m.turbViolations > 0) parts.push(`turbidity in ${pl(m.turbViolations, "sample")}`);
        return parts.length > 0
            ? `The readings outside safe limits are ${joinList(parts, "en")}. In total, ${pl(m.unsafe, "sample")} ${m.unsafe === 1 ? "is" : "are"} unsafe and ${m.unsafe === 1 ? "needs" : "need"} treatment.`
            : "No readings are outside safe limits. pH, dissolved solids and turbidity are all within range.";
    }
    if (isPH && isTurb) {
        return `The average pH is ${m.avgPH}, against a safe range of 6.5 to 8.5, with ${pl(m.phViolations, "sample")} outside that range. The average turbidity is ${m.avgTurb} NTU, against a limit of 5, with ${pl(m.turbViolations, "sample")} above the limit.`;
    }
    if (isPH) {
        return m.phViolations > 0
            ? `The average pH is ${m.avgPH}, and the safe range is 6.5 to 8.5. In total, ${pl(m.phViolations, "sample")} ${m.phViolations === 1 ? "is" : "are"} outside this range and need pH adjustment.`
            : `The average pH is ${m.avgPH}, and the safe range is 6.5 to 8.5. All samples are within this range.`;
    }
    if (isTurb) {
        return m.turbViolations > 0
            ? `The average turbidity, or cloudiness, is ${m.avgTurb} NTU, and the limit is 5 NTU. In total, ${pl(m.turbViolations, "sample")} ${m.turbViolations === 1 ? "is" : "are"} too cloudy and need filtering.`
            : `The average turbidity, or cloudiness, is ${m.avgTurb} NTU, and the limit is 5 NTU. All samples are clear.`;
    }
    if (isTDS) {
        return m.tdsViolations > 0
            ? `Total dissolved solids average ${m.avgTDS} parts per million, and the limit is 1000. In total, ${pl(m.tdsViolations, "sample")} ${m.tdsViolations === 1 ? "is" : "are"} above this limit and need treatment.`
            : `Total dissolved solids average ${m.avgTDS} parts per million, and the limit is 1000. All samples are within this limit.`;
    }
    if (isTreat) {
        return "First, filter the water to reduce cloudiness and adjust the pH where needed. Then disinfect it with chlorine and test it again before it is supplied.";
    }
    if (isSafe) {
        return Number(m.safePct) >= 85
            ? `The water is mostly safe, with ${m.safePct} percent of samples meeting drinking water standards. ${m.unsafe > 0 ? `However, ${pl(m.unsafe, "sample")} ${m.unsafe === 1 ? "is" : "are"} unsafe and should be treated before drinking.` : "All samples are safe to drink."}`
            : `Water quality is a concern, with only ${m.safePct} percent of samples meeting drinking water standards. Because ${pl(m.unsafe, "sample")} ${m.unsafe === 1 ? "is" : "are"} unsafe, this water should not be used for drinking without treatment.`;
    }
    return `Of the ${m.total} samples in ${name}, ${m.safe} are safe and ${m.unsafe} are not, which is ${m.safePct} percent compliance. You can ask about pH, turbidity, dissolved solids or treatment.`;
}

/**
 * Answers a question about the current dataset in 2 short, professional sentences.
 */
export async function askWaterQualityVoiceAssistant(question, data, fileName = "", lang = "en") {
    const m = extractDataMetrics(data);
    const name = cleanDatasetName(fileName, lang);

    const prompt = `You are AquaSense Assistant, a professional water quality assistant answering a question by voice.
Dataset: "${name}"
Metrics: Total samples: ${m.total} | Safe: ${m.safe} (${m.safePct}%) | Unsafe: ${m.unsafe}
Averages: pH: ${m.avgPH} (${m.phViolations} out of range 6.5 to 8.5) | Total dissolved solids: ${m.avgTDS} ppm (${m.tdsViolations} above 1000) | Turbidity: ${m.avgTurb} NTU (${m.turbViolations} above 5)${datasetNote(m)}

Question: "${question}"

RULES:
1. No greetings or filler. Never start with "Hello", "Sure", "Certainly" or "Thank you".
2. Answer directly in 2 short sentences, using the exact numbers above.
3. No markdown, asterisks or bullet points.

${LANGUAGE_RULES[lang] || LANGUAGE_RULES.en}`;

    const text = await callGeminiText(prompt, lang === "bn" ? 350 : 150);
    return text || applyReadingWording(getDeterministicAnswer(question, m, name, lang), m, lang);
}

/* ---------- Neural audio (Gemini TTS) ---------- */

// Asking for a "calm, steady pace" made the voice read at about half speed with long pauses.
const TTS_STYLE = {
    en: "Read this aloud as a friendly, natural female presenter, at a normal conversational speed — not slow, no long pauses — with clear, neutral English pronunciation:",
    bn: "Read this aloud in Bangla as a friendly, natural female presenter from Dhaka, at a normal conversational speed — not slow, no long pauses — with standard Bangladeshi (Dhaka) pronunciation. Read Bangla numbers naturally:",
};

/**
 * Shortens long silences and trims the start/end of 16-bit mono PCM, so the voice never sounds
 * "stuck" between sentences. Pauses longer than MAX_PAUSE are cut down to MAX_PAUSE.
 */
function tightenPcm(bytes, sampleRate) {
    const samples = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
    const win = Math.max(1, Math.round(sampleRate * 0.02)); // 20 ms windows
    const MAX_PAUSE = Math.round(sampleRate * 0.42);
    const EDGE = Math.round(sampleRate * 0.12);
    const THRESH = 420;
    const loud = [];
    for (let i = 0; i < samples.length; i += win) {
        let sum = 0, n = 0;
        for (let j = i; j < Math.min(samples.length, i + win); j += 4) { sum += samples[j] * samples[j]; n++; }
        loud.push(Math.sqrt(sum / Math.max(1, n)) > THRESH);
    }
    const first = loud.indexOf(true), last = loud.lastIndexOf(true);
    if (first < 0) return bytes;
    const out = [];
    const start = Math.max(0, first * win - EDGE);
    const end = Math.min(samples.length, (last + 1) * win + EDGE);
    let quiet = 0;
    for (let w = Math.floor(start / win); w * win < end; w++) {
        const from = Math.max(start, w * win), to = Math.min(end, (w + 1) * win);
        if (loud[w]) quiet = 0; else quiet += to - from;
        if (!loud[w] && quiet > MAX_PAUSE) continue; // drop the excess part of a long pause
        out.push(samples.subarray(from, to));
    }
    const total = out.reduce((a, c) => a + c.length, 0);
    const merged = new Int16Array(total);
    let o = 0;
    out.forEach((c) => { merged.set(c, o); o += c.length; });
    return new Uint8Array(merged.buffer);
}

/** Reads PCM out of a WAV file (any header size). */
function wavToPcm(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let sampleRate = 24000, channels = 1, bits = 16, off = 12;
    while (off + 8 <= bytes.length) {
        const id = String.fromCharCode(...bytes.subarray(off, off + 4));
        const size = view.getUint32(off + 4, true);
        if (id === "fmt ") { channels = view.getUint16(off + 10, true); sampleRate = view.getUint32(off + 12, true); bits = view.getUint16(off + 22, true); }
        if (id === "data") return { pcm: bytes.subarray(off + 8, off + 8 + size), sampleRate, channels, bits };
        off += 8 + size + (size % 2);
    }
    return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function base64ToBytes(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

/** Wraps raw 16-bit PCM in a WAV header so browsers can play and download it. */
function pcmToWavBlob(pcmBytes, sampleRate = 24000, channels = 1) {
    const header = new ArrayBuffer(44);
    const view = new DataView(header);
    const writeStr = (offset, str) => { for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i)); };
    const byteRate = sampleRate * channels * 2;

    writeStr(0, "RIFF");
    view.setUint32(4, 36 + pcmBytes.length, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, channels * 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, pcmBytes.length, true);

    return new Blob([header, pcmBytes], { type: "audio/wav" });
}

/**
 * Generates natural neural speech audio with Gemini TTS. Returns a playable URL, or null.
 */
export async function generateAiAudioWav(text, voiceName = DEFAULT_AI_VOICE, lang = "en") {
    const apiKey = getGeminiApiKey();
    if (!apiKey || !text) return null;
    if (!AI_VOICES.some((v) => v.id === voiceName)) voiceName = DEFAULT_AI_VOICE;

    const spoken = toSpokenText(text, lang);
    const cacheKey = `${lang}::${voiceName}::${spoken.trim()}`;
    if (audioCache.has(cacheKey)) return audioCache.get(cacheKey);

    const request = async (model) => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 45000);
        try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
            const response = await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                signal: controller.signal,
                body: JSON.stringify({
                    contents: [{ parts: [{ text: `${TTS_STYLE[lang] || TTS_STYLE.en}\n${spoken}` }] }],
                    generationConfig: {
                        responseModalities: ["AUDIO"],
                        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
                    },
                }),
            });
            if (!response.ok) return { status: response.status };
            const data = await response.json();
            const inline = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
            return inline?.data ? { inline } : { status: 0 };
        } catch (err) {
            console.warn("Neural audio generation notice:", err.message || err);
            return { status: -1 };
        } finally {
            clearTimeout(timeoutId);
        }
    };

    let res = await request(PRIMARY_AUDIO_MODEL);
    if (res.status === 429) { await sleep(2500); res = await request(PRIMARY_AUDIO_MODEL); } // rate limit: one retry
    if (!res.inline) {
        console.warn(`TTS ${PRIMARY_AUDIO_MODEL} returned status ${res.status}; trying ${FALLBACK_AUDIO_MODEL}`);
        res = await request(FALLBACK_AUDIO_MODEL);
    }
    if (!res.inline) return null;

    try {
        const { inline } = res;
        const raw = base64ToBytes(inline.data);
        const mime = (inline.mimeType || "").toLowerCase();
        let pcm, sampleRate = 24000;
        if (mime.includes("wav") || (raw[0] === 0x52 && raw[1] === 0x49)) {
            const w = wavToPcm(raw);
            if (!w || w.bits !== 16 || w.channels !== 1) {
                const url = `data:${inline.mimeType};base64,${inline.data}`;
                audioCache.set(cacheKey, url);
                return url;
            }
            pcm = w.pcm; sampleRate = w.sampleRate;
        } else if (mime.includes("mpeg") || mime.includes("ogg")) {
            const url = `data:${inline.mimeType};base64,${inline.data}`;
            audioCache.set(cacheKey, url);
            return url;
        } else {
            // Raw PCM (audio/L16;rate=24000)
            const rateMatch = mime.match(/rate=(\d+)/);
            sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
            pcm = raw;
        }
        const audioUrl = URL.createObjectURL(pcmToWavBlob(tightenPcm(new Uint8Array(pcm), sampleRate), sampleRate));

        if (audioCache.size > 30) {
            const firstKey = audioCache.keys().next().value;
            const old = audioCache.get(firstKey);
            if (old && old.startsWith("blob:")) URL.revokeObjectURL(old);
            audioCache.delete(firstKey);
        }
        audioCache.set(cacheKey, audioUrl);
        return audioUrl;
    } catch (err) {
        console.warn("Neural audio decode notice:", err.message || err);
        return null;
    }
}

/**
 * Downloads WAV audio file directly to user device.
 */
export function downloadAudioWavFile(audioDataUrl, filename = "AquaSense_Voice_Briefing.wav") {
    if (!audioDataUrl) return;
    const link = document.createElement("a");
    link.href = audioDataUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}
