// Custom SVG visuals for the hybrid model results.
import { useMemo, useState } from "react";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { CLASS_COLORS } from "../ml/runHybrid";

const pct = (v, d = 0) => `${(v * 100).toFixed(d)}%`;
const LOW = "#2563eb", HIGH = "#ec4899"; // SHAP-style feature value colours (low → high)
const mixHex = (a, b, t) => {
    const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const [x, y] = [p(a), p(b)];
    return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(",")})`;
};

/* ═════════════ 1. Class ring ═════════════ */
export function ClassRing({ classes, counts, total, unit = "samples" }) {
    const R = 86, r = 60, cx = 110, cy = 110;
    const items = classes.map((c) => ({ c, n: counts[c] || 0 })).filter((d) => d.n > 0);
    const top = [...items].sort((a, b) => b.n - a.n)[0];
    const gap = items.length > 1 ? 0.025 : 0;
    let a0 = -Math.PI / 2;
    const arcs = items.map((d) => {
        const sweep = (d.n / total) * Math.PI * 2;
        const s = a0 + gap / 2, e = a0 + sweep - gap / 2;
        a0 += sweep;
        const large = e - s > Math.PI ? 1 : 0;
        const P = (rad, ang) => [cx + rad * Math.cos(ang), cy + rad * Math.sin(ang)];
        const [x1, y1] = P(R, s), [x2, y2] = P(R, e), [x3, y3] = P(r, e), [x4, y4] = P(r, s);
        return { ...d, path: items.length === 1
            ? `M${cx - R},${cy}A${R},${R} 0 1 1 ${cx + R},${cy}A${R},${R} 0 1 1 ${cx - R},${cy}M${cx - r},${cy}A${r},${r} 0 1 0 ${cx + r},${cy}A${r},${r} 0 1 0 ${cx - r},${cy}Z`
            : `M${x1},${y1}A${R},${R} 0 ${large} 1 ${x2},${y2}L${x3},${y3}A${r},${r} 0 ${large} 0 ${x4},${y4}Z` };
    });
    const [hover, setHover] = useState(null);
    const focus = hover ? items.find((d) => d.c === hover) : top;
    return (
        <div className="flex flex-col sm:flex-row items-center gap-5">
            <svg viewBox="0 0 220 220" className="w-[210px] h-[210px] flex-shrink-0" role="img" aria-label="Samples per predicted problem type">
                <defs>
                    <filter id="ringShadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="3" stdDeviation="4" floodOpacity=".18" /></filter>
                </defs>
                <circle cx={cx} cy={cy} r={(R + r) / 2} fill="none" stroke="var(--bg-tertiary)" strokeWidth={R - r} />
                <g filter="url(#ringShadow)">
                    {arcs.map((d) => (
                        <path key={d.c} d={d.path} fill={CLASS_COLORS[d.c]} fillRule="evenodd" opacity={hover && hover !== d.c ? 0.35 : 1}
                            style={{ transition: "opacity .2s" }} onMouseEnter={() => setHover(d.c)} onMouseLeave={() => setHover(null)} />
                    ))}
                </g>
                <text x={cx} y={cy - 8} textAnchor="middle" fontSize="26" fontWeight="700" fill="var(--text-primary)">{pct(focus.n / total)}</text>
                <text x={cx} y={cy + 14} textAnchor="middle" fontSize="12" fontWeight="600" fill={CLASS_COLORS[focus.c]}>{focus.c}</text>
                <text x={cx} y={cy + 30} textAnchor="middle" fontSize="10.5" fill="var(--text-muted)">{focus.n} of {total} {unit}</text>
            </svg>
            <ul className="flex-1 w-full space-y-1.5">
                {items.sort((a, b) => b.n - a.n).map((d) => (
                    <li key={d.c} className="flex items-center gap-2.5 text-[13px] px-2 py-1.5 rounded-[8px] cursor-default transition-colors"
                        style={{ background: hover === d.c ? "var(--bg-secondary)" : "transparent" }}
                        onMouseEnter={() => setHover(d.c)} onMouseLeave={() => setHover(null)}>
                        <i className="w-2.5 h-2.5 rounded-[3px] flex-shrink-0" style={{ background: CLASS_COLORS[d.c] }} />
                        <span className="flex-1 text-[var(--text-secondary)]">{d.c}</span>
                        <b className="tabular text-[var(--text-primary)]">{d.n}</b>
                        <span className="tabular text-[12px] text-[var(--text-muted)] w-12 text-right">{pct(d.n / total, 1)}</span>
                    </li>
                ))}
            </ul>
        </div>
    );
}

/* ═════════════ 2. Rule → Model flow (Sankey) ═════════════ */
export function RuleModelSankey({ classes, confusion }) {
    const W = 620, H = 340, NW = 14, PAD = 8, LX = 150, RX = W - 150 - NW;
    const left = classes.map((c, i) => ({ c, i, n: confusion[i].reduce((a, b) => a + b, 0) })).filter((d) => d.n > 0);
    const right = classes.map((c, j) => ({ c, j, n: confusion.reduce((a, row) => a + row[j], 0) })).filter((d) => d.n > 0);
    const total = left.reduce((a, d) => a + d.n, 0) || 1;
    const MINH = 22; // every class gets room for its label, the rest is shared by size
    const place = (nodes) => {
        const free = H - 30 - PAD * (nodes.length - 1) - MINH * nodes.length;
        let y = 10;
        return nodes.map((d) => { const h = MINH + (d.n / total) * Math.max(0, free); const node = { ...d, y, h, cur: y }; y += h + PAD; return node; });
    };
    const L = place(left), R = place(right);
    const [hover, setHover] = useState(null);
    const links = [];
    L.forEach((a) => R.forEach((b) => {
        const v = confusion[a.i][b.j];
        if (!v) return;
        const h1 = (v / a.n) * a.h, h2 = (v / b.n) * b.h;
        const y1 = a.cur, y2 = b.cur;
        a.cur += h1; b.cur += h2;
        const x1 = LX + NW, x2 = RX, mx = (x1 + x2) / 2;
        links.push({
            key: `${a.c}>${b.c}`, v, agree: a.c === b.c, from: a.c, to: b.c,
            d: `M${x1},${y1}C${mx},${y1} ${mx},${y2} ${x2},${y2}L${x2},${y2 + h2}C${mx},${y2 + h2} ${mx},${y1 + h1} ${x1},${y1 + h1}Z`,
        });
    }));
    const mism = links.filter((l) => !l.agree).reduce((a, l) => a + l.v, 0);
    return (
        <div>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Rule label to model label flow">
                <defs>
                    {links.map((l) => (
                        <linearGradient key={l.key} id={`sk-${l.key.replace(/\W/g, "")}`} x1="0" x2="1">
                            <stop offset="0%" stopColor={CLASS_COLORS[l.from]} />
                            <stop offset="100%" stopColor={CLASS_COLORS[l.to]} />
                        </linearGradient>
                    ))}
                </defs>
                <text x={LX + NW / 2} y={H - 2} textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--text-muted)" letterSpacing=".08em">RULE LABEL</text>
                <text x={RX + NW / 2} y={H - 2} textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--text-muted)" letterSpacing=".08em">MODEL</text>
                {links.map((l) => (
                    <path key={l.key} d={l.d} fill={`url(#sk-${l.key.replace(/\W/g, "")})`}
                        opacity={hover ? (hover === l.key ? 0.85 : 0.12) : l.agree ? 0.42 : 0.75}
                        stroke={l.agree ? "none" : "#ef4444"} strokeWidth={l.agree ? 0 : 1.2} strokeDasharray={l.agree ? undefined : "4 3"}
                        style={{ transition: "opacity .2s", cursor: "pointer" }}
                        onMouseEnter={() => setHover(l.key)} onMouseLeave={() => setHover(null)}>
                        <title>{`${l.from} → ${l.to}: ${l.v} sample${l.v === 1 ? "" : "s"}`}</title>
                    </path>
                ))}
                {L.map((d) => (
                    <g key={`l${d.c}`}>
                        <rect x={LX} y={d.y} width={NW} height={d.h} rx="3" fill={CLASS_COLORS[d.c]} />
                        <text x={LX - 8} y={d.y + d.h / 2 - 6} textAnchor="end" dominantBaseline="middle" fontSize="12" fill="var(--text-primary)" fontWeight="600">{d.c}</text>
                        <text x={LX - 8} y={d.y + d.h / 2 + 7} textAnchor="end" dominantBaseline="middle" fontSize="10.5" fill="var(--text-muted)">{d.n} samples</text>
                    </g>
                ))}
                {R.map((d) => (
                    <g key={`r${d.c}`}>
                        <rect x={RX} y={d.y} width={NW} height={d.h} rx="3" fill={CLASS_COLORS[d.c]} />
                        <text x={RX + NW + 8} y={d.y + d.h / 2 - 6} dominantBaseline="middle" fontSize="12" fill="var(--text-primary)" fontWeight="600">{d.c}</text>
                        <text x={RX + NW + 8} y={d.y + d.h / 2 + 7} dominantBaseline="middle" fontSize="10.5" fill="var(--text-muted)">{d.n} samples</text>
                    </g>
                ))}
            </svg>
            <p className="text-[12px] text-[var(--text-muted)] mt-1">
                {mism ? <><b className="text-danger">{mism}</b> sample{mism === 1 ? "" : "s"} cross over (dashed red) — the model and the rule disagree.</> : "Every ribbon goes straight across — the model agrees with the rule on every sample."}
            </p>
        </div>
    );
}

/* ═════════════ 3. Decision map ═════════════ */
const MAP_OPTIONS = [
    ["pH-Turbidity_NTU", "pH × Turbidity"],
    ["pH-TDS_ppm", "pH × TDS"],
    ["TDS_ppm-Turbidity_NTU", "TDS × Turbidity"],
];
const LIMIT_LINES = { pH: [6.5, 8.5], TDS_ppm: [1000], Turbidity_NTU: [10] };
const SAMPLE_KEY = { pH: "pH", TDS_ppm: "TDS", Turbidity_NTU: "Turb" };

export function DecisionMap({ maps, medians, samples, classes }) {
    const [which, setWhich] = useState(MAP_OPTIONS[0][0]);
    const [hover, setHover] = useState(null);
    const map = maps[which];
    const W = 640, H = 430, ml = 58, mr = 16, mt = 14, mb = 44;
    const pw = W - ml - mr, ph = H - mt - mb;
    const tx = (a, v) => {
        const t = a.log ? (Math.log(v) - Math.log(a.min)) / (Math.log(a.max) - Math.log(a.min)) : (v - a.min) / (a.max - a.min);
        return Math.max(0, Math.min(1, t));
    };
    const X = (v) => ml + tx(map.x, v) * pw;
    const Y = (v) => mt + ph - tx(map.y, v) * ph;
    const ticks = (a) => (a.log ? [0.1, 1, 10, 100, 1000, 10000].filter((v) => v >= a.min && v <= a.max) : [3, 4, 5, 6, 7, 8, 9, 10]);
    const fmt = (v) => (v >= 1000 ? `${v / 1000}k` : String(v));
    const cw = pw / map.nx, ch = ph / map.ny;
    const fixed = ["pH", "TDS_ppm", "Turbidity_NTU"].filter((k) => k !== map.x.key && k !== map.y.key)[0];
    const fixedLabel = { pH: `pH ${medians.pH?.toFixed(2)}`, TDS_ppm: `TDS ${Math.round(medians.TDS_ppm)} ppm`, Turbidity_NTU: `turbidity ${medians.Turbidity_NTU?.toFixed(2)} NTU` }[fixed];
    const present = classes.filter((_, k) => map.cls.includes(k));
    const dots = samples.slice(0, 1500);
    return (
        <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="segmented" role="tablist" aria-label="Decision map axes">
                    {MAP_OPTIONS.map(([k, l]) => <button key={k} type="button" className={which === k ? "active" : ""} onClick={() => setWhich(k)}>{l}</button>)}
                </div>
                <span className="text-[12px] text-[var(--text-muted)]">Other sensor fixed at the dataset median: {fixedLabel}</span>
            </div>
            <div className="relative">
                <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto rounded-[10px]" role="img" aria-label="Model decision regions">
                    <rect x={ml} y={mt} width={pw} height={ph} fill="var(--bg-secondary)" />
                    {map.cls.map((k, idx) => {
                        const xi = idx % map.nx, yi = Math.floor(idx / map.nx);
                        return <rect key={idx} x={ml + xi * cw} y={mt + ph - (yi + 1) * ch} width={cw + 0.6} height={ch + 0.6} fill={CLASS_COLORS[classes[k]]} opacity={0.16 + map.conf[idx] * 0.5} />;
                    })}
                    {/* limit lines */}
                    {(LIMIT_LINES[map.x.key] || []).map((v) => <line key={`lx${v}`} x1={X(v)} x2={X(v)} y1={mt} y2={mt + ph} stroke="var(--text-primary)" strokeOpacity=".55" strokeDasharray="5 4" />)}
                    {(LIMIT_LINES[map.y.key] || []).map((v) => <line key={`ly${v}`} y1={Y(v)} y2={Y(v)} x1={ml} x2={ml + pw} stroke="var(--text-primary)" strokeOpacity=".55" strokeDasharray="5 4" />)}
                    {/* samples */}
                    {dots.map((s) => {
                        const vx = s.mean[SAMPLE_KEY[map.x.key]], vy = s.mean[SAMPLE_KEY[map.y.key]];
                        if (!(vx > 0) || !(vy > 0)) return null;
                        return (
                            <circle key={s.sampleId} cx={X(vx)} cy={Y(vy)} r={hover === s.sampleId ? 6.5 : 4.2} fill={CLASS_COLORS[s.model]}
                                stroke={s.agree ? "#fff" : "#ef4444"} strokeWidth={s.agree ? 1.3 : 2.2}
                                onMouseEnter={() => setHover(s.sampleId)} onMouseLeave={() => setHover(null)} style={{ cursor: "pointer" }} />
                        );
                    })}
                    {/* axes */}
                    <rect x={ml} y={mt} width={pw} height={ph} fill="none" stroke="var(--border-strong)" />
                    {ticks(map.x).map((v) => (
                        <g key={`tx${v}`}><line x1={X(v)} x2={X(v)} y1={mt + ph} y2={mt + ph + 5} stroke="var(--border-strong)" /><text x={X(v)} y={mt + ph + 18} textAnchor="middle" fontSize="11" fill="var(--text-muted)">{fmt(v)}</text></g>
                    ))}
                    {ticks(map.y).map((v) => (
                        <g key={`ty${v}`}><line x1={ml - 5} x2={ml} y1={Y(v)} y2={Y(v)} stroke="var(--border-strong)" /><text x={ml - 9} y={Y(v)} textAnchor="end" dominantBaseline="middle" fontSize="11" fill="var(--text-muted)">{fmt(v)}</text></g>
                    ))}
                    <text x={ml + pw / 2} y={H - 6} textAnchor="middle" fontSize="12" fontWeight="600" fill="var(--text-secondary)">{map.x.label}{map.x.log ? " · log scale" : ""}</text>
                    <text transform={`translate(14 ${mt + ph / 2}) rotate(-90)`} textAnchor="middle" fontSize="12" fontWeight="600" fill="var(--text-secondary)">{map.y.label}{map.y.log ? " · log" : ""}</text>
                </svg>
                {hover && (() => {
                    const s = samples.find((d) => d.sampleId === hover);
                    if (!s) return null;
                    return (
                        <div className="chart-tooltip absolute top-3 right-3 pointer-events-none">
                            <p className="font-semibold text-[var(--text-primary)]">{s.sampleId}</p>
                            <div className="row"><span>Model</span><b style={{ color: CLASS_COLORS[s.model] }}>{s.model} · {pct(s.confidence)}</b></div>
                            <div className="row"><span>Rule</span><b>{s.rule}</b></div>
                            <div className="row"><span>pH · TDS · NTU</span><b>{s.mean.pH.toFixed(2)} · {Math.round(s.mean.TDS)} · {s.mean.Turb.toFixed(2)}</b></div>
                        </div>
                    );
                })()}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-[var(--text-secondary)]">
                {present.map((c) => <span key={c} className="inline-flex items-center gap-1.5"><i className="w-3 h-3 rounded-[3px]" style={{ background: CLASS_COLORS[c], opacity: 0.75 }} />{c}</span>)}
                <span className="inline-flex items-center gap-1.5"><i className="w-3 h-3 rounded-full border-2 border-white" style={{ background: "var(--text-muted)" }} />your samples</span>
                <span className="inline-flex items-center gap-1.5"><i className="w-3 h-3 rounded-full border-2" style={{ borderColor: "#ef4444" }} />disagrees with rule</span>
                <span className="inline-flex items-center gap-1.5"><i className="w-5 border-t-2 border-dashed border-[var(--text-secondary)]" />limit</span>
                <span className="text-[var(--text-muted)]">Darker shade = more confident</span>
            </div>
        </div>
    );
}

/* ═════════════ 4. Confidence ridgeline (certainty scale) ═════════════ */
// Most readings are 99 %+ certain, so a plain 0–100 % axis squashes everything into one spike.
// This axis spreads out the "nines": position = −log10(1 − confidence).
const nines = (c) => -Math.log10(Math.max(1e-4, 1 - Math.min(c, 0.9999)));
export function ConfidenceRidgeline({ classes, predictions }) {
    const BINS = 30, LO = nines(0.4), HI = 4;
    const rows = classes.map((c, k) => {
        const confs = predictions.filter((p) => p[0] === k).map((p) => p[1]);
        if (!confs.length) return null;
        const h = new Array(BINS).fill(0);
        confs.forEach((v) => { h[Math.min(BINS - 1, Math.max(0, Math.floor(((nines(v) - LO) / (HI - LO)) * BINS)))]++; });
        const sorted = [...confs].sort((a, b) => a - b);
        // light smoothing so small classes read as a shape, not a comb
        const sm = h.map((_, i) => (h[i - 1] || 0) * 0.25 + h[i] * 0.5 + (h[i + 1] || 0) * 0.25);
        return { c, n: confs.length, h: sm, max: Math.max(...sm), median: sorted[Math.floor(sorted.length / 2)], low: confs.filter((v) => v < 0.6).length };
    }).filter(Boolean);
    const W = 520, rowH = 46, top = 22, ml = 118, mr = 58, pw = W - ml - mr;
    const H = top + rows.length * rowH + 40;
    const X = (v) => ml + ((nines(v) - LO) / (HI - LO)) * pw;
    const TICKS = [[0.5, "50%"], [0.9, "90%"], [0.99, "99%"], [0.999, "99.9%"], [0.9999, "99.99%"]];
    return (
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Confidence distribution per class">
            <rect x={X(0.4)} y={top - 14} width={X(0.6) - X(0.4)} height={H - top - 26} fill="var(--warning)" opacity=".08" />
            <text x={(X(0.4) + X(0.6)) / 2} y={top - 4} textAnchor="middle" fontSize="9.5" fill="var(--warning)" fontWeight="600">UNSURE</text>
            {TICKS.map(([v, l]) => (
                <g key={l}>
                    <line x1={X(v)} x2={X(v)} y1={top - 14} y2={H - 26} stroke="var(--chart-grid)" />
                    <text x={X(v)} y={H - 10} textAnchor="middle" fontSize="10.5" fill="var(--text-muted)">{l}</text>
                </g>
            ))}
            {rows.map((r, i) => {
                const base = top + (i + 1) * rowH;
                const amp = rowH * 1.25;
                const xs = (b) => ml + ((b + 0.5) / BINS) * pw;
                const pts = r.h.map((v, b) => [xs(b), base - (v / (r.max || 1)) * amp]);
                let d = `M${ml},${base}L${pts[0][0]},${pts[0][1]}`;
                for (let j = 1; j < pts.length; j++) { const [x0, y0] = pts[j - 1], [x1, y1] = pts[j]; const cx = (x0 + x1) / 2; d += `C${cx},${y0} ${cx},${y1} ${x1},${y1}`; }
                d += `L${ml + pw},${base}Z`;
                return (
                    <g key={r.c}>
                        <defs>
                            <linearGradient id={`rg-${i}`} x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor={CLASS_COLORS[r.c]} stopOpacity=".85" />
                                <stop offset="100%" stopColor={CLASS_COLORS[r.c]} stopOpacity=".25" />
                            </linearGradient>
                        </defs>
                        <path d={d} fill={`url(#rg-${i})`} stroke={CLASS_COLORS[r.c]} strokeWidth="1.5" />
                        <line x1={ml} x2={ml + pw} y1={base} y2={base} stroke={CLASS_COLORS[r.c]} strokeOpacity=".5" />
                        <line x1={X(r.median)} x2={X(r.median)} y1={base + 1} y2={base - 9} stroke="var(--text-primary)" strokeWidth="2" />
                        <text x={ml - 10} y={base - 7} textAnchor="end" fontSize="12" fontWeight="600" fill="var(--text-primary)">{r.c}</text>
                        <text x={ml - 10} y={base + 6} textAnchor="end" fontSize="10.5" fill="var(--text-muted)">{r.n.toLocaleString()} readings</text>
                        <text x={W - mr + 8} y={base - 5} fontSize="11.5" fontWeight="700" fill="var(--text-primary)">{r.median >= 0.999 ? ">99.9%" : pct(r.median, 1)}</text>
                        <text x={W - mr + 8} y={base + 8} fontSize="10" fill={r.low ? "var(--warning)" : "var(--text-muted)"}>{r.low ? `${r.low} unsure` : "median"}</text>
                    </g>
                );
            })}
        </svg>
    );
}

/* ═════════════ 5. Probability stream ═════════════ */
export function ProbabilityStream({ classes, samples }) {
    const [order, setOrder] = useState("grouped");
    const list = order === "grouped"
        ? [...samples].sort((a, b) => classes.indexOf(a.model) - classes.indexOf(b.model) || b.confidence - a.confidence)
        : samples;
    const data = list.map((s) => ({ id: s.sampleId, ...Object.fromEntries(classes.map((c, k) => [c, s.proba[k] * 100])) }));
    const present = classes.filter((c, k) => samples.some((s) => s.proba[k] > 0.02));
    return (
        <>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="segmented" role="tablist" aria-label="Sample order">
                <button type="button" className={order === "grouped" ? "active" : ""} onClick={() => setOrder("grouped")}>Grouped by class</button>
                <button type="button" className={order === "time" ? "active" : ""} onClick={() => setOrder("time")}>Recording order</button>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-[var(--text-secondary)]">
                {present.map((c) => <span key={c} className="inline-flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-[3px]" style={{ background: CLASS_COLORS[c] }} />{c}</span>)}
            </div>
        </div>
        <ResponsiveContainer width="100%" height={250}>
            <AreaChart data={data} stackOffset="expand" margin={{ top: 6, right: 8, left: -14, bottom: 0 }}>
                <defs>
                    {present.map((c) => (
                        <linearGradient key={c} id={`ps-${c.replace(/\W/g, "")}`} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={CLASS_COLORS[c]} stopOpacity={0.95} />
                            <stop offset="100%" stopColor={CLASS_COLORS[c]} stopOpacity={0.7} />
                        </linearGradient>
                    ))}
                </defs>
                <CartesianGrid vertical={false} strokeOpacity={0.4} />
                <XAxis dataKey="id" tickLine={false} minTickGap={40} tick={{ fontSize: 10.5 }} />
                <YAxis tickFormatter={(v) => `${Math.round(v * 100)}%`} tickLine={false} axisLine={false} ticks={[0, 0.5, 1]} />
                <Tooltip
                    content={({ active, payload, label }) => active && payload?.length ? (
                        <div className="chart-tooltip">
                            <p className="font-semibold text-[var(--text-primary)] mb-1">{label}</p>
                            {[...payload].sort((a, b) => b.value - a.value).filter((p) => p.value >= 1).map((p) => (
                                <div key={p.dataKey} className="row"><span><i className="swatch" style={{ background: CLASS_COLORS[p.dataKey] }} />{p.dataKey}</span><b>{p.value.toFixed(1)}%</b></div>
                            ))}
                        </div>
                    ) : null}
                />
                {present.map((c) => (
                    <Area key={c} type={order === "grouped" ? "monotone" : "step"} dataKey={c} stackId="1" stroke={CLASS_COLORS[c]} strokeWidth={0.6} fill={`url(#ps-${c.replace(/\W/g, "")})`} isAnimationActive={false} />
                ))}
            </AreaChart>
        </ResponsiveContainer>
        </>
    );
}

/* ═════════════ 6. SHAP beeswarm ═════════════ */
export function ShapBeeswarm({ explained, features, labels }) {
    const order = useMemo(() => features.map((f, j) => ({ f, j, imp: explained.reduce((a, r) => a + Math.abs(r.phi[j]), 0) }))
        .sort((a, b) => b.imp - a.imp), [explained, features]);
    const maxAbs = Math.max(1e-6, ...explained.flatMap((r) => r.phi.map(Math.abs)));
    const W = 640, rowH = 34, ml = 210, mr = 20, top = 8;
    const H = top + order.length * rowH + 66;
    const pw = W - ml - mr;
    const X = (v) => ml + pw / 2 + (v / maxAbs) * (pw / 2 - 6);
    const rows = order.map(({ f, j }) => {
        // colour by the reading's feature value, ranked within the explained set (like shap.summary_plot)
        const vals = explained.map((r) => r.x[j]);
        const sorted = [...vals].sort((a, b) => a - b);
        const rank = (v) => (sorted.length > 1 ? sorted.indexOf(v) / (sorted.length - 1) : 0.5);
        // simple swarm: bucket by pixel, stack alternately above/below the row centre
        const buckets = new Map();
        const pts = explained.map((r) => ({ x: X(r.phi[j]), t: rank(r.x[j]), phi: r.phi[j], v: r.x[j], id: `${r.sampleId}#${r.reading}` }))
            .sort((a, b) => a.x - b.x)
            .map((p) => {
                const key = Math.round(p.x / 4);
                const n = buckets.get(key) || 0;
                buckets.set(key, n + 1);
                const off = n === 0 ? 0 : (Math.ceil(n / 2) * 3.2) * (n % 2 ? -1 : 1);
                return { ...p, dy: Math.max(-14, Math.min(14, off)) };
            });
        return { f, pts };
    });
    return (
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="SHAP beeswarm summary">
            <defs>
                <linearGradient id="bwLegend" x1="0" x2="1"><stop offset="0%" stopColor={LOW} /><stop offset="100%" stopColor={HIGH} /></linearGradient>
            </defs>
            <line x1={X(0)} x2={X(0)} y1={top} y2={top + order.length * rowH} stroke="var(--text-muted)" strokeOpacity=".6" />
            {rows.map((r, i) => {
                const cy = top + i * rowH + rowH / 2;
                return (
                    <g key={r.f}>
                        {i % 2 === 0 && <rect x={ml} y={cy - rowH / 2} width={pw} height={rowH} fill="var(--bg-secondary)" opacity=".55" />}
                        <text x={ml - 10} y={cy} textAnchor="end" dominantBaseline="middle" fontSize="11.5" fill="var(--text-primary)">{labels[r.f] || r.f}</text>
                        {r.pts.map((p, k) => (
                            <circle key={k} cx={p.x} cy={cy + p.dy} r="2.9" fill={mixHex(LOW, HIGH, p.t)} fillOpacity=".85">
                                <title>{`${p.id}: value ${p.v}, SHAP ${p.phi >= 0 ? "+" : ""}${p.phi.toFixed(3)}`}</title>
                            </circle>
                        ))}
                    </g>
                );
            })}
            {[-1, -0.5, 0, 0.5, 1].map((t) => (
                <text key={t} x={X(t * maxAbs)} y={top + order.length * rowH + 16} textAnchor="middle" fontSize="10.5" fill="var(--text-muted)">{(t * maxAbs).toFixed(2)}</text>
            ))}
            <text x={X(0)} y={top + order.length * rowH + 32} textAnchor="middle" fontSize="11" fill="var(--text-secondary)">SHAP value for the predicted class  (← lowers · raises →)</text>
            <g transform={`translate(${ml + pw / 2 - 114} ${H - 10})`}>
                <text x="0" y="0" fontSize="10.5" fill="var(--text-muted)" dominantBaseline="middle">Feature value: low</text>
                <rect x="100" y="-4" width="120" height="8" rx="4" fill="url(#bwLegend)" />
                <text x="228" y="0" fontSize="10.5" fill="var(--text-muted)" dominantBaseline="middle">high</text>
            </g>
        </svg>
    );
}

/* ═════════════ 7. SHAP waterfall ═════════════ */
export function ShapWaterfall({ row, features, labels, classes }) {
    const items = features.map((f, j) => ({ f, phi: row.phi[j], x: row.x[j] })).sort((a, b) => Math.abs(b.phi) - Math.abs(a.phi));
    const TOP = 7;
    const shown = items.slice(0, TOP);
    const rest = items.slice(TOP).reduce((a, d) => a + d.phi, 0);
    if (items.length > TOP) shown.push({ f: `${items.length - TOP} other features`, phi: rest, x: null, other: true });
    let cur = row.base;
    const steps = shown.map((d) => { const s = { ...d, from: cur, to: cur + d.phi }; cur += d.phi; return s; });
    const final = cur;
    const lo = Math.min(0, ...steps.map((s) => Math.min(s.from, s.to)), row.base) , hi = Math.max(1, ...steps.map((s) => Math.max(s.from, s.to)));
    const W = 1000, rowH = 30, ml = 300, mr = 90, top = 30;
    const H = top + (steps.length + 1) * rowH + 40;
    const pw = W - ml - mr;
    const X = (v) => ml + ((v - lo) / (hi - lo)) * pw;
    const fmtX = (f, x) => (x == null ? "" : f === "n_viol" ? ` = ${x}` : ` = ${Number(x).toFixed(Math.abs(x) >= 100 ? 0 : 2)}`);
    const cls = classes[row.pred];
    return (
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="SHAP waterfall for one reading">
            {[0, 0.25, 0.5, 0.75, 1].map((v) => (
                <g key={v}><line x1={X(v)} x2={X(v)} y1={top - 8} y2={H - 30} stroke="var(--chart-grid)" /><text x={X(v)} y={H - 14} textAnchor="middle" fontSize="10.5" fill="var(--text-muted)">{pct(v)}</text></g>
            ))}
            {/* base */}
            <line x1={X(row.base)} x2={X(row.base)} y1={top - 14} y2={top + steps.length * rowH} stroke="var(--text-muted)" strokeDasharray="3 3" />
            <text x={X(row.base)} y={top - 18} textAnchor="middle" fontSize="10.5" fill="var(--text-muted)">average {pct(row.base, 1)}</text>
            {steps.map((s, i) => {
                const y = top + i * rowH;
                const pos = s.phi >= 0;
                const x1 = X(Math.min(s.from, s.to)), x2 = X(Math.max(s.from, s.to));
                const w = Math.max(2, x2 - x1);
                const tip = pos ? `M${x1},${y + 5}L${x1 + w - 6},${y + 5}L${x1 + w},${y + rowH / 2}L${x1 + w - 6},${y + rowH - 5}L${x1},${y + rowH - 5}Z`
                    : `M${x1 + 6},${y + 5}L${x1 + w},${y + 5}L${x1 + w},${y + rowH - 5}L${x1 + 6},${y + rowH - 5}L${x1},${y + rowH / 2}Z`;
                return (
                    <g key={s.f}>
                        <text x={ml - 10} y={y + rowH / 2} textAnchor="end" dominantBaseline="middle" fontSize="11.5" fill={s.other ? "var(--text-muted)" : "var(--text-primary)"}>
                            {s.other ? s.f : (labels[s.f] || s.f)}<tspan fill="var(--text-muted)">{s.other ? "" : fmtX(s.f, s.x)}</tspan>
                        </text>
                        <path d={w > 7 ? tip : `M${x1},${y + 5}h${w}v${rowH - 10}h${-w}Z`} fill={pos ? "#10b981" : "#ef4444"} fillOpacity=".85" />
                        <text x={pos ? x2 + 6 : x1 - 6} y={y + rowH / 2} textAnchor={pos ? "start" : "end"} dominantBaseline="middle" fontSize="11" fontWeight="700" fill={pos ? "var(--success)" : "var(--danger)"}>
                            {pos ? "+" : "−"}{Math.abs(s.phi * 100).toFixed(1)}
                        </text>
                        {i < steps.length - 1 && <line x1={X(s.to)} x2={X(s.to)} y1={y + rowH - 5} y2={y + rowH + 5} stroke="var(--text-muted)" />}
                    </g>
                );
            })}
            {/* final */}
            {(() => {
                const y = top + steps.length * rowH;
                return (
                    <g>
                        <text x={ml - 10} y={y + rowH / 2} textAnchor="end" dominantBaseline="middle" fontSize="12" fontWeight="700" fill="var(--text-primary)">Model output · {cls}</text>
                        <rect x={X(0)} y={y + 6} width={X(final) - X(0)} height={rowH - 12} rx="4" fill={CLASS_COLORS[cls]} opacity=".9" />
                        <text x={X(final) + 6} y={y + rowH / 2} dominantBaseline="middle" fontSize="12" fontWeight="700" fill="var(--text-primary)">{pct(final, 1)}</text>
                    </g>
                );
            })()}
        </svg>
    );
}

/* ═════════════ 8. Sensor readings by class (histograms) ═════════════ */
function HistPanel({ spec, classes, active, onHover }) {
    const W = 300, H = 230, ml = 44, mr = 10, mt = 10, mb = 40;
    const pw = W - ml - mr, ph = H - mt - mb;
    const T = (v) => (spec.log ? Math.log10(v) : v);
    const tlo = T(spec.min), thi = T(spec.max);
    const X = (v) => ml + ((T(v) - tlo) / (thi - tlo)) * pw;
    const ymax = Math.max(1, ...spec.counts.flat());
    const nice = (m) => { const p = 10 ** Math.floor(Math.log10(m)); const n = m / p; return (n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; };
    const top = nice(ymax);
    const Y = (v) => mt + ph - (v / top) * ph;
    const bx = (b) => ml + (b / spec.bins) * pw;
    const xticks = spec.log
        ? [0.1, 1, 10, 100, 1000, 10000].filter((v) => v >= spec.min && v <= spec.max)
        : (() => { const step = spec.max - spec.min > 4 ? 1 : 0.5; const out = []; for (let v = Math.ceil(spec.min / step) * step; v <= spec.max; v += step) out.push(+v.toFixed(2)); return out; })();
    const fmt = (v) => (v >= 1000 ? `${v / 1000}k` : String(v));
    const yt = [0, top / 4, top / 2, (3 * top) / 4, top];
    return (
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={`${spec.label} by class`}>
            {yt.map((v) => (
                <g key={v}>
                    <line x1={ml} x2={ml + pw} y1={Y(v)} y2={Y(v)} stroke="var(--chart-grid)" />
                    <text x={ml - 6} y={Y(v)} textAnchor="end" dominantBaseline="middle" fontSize="9.5" fill="var(--text-muted)">{Math.round(v)}</text>
                </g>
            ))}
            {spec.counts.map((cnt, k) => {
                if (!cnt.some((v) => v > 0)) return null;
                const c = classes[k];
                let d = `M${bx(0)},${Y(0)}`;
                cnt.forEach((v, b) => { d += `L${bx(b)},${Y(v)}L${bx(b + 1)},${Y(v)}`; });
                d += `L${bx(spec.bins)},${Y(0)}`;
                const dim = active && active !== c;
                return (
                    <g key={c} opacity={dim ? 0.15 : 1} style={{ transition: "opacity .2s" }} onMouseEnter={() => onHover(c)} onMouseLeave={() => onHover(null)}>
                        <path d={`${d}Z`} fill={CLASS_COLORS[c]} fillOpacity={active === c ? 0.28 : 0.07} stroke="none" />
                        <path d={d} fill="none" stroke={CLASS_COLORS[c]} strokeWidth={active === c ? 2.2 : 1.4} strokeLinejoin="round" />
                    </g>
                );
            })}
            {spec.limits.map((v) => (
                <line key={v} x1={X(v)} x2={X(v)} y1={mt} y2={mt + ph} stroke="var(--text-primary)" strokeWidth="1.4" strokeDasharray="5 4" />
            ))}
            <line x1={ml} x2={ml + pw} y1={mt + ph} y2={mt + ph} stroke="var(--border-strong)" />
            {xticks.map((v) => (
                <text key={v} x={X(v)} y={mt + ph + 14} textAnchor="middle" fontSize="9.5" fill="var(--text-muted)">{fmt(v)}</text>
            ))}
            <text x={ml + pw / 2} y={H - 6} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--text-secondary)">{spec.label}</text>
            <text transform={`translate(11 ${mt + ph / 2}) rotate(-90)`} textAnchor="middle" fontSize="10" fill="var(--text-muted)">Readings</text>
        </svg>
    );
}

export function SensorHistograms({ hist, classes }) {
    const [active, setActive] = useState(null);
    const present = classes.filter((_, k) => hist.some((h) => !h.empty && h.counts[k].some((v) => v > 0)));
    return (
        <div>
            <div className="flex flex-wrap items-center gap-1.5 mb-3">
                {present.map((c) => (
                    <button key={c} type="button" onMouseEnter={() => setActive(c)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(c)} onBlur={() => setActive(null)}
                        className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[12px] font-medium border transition-colors"
                        style={{ borderColor: active === c ? CLASS_COLORS[c] : "var(--border-card)", background: active === c ? `${CLASS_COLORS[c]}1f` : "transparent", color: "var(--text-secondary)" }}>
                        <i className="w-3 h-[3px] rounded-full" style={{ background: CLASS_COLORS[c] }} />{c}
                    </button>
                ))}
                <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-muted)] ml-1"><i className="w-5 border-t-2 border-dashed border-[var(--text-secondary)]" />regulatory limit</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {hist.map((h) => (
                    <div key={h.key} className="rounded-[10px] border border-[var(--border-subtle)] p-2">
                        {h.empty
                            ? <p className="text-[12.5px] text-[var(--text-muted)] p-6 text-center">No {h.label.split(" (")[0].toLowerCase()} values in this dataset</p>
                            : <HistPanel spec={h} classes={classes} active={active} onHover={setActive} />}
                    </div>
                ))}
            </div>
        </div>
    );
}
