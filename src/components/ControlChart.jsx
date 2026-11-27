import { useMemo, useState } from "react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine } from "recharts";
import { PARAMS } from "../utils/paramBands";
import { PH_MIN, PH_MAX, TDS_MAX_PPM, TURBIDITY_MAX_NTU } from "../utils/whoKebsRule";

const MAX_POINTS = 1200; // drawn points; flagged readings are always kept
const LIMIT_LINES = {
    pH: [PH_MIN, PH_MAX],
    TDS_ppm: [TDS_MAX_PPM],
    Turbidity_NTU: [TURBIDITY_MAX_NTU],
    Temperature_C: [],
};

// Smallest spread we treat as real; below this it's just sensor resolution (avoids flagging tiny steps).
const MIN_SIGMA = { pH: 0.02, TDS_ppm: 2, Turbidity_NTU: 0.2, Temperature_C: 0.1 };

// Control limits = mean ± 3 standard deviations. Slow settling of a probe stays inside;
// sudden spikes and dips (loose probe, air bubble, bad contact) fall outside.
function controlStats(values, param) {
    const v = values.filter((x) => Number.isFinite(x));
    if (v.length < 3) return null;
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (v.length - 1));
    const sigma = Math.max(sd, MIN_SIGMA[param] ?? 0);
    return { mean, sigma, ucl: mean + 3 * sigma, lcl: mean - 3 * sigma };
}

function Dot({ cx, cy, payload }) {
    if (!payload?.flag || cx == null || cy == null) return null;
    return <path d={`M${cx},${cy - 6} L${cx + 5.5},${cy + 4} L${cx - 5.5},${cy + 4} Z`} fill="var(--danger)" stroke="var(--bg-card)" strokeWidth={1.5} />;
}

function ControlTooltip({ active, payload, unit, digits }) {
    if (!active || !payload?.length) return null;
    const d = payload[0].payload;
    return (
        <div className="chart-tooltip">
            <p className="font-semibold mb-1 text-[var(--text-primary)]">Reading #{d.n}{d.sample ? ` · ${d.sample}` : ""}</p>
            {d.time && <p className="text-[var(--text-muted)] mb-1">{new Date(d.time).toLocaleString()}</p>}
            <div className="row"><span>Value</span><b>{d.v.toFixed(digits)} {unit}</b></div>
            {d.flag && <p className="mt-1 font-medium text-[var(--danger)]">Outside control limits{d.flag === "high" ? " (spike)" : " (dip)"}</p>}
        </div>
    );
}

export default function ControlChart({ rows }) {
    const [param, setParam] = useState("TDS_ppm");
    const [pick, setPick] = useState(null); // sample to zoom into; null = automatic, "" = all samples
    const meta = PARAMS.find((p) => p.key === param);

    const { all, stats, flagged, total, perSample, samples, worst, sampleList } = useMemo(() => {
        // Time order when timestamps exist, otherwise the order in the file.
        const ordered = rows.some((r) => r.timestamp)
            ? [...rows].sort((a, b) => (a.timestamp && b.timestamp ? a.timestamp.localeCompare(b.timestamp) : 0))
            : rows;
        const all = ordered
            .map((r, i) => ({ n: i + 1, v: r.measurements?.[param], sample: r.sampleId, time: r.timestamp }))
            .filter((p) => p.v != null && Number.isFinite(p.v));
        const empty = { all: [], stats: null, flagged: 0, total: all.length, perSample: false, samples: 0, worst: null, sampleList: [] };
        if (all.length < 3) return empty;

        // Repeated readings of the same sample (e.g. 30 per sample) → limits per sample, because
        // different samples are different water; one set of limits would flag every change of sample.
        const groups = new Map();
        for (const p of all) {
            const k = p.sample ?? "__all";
            if (!groups.has(k)) groups.set(k, []);
            groups.get(k).push(p);
        }
        const perSample = groups.size > 1 && all.length / groups.size >= 3;
        const sets = perSample ? [...groups.values()] : [all];
        let worst = null;
        const sigmas = [];
        for (const g of sets) {
            const s = controlStats(g.map((p) => p.v), param);
            for (const p of g) {
                if (!s) { p.flag = null; continue; }
                Object.assign(p, { mean: s.mean, ucl: s.ucl, lcl: s.lcl });
                p.flag = p.v > s.ucl ? "high" : p.v < s.lcl ? "low" : null;
            }
            if (s) sigmas.push(s.sigma);
            const f = g.filter((p) => p.flag).length;
            if (perSample && f && (!worst || f > worst.count)) worst = { sample: g[0].sample, count: f, of: g.length };
        }
        const whole = controlStats(all.map((p) => p.v), param);
        sigmas.sort((a, b) => a - b);
        const stats = perSample ? { ...whole, sigma: sigmas[Math.floor(sigmas.length / 2)] ?? 0 } : whole;
        if (!perSample) for (const p of all) Object.assign(p, { mean: whole.mean, ucl: whole.ucl, lcl: whole.lcl });

        // Samples with flags first, so the picker leads with the ones worth looking at.
        const sampleList = perSample
            ? [...groups.entries()].map(([id, g]) => ({ id, flags: g.filter((p) => p.flag).length, n: g.length }))
                .sort((a, b) => b.flags - a.flags || String(a.id).localeCompare(String(b.id), undefined, { numeric: true }))
            : [];
        return { all, stats, flagged: all.filter((p) => p.flag).length, total: all.length, perSample, samples: groups.size, worst, sampleList };
    }, [rows, param]);

    // Which sample is on screen: the user's pick, else the least steady sample, else all.
    const selected = !perSample ? "" : pick === null ? (worst?.sample ?? "") : pick;
    const points = useMemo(() => {
        const base = selected === "" ? all : all.filter((p) => p.sample === selected);
        const step = Math.max(1, Math.ceil(base.length / MAX_POINTS));
        return step === 1 ? base : base.filter((p, i) => p.flag || i % step === 0 || i === base.length - 1);
    }, [all, selected]);
    const showLimits = !perSample || selected !== "";
    const shownTotal = selected === "" ? total : all.filter((p) => p.sample === selected).length;

    const d = meta.digits;
    const limits = LIMIT_LINES[param];
    const fmt = (x) => Number(x).toFixed(d);

    return (
        <div>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div className="segmented" role="tablist" aria-label="Parameter">
                    {PARAMS.map((p) => (
                        <button key={p.key} type="button" role="tab" aria-selected={param === p.key} className={param === p.key ? "active" : ""} onClick={() => setParam(p.key)}>
                            {p.label}
                        </button>
                    ))}
                </div>
                {stats && (
                    <span className={`badge ${flagged ? "badge-danger" : "badge-safe"}`}>
                        {flagged ? `${flagged.toLocaleString()} of ${total.toLocaleString()} readings flagged` : "No readings outside control limits"}
                    </span>
                )}
            </div>

            {!stats ? (
                <p className="text-[13px] text-center py-16 text-[var(--text-muted)]">Not enough {meta.label.toLowerCase()} readings for a control chart (needs at least 3).</p>
            ) : (
                <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
                        {(perSample ? [
                            ["Samples checked", samples.toLocaleString(), ""],
                            ["Dataset average", fmt(stats.mean), meta.unit],
                            ["Typical noise within a sample (σ)", fmt(stats.sigma), meta.unit],
                            ["Least steady sample", worst ? `${worst.sample}` : "None", worst ? `${worst.count} flagged` : ""],
                        ] : [
                            ["Average", fmt(stats.mean), meta.unit],
                            ["Upper control limit", fmt(stats.ucl), meta.unit],
                            ["Lower control limit", fmt(stats.lcl), meta.unit],
                            ["Typical variation (σ)", fmt(stats.sigma), meta.unit],
                        ]).map(([label, val, sub]) => (
                            <div key={label} className="p-3 rounded-[10px] bg-[var(--bg-secondary)] border border-[var(--border-subtle)] min-w-0">
                                <p className="text-[12px] text-[var(--text-muted)]">{label}</p>
                                <p className="mt-0.5 text-[15px] font-semibold text-[var(--text-primary)] tabular truncate">{val} <span className="text-[12px] font-normal text-[var(--text-muted)]">{sub}</span></p>
                            </div>
                        ))}
                    </div>
                    {perSample && (
                        <div className="flex flex-wrap items-center gap-2 mb-2">
                            <label htmlFor="cc-sample" className="text-[12.5px] text-[var(--text-secondary)]">Show</label>
                            <select id="cc-sample" className="input-field !h-[34px] !w-auto !py-0 text-[13px]" value={selected} onChange={(e) => setPick(e.target.value)}>
                                <option value="">All {samples.toLocaleString()} samples (flags only)</option>
                                {sampleList.map((s) => (
                                    <option key={s.id} value={s.id}>{s.id}{s.flags ? ` · ${s.flags} flagged` : ""}</option>
                                ))}
                            </select>
                            {selected !== "" && <span className="text-[12px] text-[var(--text-muted)]">{shownTotal} readings with this sample’s own limits</span>}
                        </div>
                    )}
                    <div role="img" aria-label={`Control chart of ${meta.label}: ${perSample ? `limits worked out per sample across ${samples} samples` : `average ${fmt(stats.mean)}, control limits ${fmt(stats.lcl)} to ${fmt(stats.ucl)} ${meta.unit}`}; ${flagged} readings outside.`}>
                        <ResponsiveContainer width="100%" height={280}>
                            <LineChart data={points} margin={{ top: 10, right: 12, left: -8, bottom: 0 }}>
                                <CartesianGrid vertical={false} />
                                <XAxis dataKey="n" type="number" domain={["dataMin", "dataMax"]} tickLine={false} minTickGap={40} />
                                <YAxis tickLine={false} axisLine={false} domain={["auto", "auto"]} tickFormatter={(x) => Number(x.toFixed(d))} />
                                <Tooltip content={<ControlTooltip unit={meta.unit} digits={d} />} />
                                {limits.map((l) => (
                                    <ReferenceLine key={l} y={l} stroke="var(--warning)" strokeWidth={1.5} strokeDasharray="2 3" label={{ value: `Limit ${l}`, position: "insideTopLeft", fill: "var(--warning)", fontSize: 11 }} />
                                ))}
                                {showLimits && <Line type="stepAfter" dataKey="ucl" stroke="var(--danger)" strokeWidth={1.25} strokeDasharray="6 4" dot={false} activeDot={false} isAnimationActive={false} />}
                                {showLimits && <Line type="stepAfter" dataKey="mean" stroke="var(--text-muted)" strokeWidth={1} dot={false} activeDot={false} isAnimationActive={false} />}
                                {showLimits && <Line type="stepAfter" dataKey="lcl" stroke="var(--danger)" strokeWidth={1.25} strokeDasharray="6 4" dot={false} activeDot={false} isAnimationActive={false} />}
                                <Line type="linear" dataKey="v" stroke="var(--cc-line)" strokeWidth={selected === "" && perSample ? 1 : 1.75} dot={<Dot />} activeDot={{ r: 4, fill: "var(--cc-line)", stroke: "var(--bg-card)", strokeWidth: 2 }} isAnimationActive={false} />
                            </LineChart>
                        </ResponsiveContainer>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-[var(--text-secondary)]">
                        <span className="inline-flex items-center gap-1.5"><i className="inline-block w-4 h-[2px] bg-[var(--cc-line)]" />Reading</span>
                        <span className="inline-flex items-center gap-1.5"><i className="inline-block w-4 border-t-2 border-dashed border-[var(--danger)]" />Control limits (±3σ{perSample ? ", per sample" : ""})</span>
                        <span className="inline-flex items-center gap-1.5"><i className="inline-block w-4 h-[1.5px] bg-[var(--text-muted)]" />{perSample ? "Sample average" : "Average"}</span>
                        {limits.length > 0 && <span className="inline-flex items-center gap-1.5"><i className="inline-block w-4 border-t-2 border-dotted border-[var(--warning)]" />WHO / KEBS limit</span>}
                        <span className="inline-flex items-center gap-1.5"><svg width="12" height="11" aria-hidden="true"><path d="M6,0 L12,11 L0,11 Z" fill="var(--danger)" /></svg>Flagged: likely sensor spike or sudden change</span>
                    </div>
                    {points.length < shownTotal && <p className="mt-1 text-[12px] text-[var(--text-muted)]">Showing {points.length.toLocaleString()} of {shownTotal.toLocaleString()} readings; every flagged reading is shown.</p>}
                </>
            )}
        </div>
    );
}
