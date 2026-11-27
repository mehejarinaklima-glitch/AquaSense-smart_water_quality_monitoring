// Builds a timeline of notable events from a dataset's rows, for files that have no
// recorded live-session events (uploads, older sessions).
import { PARAMS, toneOf } from "./paramBands";

const MAX_EVENTS = 400;
const LIMIT_PARAMS = PARAMS.slice(0, 3); // temperature has no WHO / KEBS limit

// Auto-generated IDs ("Sample-12", "Live-3") add nothing to the text.
const realSampleId = (id) => (id != null && !/^(Sample|Live)-\d+$/.test(String(id)) ? String(id) : null);
const fmt = (p, v) => `${Number(v).toFixed(p.digits)}${p.unit ? ` ${p.unit}` : ""}`;

export function buildDataTimeline(rows) {
    if (!rows?.length) return [];
    const hasTime = rows.some((r) => r.timestamp);
    const ordered = hasTime
        ? [...rows].sort((a, b) => (a.timestamp && b.timestamp ? a.timestamp.localeCompare(b.timestamp) : 0))
        : rows;
    const spanDays = hasTime ? (new Date(ordered[ordered.length - 1].timestamp) - new Date(ordered[0].timestamp)) / 86400000 : 0;
    const withDate = spanDays >= 1;
    const events = [];
    let skipped = 0;
    const add = (r, i, kind, text) => {
        if (events.length >= MAX_EVENTS) { skipped++; return; }
        const sid = realSampleId(r.sampleId);
        events.push({ id: events.length + 1, at: r.timestamp || null, label: `#${i + 1}`, withDate, kind, text: sid ? `${sid} · ${text}` : text });
    };

    add(ordered[0], 0, "start", "First reading");

    // Repeated readings of the same sample → one entry per sample and failing parameter.
    const groups = new Map();
    ordered.forEach((r, i) => {
        const k = realSampleId(r.sampleId);
        if (!k) return;
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push([r, i]);
    });
    const bySample = groups.size > 1 && ordered.length / groups.size >= 3;

    if (bySample) {
        for (const g of groups.values()) {
            for (const p of LIMIT_PARAMS) {
                const bad = g.filter(([r]) => toneOf(p.key, r.measurements?.[p.key]) === "danger");
                if (!bad.length) continue;
                const vals = bad.map(([r]) => r.measurements[p.key]);
                const worst = p.key === "pH"
                    ? vals.reduce((w, v) => (Math.abs(v - 7.5) > Math.abs(w - 7.5) ? v : w))
                    : Math.max(...vals);
                const [first, idx] = bad[0];
                add(first, idx, "alert", `${p.label} out of limit in ${bad.length} of ${g.length} readings (${p.key === "pH" ? "worst" : "up to"} ${fmt(p, worst)}, limit ${p.limitText})`);
            }
        }
    } else {
        // One continuous stream → log each time a parameter crosses its limit and comes back.
        const prev = {};
        ordered.forEach((r, i) => {
            for (const p of LIMIT_PARAMS) {
                const v = r.measurements?.[p.key];
                const tone = toneOf(p.key, v);
                if (!tone) continue;
                const before = prev[p.key];
                if (tone === "danger" && before !== "danger") add(r, i, "alert", `${p.label} out of limit · ${fmt(p, v)} (limit ${p.limitText})`);
                else if (tone !== "danger" && before === "danger") add(r, i, "ok", `${p.label} back within limit · ${fmt(p, v)}`);
                prev[p.key] = tone;
            }
        });
    }

    const last = ordered[ordered.length - 1];
    events.push({ id: events.length + 1, at: last.timestamp || null, label: `#${ordered.length}`, withDate, kind: "end", text: `Last reading · ${ordered.length.toLocaleString()} reading${ordered.length === 1 ? "" : "s"}${bySample ? ` from ${groups.size.toLocaleString()} samples` : ""} in total` });
    if (skipped) events.push({ id: events.length + 1, at: null, label: "", kind: "info", text: `${skipped.toLocaleString()} more events not listed` });
    return events;
}
