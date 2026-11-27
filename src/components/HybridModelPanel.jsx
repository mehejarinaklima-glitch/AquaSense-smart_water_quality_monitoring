import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Cell, LabelList } from "recharts";
import { Brain, Play, RotateCcw, Download, Info, AlertTriangle, CheckCircle2, XCircle, ChevronDown, Cpu, Layers, Gauge, ShieldCheck, Search } from "lucide-react";
import { runHybridModel, CLASS_COLORS, MODEL_CARD_URL } from "../ml/runHybrid";
import { saveMlResult } from "../api";
import { ClassRing, RuleModelSankey, DecisionMap, ConfidenceRidgeline, ProbabilityStream, ShapBeeswarm, ShapWaterfall, SensorHistograms } from "./HybridCharts";
import { ChartTooltip } from "./DashboardPage";

// Results from this browser session, so leaving Analysis and coming back doesn't re-run the model.
const sessionResults = new Map();

const pct = (v, d = 1) => `${(v * 100).toFixed(d)}%`;
const FEATURE_LABEL = {
    pH: "pH", TDS_ppm: "TDS", turbidity_NTU: "Turbidity", temp_C: "Temperature",
    pH_lo: "pH above 6.5 by", pH_hi: "pH below 8.5 by", pH_margin: "pH distance to nearest limit",
    logTDS_margin: "TDS distance to limit (log)", logTurb_margin: "Turbidity distance to limit (log)", n_viol: "Number of limits broken",
};

function ClassChip({ name }) {
    return (
        <span className="badge" style={{ background: `${CLASS_COLORS[name]}1a`, color: CLASS_COLORS[name], borderColor: `${CLASS_COLORS[name]}55` }}>
            <span className="dot" />{name}
        </span>
    );
}

export default function HybridModelPanel({ rows, fileId, fileName, saved: savedProp, autoRun = false }) {
    const saved = savedProp || (fileId ? sessionResults.get(fileId) : null) || null;
    const [result, setResult] = useState(saved);
    const [status, setStatus] = useState(saved ? "done" : "idle"); // idle | running | done | error
    const [progress, setProgress] = useState({ stage: "", pct: 0 });
    const [error, setError] = useState(null);
    const runRef = useRef(null);
    const started = useRef(false);

    const run = async () => {
        setStatus("running");
        setError(null);
        setProgress({ stage: "Starting", pct: 0 });
        const job = runHybridModel(rows, setProgress);
        runRef.current = job;
        try {
            const res = await job.promise;
            setResult(res);
            setStatus("done");
            if (fileId) sessionResults.set(fileId, res);
            saveMlResult(fileId, res).catch(() => { /* still shown, just not saved */ });
        } catch (err) {
            if (err.cancelled) { setStatus(result ? "done" : "idle"); return; }
            setError(err.message);
            setStatus("error");
        }
    };

    // Opened straight from Upload with "test with the hybrid model" ticked.
    useEffect(() => {
        if (autoRun && !saved && !started.current) { started.current = true; run(); }
        // Leaving the tab stops the run; a remount (e.g. React's development double-mount) starts it again.
        return () => { runRef.current?.cancel?.(); started.current = false; };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    if (status === "idle" || status === "error") return <Intro onRun={run} error={error} count={rows.length} />;
    if (status === "running") return <Running progress={progress} onCancel={() => runRef.current?.cancel()} />;
    return <Results result={result} fileName={fileName} onRerun={run} />;
}

/* ───────────────────────── Intro / running ───────────────────────── */

function Intro({ onRun, error, count }) {
    return (
        <div className="space-y-6 animate-fade-in">
            <div className="card p-5 sm:p-6 tint-primary">
                <div className="flex flex-col lg:flex-row lg:items-center gap-5">
                    <span className="icon-tile" style={{ width: 52, height: 52, borderRadius: 14 }}><Brain size={26} /></span>
                    <div className="flex-1">
                        <p className="eyebrow">Optional · machine learning</p>
                        <h3 className="text-[20px] font-semibold tracking-tight text-[var(--text-primary)] mt-1">Test this dataset with the AquaSense hybrid model</h3>
                        <p className="text-[13.5px] text-[var(--text-secondary)] mt-1.5 max-w-3xl leading-relaxed">
                            A stacked ensemble — Random Forest + XGBoost + ExtraTrees combined by logistic regression — trained on 10,560 sensor
                            readings. It sorts every reading into one of six problem types and explains which sensor drove each decision (SHAP).
                            It runs entirely in your browser; your data is not uploaded anywhere.
                        </p>
                    </div>
                    <button type="button" className="btn-primary btn-lg" onClick={onRun} disabled={!count}>
                        <Play size={16} fill="currentColor" /> Run hybrid model
                    </button>
                </div>
                {error && (
                    <div className="callout danger mt-4" role="alert">
                        <AlertTriangle size={16} className="text-[var(--danger)] flex-shrink-0 mt-0.5" />
                        <p className="text-[13px] text-[var(--text-primary)]">{error}</p>
                    </div>
                )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                    [Layers, "Six problem types", "Acidic, Alkaline, High TDS, Turbid, Multiple Issues or Normal — per reading and per sample."],
                    [Gauge, "Confidence", "The model's probability for every class, so uncertain readings stand out."],
                    [Search, "Why (SHAP)", "Which sensor and which limit pushed each prediction, overall and per problem type."],
                    [ShieldCheck, "Model card", "Hold-out and cross-validated accuracy, baselines and confusion matrix from training."],
                ].map(([Icon, t, d]) => (
                    <div key={t} className="card p-4">
                        <span className="icon-tile"><Icon size={17} /></span>
                        <p className="mt-3 text-[14px] font-semibold text-[var(--text-primary)]">{t}</p>
                        <p className="text-[12.5px] text-[var(--text-secondary)] mt-1 leading-relaxed">{d}</p>
                    </div>
                ))}
            </div>
            <ModelCard />
        </div>
    );
}

function Running({ progress, onCancel }) {
    return (
        <div className="card p-6 animate-fade-in">
            <div className="flex items-center gap-3">
                <span className="w-5 h-5 rounded-full border-2 border-[var(--border-card)] border-t-[var(--primary)] animate-spin" />
                <div className="flex-1">
                    <p className="text-[14.5px] font-semibold text-[var(--text-primary)]">Running the hybrid model…</p>
                    <p className="text-[12.5px] text-[var(--text-muted)]">{progress.stage}</p>
                </div>
                <button type="button" className="btn-ghost btn-sm" onClick={onCancel}>Cancel</button>
            </div>
            <div className="progress-bar-track mt-4" style={{ height: 8 }}>
                <div className="progress-bar-fill" style={{ width: `${Math.max(3, progress.pct)}%` }} />
            </div>
        </div>
    );
}

/* ───────────────────────── Results ───────────────────────── */

function Results({ result: r, fileName, onRerun }) {
    const C = r.model.classes;
    const present = C.filter((c) => r.sampleCounts[c] > 0 || r.ruleCounts[c] > 0);
    const topClass = [...C].sort((a, b) => r.sampleCounts[b] - r.sampleCounts[a])[0];
    const normalShare = (r.sampleCounts.Normal || 0) / Math.max(1, r.nSamples);

    const classData = C.map((c) => ({ name: c, Samples: r.sampleCounts[c], Readings: r.readingCounts[c], fill: CLASS_COLORS[c] })).filter((d) => d.Readings || d.Samples);

    const exportCsv = () => {
        const head = ["sample_id", "rule_label", "model_label", "confidence", ...C.map((c) => `p_${c.replace(/\s+/g, "_")}`), "agrees_with_rule", "mean_pH", "mean_TDS_ppm", "mean_turbidity_NTU"];
        const lines = r.samples.map((s) => [s.sampleId, s.rule, s.model, s.confidence.toFixed(4), ...s.proba, s.agree ? "yes" : "no", s.mean.pH.toFixed(2), s.mean.TDS.toFixed(1), s.mean.Turb.toFixed(2)].join(","));
        const blob = new Blob(["﻿" + head.join(",") + "\r\n" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `AquaSense_HybridModel_${(fileName || "dataset").replace(/\.[a-z0-9]+$/i, "").replace(/[^a-zA-Z0-9-_]+/g, "_")}.csv`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    return (
        <div className="space-y-6 animate-fade-in">
            {/* Header */}
            <div className="card p-4 sm:p-5 flex flex-col md:flex-row md:items-center gap-4">
                <span className="icon-tile" style={{ width: 44, height: 44, borderRadius: 12 }}><Cpu size={21} /></span>
                <div className="flex-1 min-w-0">
                    <h3 className="card-title">Hybrid model results</h3>
                    <p className="card-subtitle">
                        {r.model.name} · {r.nReadings.toLocaleString()} readings · {r.nSamples.toLocaleString()} samples · ran {new Date(r.runAt).toLocaleString()} in {r.seconds}s
                    </p>
                </div>
                <div className="flex gap-2">
                    <button type="button" className="btn-secondary btn-sm" onClick={onRerun}><RotateCcw size={14} /> Run again</button>
                    <button type="button" className="btn-primary btn-sm" onClick={exportCsv}><Download size={14} /> Predictions CSV</button>
                </div>
            </div>

            <Notices r={r} />

            {/* KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <Kpi label="Most common problem type" value={<span style={{ color: CLASS_COLORS[topClass] }}>{topClass}</span>} sub={`${r.sampleCounts[topClass]} of ${r.nSamples} samples`} />
                <Kpi label="Samples classed Normal" value={pct(normalShare, 0)} sub={`${r.sampleCounts.Normal || 0} samples`} tone={normalShare >= 0.9 ? "success" : normalShare >= 0.6 ? "warning" : "danger"} />
                <Kpi label="Mean confidence" value={pct(r.meanConfidence)} sub={`${r.lowConfidence.toLocaleString()} reading${r.lowConfidence === 1 ? "" : "s"} below 60%`} />
                <Kpi label="Agrees with rule label" value={pct(r.sampleAgreement)} sub={`samples · ${pct(r.readingAgreement)} of readings`} tone={r.sampleAgreement >= 0.95 ? "success" : "warning"} />
            </div>

            {r.version >= 2 && r.maps ? (
                <>
                    {/* Composition + agreement */}
                    <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
                        <ChartCard className="xl:col-span-2" title="Predicted problem type" subtitle="Share of samples in each class — hover to focus">
                            <ClassRing classes={C} counts={r.sampleCounts} total={r.nSamples} />
                        </ChartCard>
                        <ChartCard className="xl:col-span-3" title="Rule label → model" subtitle={`How each sample's rule label (pH 6.5–8.5, TDS ≤ ${r.model.limits.tds_max}, turbidity ≤ ${r.model.limits.turb_max} NTU) flows into the model's answer`}>
                            <RuleModelSankey classes={C} confusion={r.confusion} />
                        </ChartCard>
                    </div>

                    {/* Decision regions + confidence */}
                    <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
                        <ChartCard className="xl:col-span-3" title="Decision map" subtitle="What the model would answer for any pair of sensor values, with your samples on top">
                            <DecisionMap maps={r.maps} medians={r.medians} samples={r.samples} classes={C} />
                        </ChartCard>
                        <ChartCard className="xl:col-span-2" title="How sure is the model?" subtitle="Confidence of every reading, per predicted class (tick = median)">
                            <ConfidenceRidgeline classes={C} predictions={r.predictions} />
                            <ConfidenceStats predictions={r.predictions} />
                        </ChartCard>
                    </div>

                    <ChartCard title="Sensor readings by class" subtitle="How each sensor's readings are distributed for every predicted problem type (dashed = regulatory limit). Hover a class to isolate it.">
                        {r.hist
                            ? <SensorHistograms hist={r.hist} classes={C} />
                            : <p className="text-[12.5px] text-[var(--text-muted)] p-6 text-center border border-dashed border-[var(--border-card)] rounded-[10px]">Press <b>Run again</b> to add these histograms.</p>}
                    </ChartCard>

                    <ChartCard title="Probability stream" subtitle="The model's probability for each class, one vertical slice per sample — solid blocks mean a clear decision, blended edges mean doubt">
                        <ProbabilityStream classes={C} samples={r.samples} />
                    </ChartCard>

                    {/* SHAP */}
                    <ChartCard title="Why the model decided (SHAP)"
                        subtitle={`Permutation SHAP on ${r.shap.rows} readings balanced across the predicted classes (${r.shap.background}-row background)`}>
                        <div className="max-w-[980px] mx-auto">
                            <ShapBeeswarm explained={r.shap.explained} features={r.shap.features} labels={FEATURE_LABEL} />
                        </div>
                        <div className="callout mt-3">
                            <Info size={15} className="text-[var(--primary)] flex-shrink-0 mt-0.5" />
                            <p className="text-[12.5px] text-[var(--text-secondary)]">
                                Each dot is one reading. Right of the centre line pushed the model <b>towards</b> its answer, left pushed it away.
                                Pink = high value for that feature, blue = low. Features are ordered by overall influence.
                            </p>
                        </div>
                    </ChartCard>

                    <WaterfallCard r={r} />
                </>
            ) : (
                <>
                    <div className="callout warning">
                        <Info size={16} className="text-[var(--warning)] flex-shrink-0 mt-0.5" />
                        <p className="text-[13px] text-[var(--text-secondary)]">These results were saved by an earlier version. Press <b>Run again</b> to see the decision map, Sankey flow, SHAP beeswarm and waterfall.</p>
                    </div>
            {/* Class distribution + confusion vs rules */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <div className="card p-5 sm:p-6">
                            <h3 className="card-title">Predicted problem type</h3>
                            <p className="card-subtitle mb-4">Samples per class (a sample's class = highest average probability of its readings)</p>
                            <ResponsiveContainer width="100%" height={260}>
                                <BarChart data={classData} margin={{ top: 18, right: 8, left: -18, bottom: 0 }}>
                                    <CartesianGrid vertical={false} />
                                    <XAxis dataKey="name" tickLine={false} interval={0} tick={{ fontSize: 11 }} />
                                    <YAxis tickLine={false} axisLine={false} allowDecimals={false} />
                                    <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--bg-glass)" }} />
                                    <Bar dataKey="Samples" radius={[6, 6, 0, 0]} maxBarSize={56}>
                                        {classData.map((d) => <Cell key={d.name} fill={d.fill} />)}
                                        <LabelList dataKey="Samples" position="top" fontSize={11} fill="var(--text-secondary)" />
                                    </Bar>
                                </BarChart>
                            </ResponsiveContainer>
                        </div>

                        <div className="card p-5 sm:p-6">
                            <h3 className="card-title">Model vs rule label</h3>
                            <p className="card-subtitle mb-4">
                                Rows: the notebook's rule on each sample's mean (pH 6.5–8.5, TDS ≤ {r.model.limits.tds_max}, turbidity ≤ {r.model.limits.turb_max} NTU). Columns: the model.
                            </p>
                            <Matrix labels={present} values={present.map((a) => present.map((b) => r.confusion[C.indexOf(a)][C.indexOf(b)]))} rowTitle="Rule" colTitle="Model" />
                        </div>
                    </div>

                    {/* Examples */}
                    <div className="card p-5 sm:p-6">
                        <h3 className="card-title">Example explanations</h3>
                        <p className="card-subtitle mb-4">One reading per predicted class: the four factors that pushed the model most towards (+) or away from (−) its answer.</p>
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                            {C.map((c) => r.shap.examples.find((e) => e.pred === c)).filter(Boolean).map((e) => <Example key={`${e.sampleId}-${e.reading}`} e={e} />)}
                        </div>
                    </div>

                </>
            )}

            <SampleTable r={r} />
            <ModelCard />
        </div>
    );
}

function ConfidenceStats({ predictions }) {
    const n = predictions.length || 1;
    const sorted = predictions.map((p) => p[1]).sort((a, b) => a - b);
    const stats = [
        ["Median confidence", sorted[Math.floor(sorted.length / 2)] >= 0.999 ? ">99.9%" : pct(sorted[Math.floor(sorted.length / 2)], 1)],
        ["At least 99% sure", pct(predictions.filter((p) => p[1] >= 0.99).length / n, 1)],
        ["Unsure (below 60%)", predictions.filter((p) => p[1] < 0.6).length.toLocaleString()],
    ];
    return (
        <div className="grid grid-cols-3 gap-2 mt-4">
            {stats.map(([l, v]) => (
                <div key={l} className="p-3 rounded-[10px] bg-[var(--bg-secondary)] border border-[var(--border-subtle)]">
                    <p className="text-[11.5px] text-[var(--text-muted)] leading-tight">{l}</p>
                    <p className="text-[17px] font-semibold tabular text-[var(--text-primary)] mt-1">{v}</p>
                </div>
            ))}
        </div>
    );
}

function ChartCard({ title, subtitle, className = "", children }) {
    return (
        <div className={`card p-5 sm:p-6 ${className}`}>
            <h3 className="card-title">{title}</h3>
            {subtitle && <p className="card-subtitle mb-4">{subtitle}</p>}
            {children}
        </div>
    );
}

function WaterfallCard({ r }) {
    const C = r.model.classes;
    const rows = r.shap.explained || [];
    const present = C.filter((_, k) => rows.some((x) => x.pred === k));
    const [cls, setCls] = useState(present.find((c) => c !== "Normal") || present[0]);
    const list = rows.filter((x) => C[x.pred] === cls);
    const [idx, setIdx] = useState(0);
    const row = list[Math.min(idx, list.length - 1)];
    if (!row) return null;
    return (
        <ChartCard title="Explain one reading (SHAP waterfall)" subtitle="Starts from the model's average output for that class, then adds each feature's push until it reaches the final probability">
            <div className="flex flex-wrap items-center gap-2 mb-4">
                <div className="flex flex-wrap gap-1.5">
                    {present.map((c) => (
                        <button key={c} type="button" onClick={() => { setCls(c); setIdx(0); }}
                            className="badge" style={cls === c
                                ? { background: CLASS_COLORS[c], color: "#fff", borderColor: CLASS_COLORS[c], height: 28, padding: "0 12px" }
                                : { background: `${CLASS_COLORS[c]}14`, color: CLASS_COLORS[c], borderColor: `${CLASS_COLORS[c]}55`, height: 28, padding: "0 12px" }}>
                            {c}
                        </button>
                    ))}
                </div>
                <select className="input-field ml-auto" style={{ width: 260, height: 32 }} value={Math.min(idx, list.length - 1)} onChange={(e) => setIdx(Number(e.target.value))} aria-label="Reading to explain">
                    {list.map((x, i) => <option key={i} value={i}>{x.sampleId} · reading {x.reading} · {pct(x.conf, 0)} sure</option>)}
                </select>
            </div>
            <p className="text-[12.5px] text-[var(--text-secondary)] mb-2 tabular">
                <b className="text-[var(--text-primary)]">{row.sampleId}</b> · pH {Number(row.m.pH).toFixed(2)} · TDS {Math.round(row.m.TDS_ppm)} ppm · turbidity {Number(row.m.Turbidity_NTU).toFixed(2)} NTU
                {row.m.Temperature_C != null ? ` · ${Number(row.m.Temperature_C).toFixed(1)} °C` : ""}
            </p>
            <ShapWaterfall row={row} features={r.shap.features} labels={FEATURE_LABEL} classes={C} />
        </ChartCard>
    );
}

function Notices({ r }) {
    const n = r.issues || {};
    const items = [];
    if (n["turb-zero"]) items.push(`${n["turb-zero"].toLocaleString()} reading(s) have turbidity 0 NTU. The model needs a value above 0, so 0.01 NTU was used — if the turbidity sensor is stuck at 0, these predictions will read as "clear".`);
    if (n["tds-zero"]) items.push(`${n["tds-zero"].toLocaleString()} reading(s) have TDS 0 ppm; 0.01 ppm was used.`);
    if (n["temp-missing"]) items.push(`${n["temp-missing"].toLocaleString()} reading(s) have no temperature; the training median was used (temperature has little influence on this model).`);
    return (
        <div className="space-y-3">
            {items.length > 0 && (
                <div className="callout warning">
                    <AlertTriangle size={16} className="text-[var(--warning)] flex-shrink-0 mt-0.5" />
                    <div className="text-[13px] text-[var(--text-secondary)] space-y-1">{items.map((t) => <p key={t}>{t}</p>)}</div>
                </div>
            )}
            <div className="callout">
                <Info size={16} className="text-[var(--primary)] flex-shrink-0 mt-0.5" />
                <p className="text-[13px] text-[var(--text-secondary)]">
                    The model uses the limits it was trained with — turbidity above <b>{r.model.limits.turb_max} NTU</b> counts as a problem —
                    while the Overview screening uses the stricter WHO / KEBS {"5 NTU"}. So a reading between 5 and 10 NTU can be “Review” in Overview but “Normal” here.
                    It is a screening aid trained on labels derived from those limits, not a laboratory test.
                </p>
            </div>
        </div>
    );
}

function Kpi({ label, value, sub, tone }) {
    return (
        <div className={`card kpi ${tone || ""} p-4 sm:p-5`}>
            <p className="text-[13px] font-medium text-[var(--text-secondary)]">{label}</p>
            <p className="stat-number text-[24px] mt-1 text-[var(--text-primary)]">{value}</p>
            <p className="text-[12.5px] mt-1.5 text-[var(--text-muted)]">{sub}</p>
        </div>
    );
}

function Matrix({ labels, values, rowTitle, colTitle }) {
    const max = Math.max(1, ...values.flat());
    return (
        <div className="overflow-x-auto">
            <table className="text-[12.5px] tabular border-separate" style={{ borderSpacing: 3 }}>
                <thead>
                    <tr>
                        <th className="text-left text-[11px] font-semibold text-[var(--text-muted)] pr-2">{rowTitle} ↓ · {colTitle} →</th>
                        {labels.map((l) => <th key={l} className="px-1 text-[11px] font-semibold" style={{ color: CLASS_COLORS[l] }}>{l}</th>)}
                    </tr>
                </thead>
                <tbody>
                    {labels.map((row, i) => (
                        <tr key={row}>
                            <th className="text-left pr-2 font-semibold whitespace-nowrap" style={{ color: CLASS_COLORS[row] }}>{row}</th>
                            {values[i].map((v, j) => {
                                const diag = i === j;
                                const a = v / max;
                                return (
                                    <td key={j} className="text-center rounded-md min-w-[52px] h-9 font-semibold"
                                        style={{ background: v ? (diag ? `rgba(16,185,129,${0.12 + a * 0.55})` : `rgba(239,68,68,${0.12 + a * 0.5})`) : "var(--bg-secondary)", color: v ? "var(--text-primary)" : "var(--text-muted)" }}>
                                        {v}
                                    </td>
                                );
                            })}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}



function Example({ e }) {
    const max = Math.max(...e.contrib.map((c) => Math.abs(c.shap)), 1e-9);
    return (
        <div className="p-4 rounded-[12px] border border-[var(--border-card)] bg-[var(--bg-secondary)]">
            <div className="flex items-center justify-between gap-2">
                <ClassChip name={e.pred} />
                <span className="text-[12px] text-[var(--text-muted)] tabular">{pct(e.conf, 0)} sure</span>
            </div>
            <p className="text-[12.5px] text-[var(--text-secondary)] mt-2 tabular">
                <b className="text-[var(--text-primary)]">{e.sampleId}</b> · pH {Number(e.m.pH).toFixed(2)} · TDS {Math.round(e.m.TDS_ppm)} · {Number(e.m.Turbidity_NTU).toFixed(2)} NTU
            </p>
            <ul className="mt-3 space-y-2">
                {e.contrib.map((c) => (
                    <li key={c.feature}>
                        <div className="flex justify-between text-[12px]">
                            <span className="text-[var(--text-secondary)] truncate">{FEATURE_LABEL[c.feature] || c.feature}</span>
                            <span className={`tabular font-semibold ${c.shap >= 0 ? "text-success" : "text-danger"}`}>{c.shap >= 0 ? "+" : "−"}{Math.abs(c.shap).toFixed(3)}</span>
                        </div>
                        <div className="h-[6px] rounded-full bg-[var(--bg-tertiary)] mt-1 overflow-hidden">
                            <div className="h-full rounded-full" style={{ width: `${(Math.abs(c.shap) / max) * 100}%`, background: c.shap >= 0 ? "var(--success)" : "var(--danger)" }} />
                        </div>
                    </li>
                ))}
            </ul>
        </div>
    );
}

function SampleTable({ r }) {
    const [q, setQ] = useState("");
    const [onlyDiff, setOnlyDiff] = useState(false);
    const list = useMemo(() => r.samples
        .filter((s) => (!onlyDiff || !s.agree) && (!q || String(s.sampleId).toLowerCase().includes(q.toLowerCase()) || s.model.toLowerCase().includes(q.toLowerCase())))
        .slice(0, 600), [r, q, onlyDiff]);
    const diffs = r.samples.filter((s) => !s.agree).length;
    return (
        <div className="card">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 border-b border-[var(--border-card)]">
                <div>
                    <h3 className="card-title">Per-sample predictions</h3>
                    <p className="card-subtitle">{r.samples.length.toLocaleString()} samples · {diffs} differ from the rule label</p>
                </div>
                <div className="flex items-center gap-3">
                    <label className="flex items-center gap-2 text-[12.5px] text-[var(--text-secondary)] cursor-pointer select-none">
                        <input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} className="accent-[var(--primary)] w-4 h-4" />
                        Only differences
                    </label>
                    <input type="search" className="input-field sm:w-56" placeholder="Search sample or class" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search samples" />
                </div>
            </div>
            <div className="overflow-auto max-h-[520px]">
                <table className="data-table">
                    <thead>
                        <tr><th>Sample</th><th className="num">Readings</th><th>Rule label</th><th>Model</th><th style={{ width: 170 }}>Confidence</th><th>Match</th><th className="num">pH</th><th className="num">TDS</th><th className="num">NTU</th></tr>
                    </thead>
                    <tbody>
                        {list.map((s) => (
                            <tr key={s.sampleId}>
                                <td>{s.sampleId}</td>
                                <td className="num">{s.readings}</td>
                                <td><ClassChip name={s.rule} /></td>
                                <td><ClassChip name={s.model} /></td>
                                <td>
                                    <div className="flex items-center gap-2">
                                        <div className="progress-bar-track flex-1" style={{ height: 6 }}><div className="progress-bar-fill" style={{ width: `${s.confidence * 100}%`, background: s.confidence < 0.6 ? "var(--warning)" : undefined }} /></div>
                                        <span className="tabular w-11 text-right">{pct(s.confidence, 0)}</span>
                                    </div>
                                </td>
                                <td>{s.agree ? <CheckCircle2 size={16} className="text-success" /> : <XCircle size={16} className="text-danger" />}</td>
                                <td className="num">{s.mean.pH.toFixed(2)}</td>
                                <td className="num">{Math.round(s.mean.TDS)}</td>
                                <td className="num">{s.mean.Turb.toFixed(2)}</td>
                            </tr>
                        ))}
                        {!list.length && <tr><td colSpan={9} className="text-center py-8">No samples match.</td></tr>}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

/* ───────────────────────── Model card (training results) ───────────────────────── */

export function ModelCard() {
    const [card, setCard] = useState(null);
    const [open, setOpen] = useState(false);
    useEffect(() => {
        if (!open || card) return;
        fetch(MODEL_CARD_URL).then((res) => res.json()).then(setCard).catch(() => setCard({ error: true }));
    }, [open, card]);
    return (
        <div className="card">
            <button type="button" className="w-full flex items-center justify-between gap-3 p-4 sm:p-5 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
                <span className="flex items-center gap-3">
                    <span className="icon-tile"><ShieldCheck size={17} /></span>
                    <span>
                        <span className="card-title block">Model card — how well it was trained</span>
                        <span className="card-subtitle block">Training data, hold-out and 5-fold cross-validated accuracy, baselines, confusion matrix</span>
                    </span>
                </span>
                <ChevronDown size={18} className={`text-[var(--text-muted)] transition-transform ${open ? "rotate-180" : ""}`} />
            </button>
            {open && (
                <div className="border-t border-[var(--border-card)] p-4 sm:p-5 space-y-6">
                    {!card && <div className="skeleton h-40" />}
                    {card?.error && <p className="text-[13px] text-[var(--danger)]">The model card could not be loaded.</p>}
                    {card && !card.error && <CardBody card={card} />}
                </div>
            )}
        </div>
    );
}

function CardBody({ card }) {
    const d = card.dataset;
    const classes = Object.keys(d.samples_per_class);
    const hyb = card.results.find((x) => x.model.startsWith("Hybrid"));
    const sorted = [...card.results].sort((a, b) => b.cv_accuracy_mean - a.cv_accuracy_mean);
    const perClass = card.hybrid.per_class;
    const testCounts = card.hybrid.confusion_matrix.map((row) => row.reduce((a, b) => a + b, 0));
    return (
        <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <Kpi label="Hold-out test accuracy" value={pct(hyb.test_accuracy, 2)} sub={`${d.test_samples} unseen samples · ${d.test_readings.toLocaleString()} readings`} tone="success" />
                <Kpi label="5-fold CV accuracy" value={pct(hyb.cv_accuracy_mean, 2)} sub={`± ${pct(hyb.cv_accuracy_std, 2)} across folds`} />
                <Kpi label="Macro F1 · Cohen κ" value={`${hyb.f1_macro.toFixed(3)} · ${hyb.cohen_kappa.toFixed(3)}`} sub="all six classes weighted equally" />
                <Kpi label="ROC AUC (one-vs-rest)" value={hyb.roc_auc_ovr.toFixed(4)} sub="1.0 = perfect ranking" />
            </div>
            <div className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
                Trained on <b className="text-[var(--text-primary)]">{d.readings.toLocaleString()} readings</b> from {d.samples} samples ({d.from} → {d.to}).
                Train/test and the 5 CV folds are split by sample (all 30 readings of a sample stay together) and stratified by class.
                Samples per class: {classes.map((c) => `${c} ${d.samples_per_class[c]}`).join(" · ")}.
            </div>
            <div>
                <p className="text-[13px] font-semibold text-[var(--text-primary)] mb-2">Hybrid vs single models</p>
                <div className="table-wrap">
                    <table className="data-table">
                        <thead><tr><th>Model</th><th>Features</th><th className="num">Test acc.</th><th className="num">CV acc. (mean ± sd)</th><th className="num">Macro F1</th><th className="num">ROC AUC</th></tr></thead>
                        <tbody>
                            {sorted.map((x) => (
                                <tr key={x.model} style={x === hyb ? { background: "var(--primary-soft)" } : undefined}>
                                    <td>{x === hyb ? <b>{x.model}</b> : x.model}</td>
                                    <td>{x.features}</td>
                                    <td className="num">{pct(x.test_accuracy, 2)}</td>
                                    <td className="num">{pct(x.cv_accuracy_mean, 2)} ± {pct(x.cv_accuracy_std, 2)}</td>
                                    <td className="num">{x.f1_macro.toFixed(3)}</td>
                                    <td className="num">{x.roc_auc_ovr.toFixed(4)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <div>
                    <p className="text-[13px] font-semibold text-[var(--text-primary)] mb-2">Hold-out confusion matrix (readings)</p>
                    <Matrix labels={classes} values={card.hybrid.confusion_matrix} rowTitle="True" colTitle="Predicted" />
                </div>
                <div>
                    <p className="text-[13px] font-semibold text-[var(--text-primary)] mb-2">Per-class scores (hold-out)</p>
                    <div className="table-wrap">
                        <table className="data-table">
                            <thead><tr><th>Class</th><th className="num">Precision</th><th className="num">Recall</th><th className="num">F1</th><th className="num">Readings</th></tr></thead>
                            <tbody>
                                {classes.map((c, i) => (
                                    <tr key={c}>
                                        <td><ClassChip name={c} /></td>
                                        <td className="num">{perClass[c].precision.toFixed(3)}</td>
                                        <td className="num">{perClass[c].recall.toFixed(3)}</td>
                                        <td className="num">{perClass[c]["f1-score"].toFixed(3)}</td>
                                        <td className="num">{testCounts[i]}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
            <div className="callout warning">
                <AlertTriangle size={16} className="text-[var(--warning)] flex-shrink-0 mt-0.5" />
                <p className="text-[12.5px] text-[var(--text-secondary)]">
                    Limitations: the training labels come from the same limits the features measure, so very high accuracy is expected; a lab-verified
                    label would be needed to measure a true margin over simpler models. High TDS and Alkaline have only about 10 training samples each, so their
                    scores are less certain.
                </p>
            </div>
        </>
    );
}
