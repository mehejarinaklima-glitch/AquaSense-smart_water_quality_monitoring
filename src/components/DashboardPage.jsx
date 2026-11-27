import { useMemo } from "react";
import StatCard from "./StatCard";
import ConcernBadge from "./ConcernBadge";
import AiVoiceSummaryCard from "./AiVoiceSummaryCard";
import HybridModelPanel from "./HybridModelPanel";
import {
    BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
    PieChart, Pie, Cell, Legend,
    ScatterChart, Scatter, ZAxis,
    RadarChart, Radar, PolarGrid, PolarAngleAxis, PolarRadiusAxis,
    AreaChart, Area,
} from "recharts";
import { Beaker, ShieldCheck, XCircle, AlertTriangle, Search, Download, Upload, FileSpreadsheet, CheckCircle2, Sparkles, Table2, LayoutGrid, MapPin, Info, Brain } from "lucide-react";
import { useState, useCallback } from "react";
import { getFileResults } from "../api";
import BangladeshMap3D from "./map/BangladeshMap3D";
import { buildSites } from "../utils/locations";
import BulletChart from "./BulletChart";
import ControlChart from "./ControlChart";
import { PARAMS } from "../utils/paramBands";
import EventTimeline from "./EventTimeline";
import { buildDataTimeline } from "../utils/dataTimeline";
import { History } from "lucide-react";

const CHART_COLORS = {
    safe: "var(--success)",
    review: "var(--accent-amber)",
    danger: "var(--danger)",
    cyan: "var(--chart-1)",
    purple: "var(--chart-3)",
    teal: "var(--chart-2)",
};

const PIE_COLORS = [CHART_COLORS.safe, CHART_COLORS.review, CHART_COLORS.danger];

const TABLE_PAGE_SIZE = 500;
const MAX_SCATTER_POINTS = 2000;
const MAX_TREND_POINTS = 200;

/** Picks evenly spaced items so large datasets stay fast to draw but still cover every part of the data. */
function sampleEvenly(items, max) {
    if (items.length <= max) return items.map((item, i) => ({ item, index: i }));
    const step = items.length / max;
    const out = [];
    for (let k = 0; k < max; k++) {
        const i = Math.floor(k * step);
        out.push({ item: items[i], index: i });
    }
    return out;
}

/** Quotes a value for CSV when it contains commas, quotes or line breaks. */
function csvCell(value) {
    if (value === null || value === undefined) return "";
    const str = String(value);
    return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

const plural = (n, word) => `${Number(n).toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

function SortIcon({ column, sortKey, sortDir }) {
    if (sortKey !== column) return <span className="opacity-30 ml-1">↕</span>;
    return <span className="ml-1">{sortDir === "asc" ? "↑" : "↓"}</span>;
}

export function ChartTooltip({ active, payload, label }) {
    if (!active || !payload || payload.length === 0) return null;
    // Pie and scatter charts have no axis label, so fall back to the item name.
    const title = label ?? payload[0]?.payload?.sampleId ?? payload[0]?.name;
    return (
        <div className="chart-tooltip">
            {title !== undefined && title !== null && (
                <p className="font-semibold mb-1 text-[var(--text-primary)]">{title}</p>
            )}
            {payload.map((p, i) => (
                <div key={i} className="row">
                    <span><i className="swatch" style={{ background: p.color || p.payload?.fill }} />{p.name}</span>
                    <b>{typeof p.value === "number" ? (Number.isInteger(p.value) ? p.value.toLocaleString() : p.value.toFixed(2)) : p.value}</b>
                </div>
            ))}
        </div>
    );
}

const CustomTooltip = ChartTooltip;

// WHO/KEBS limits for radar normalization
const LIMITS = {
    pH_min: 6.5,
    pH_max: 8.5,
    TDS_max: 1000,
    Turbidity_max: 5,
};

export default function DashboardPage({ data, fileName, setPage }) {
    const [tab, setTab] = useState(data?.autoRunModel ? "model" : "overview");
    const [searchTerm, setSearchTerm] = useState("");
    const [sortKey, setSortKey] = useState(null);
    const [sortDir, setSortDir] = useState("asc");

    // App remounts this page (via `key`) when a different dataset opens, so state starts fresh.
    const [localRows, setLocalRows] = useState(() => data?.rows || []);
    const [pagination, setPagination] = useState(() => data?.pagination || null);
    const [loadingMore, setLoadingMore] = useState(false);
    const [visibleCount, setVisibleCount] = useState(TABLE_PAGE_SIZE);

    const summary = data?.summary || { total: 0, safe: 0, unsafe: 0, lowerConcern: 0, reviewRequired: 0, higherConcern: 0 };
    const rows = localRows;

    const handleLoadMore = async () => {
        if (!pagination || loadingMore) return;
        const fileId = data.fileId || (data.metadata && data.metadata.id);
        if (!fileId) return;

        setLoadingMore(true);
        try {
            const nextPage = (pagination.page || 1) + 1;
            const res = await getFileResults(fileId, nextPage, pagination.limit || undefined);
            if (res.rows && res.rows.length > 0) {
                setLocalRows((prev) => [...prev, ...res.rows]);
                setPagination(res.pagination);
            }
        } catch (err) {
            console.error("Failed to load more data:", err);
        } finally {
            setLoadingMore(false);
        }
    };

    // Datasets from the sensor contain several readings per physical sample (e.g. 30 per sample).
    // When sample IDs repeat, count rows as "readings" so the numbers are described correctly.
    const uniqueSampleCount = useMemo(() => new Set(rows.map((r) => r.sampleId)).size, [rows]);
    const hasRepeatedReadings = rows.length > 0 && uniqueSampleCount < rows.length;
    const unit = hasRepeatedReadings ? "reading" : "sample";

    // ── Stat computations ──
    const safePercent = summary.total > 0 ? ((summary.safe / summary.total) * 100).toFixed(1) : "0";
    const unsafePercent = summary.total > 0 ? ((summary.unsafe / summary.total) * 100).toFixed(1) : "0";

    // ── Executive Verdict ──
    const safeNum = parseFloat(safePercent);
    const verdict = safeNum >= 90
        ? { text: "Excellent", tone: "success", badge: "badge-safe", note: "Water quality is consistently within limits." }
        : safeNum >= 70
            ? { text: "Good", tone: "warning", badge: "badge-review", note: "Mostly within limits — review the flagged readings." }
            : { text: "Needs attention", tone: "danger", badge: "badge-danger", note: "A large share of readings exceed limits. Investigate before use." };

    // ── CSV Export ──
    const handleDownloadCSV = useCallback(() => {
        if (!rows || !rows.length) return;
        const headers = ["Sample", "pH", "TDS (ppm)", "Turbidity (NTU)", "Temp (°C)", "Label", "Concern Status"];
        const csvRows = rows.map(r => {
            const m = r.measurements || {};
            return [
                r.sampleId,
                m.pH,
                m.TDS_ppm,
                m.Turbidity_NTU,
                m.Temperature_C,
                r.label,
                r.concernStatus,
            ].map(csvCell).join(",");
        });
        // BOM so Excel opens the "°" and other characters correctly.
        const blob = new Blob(["\uFEFF" + headers.join(",") + "\r\n" + csvRows.join("\r\n")], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const baseName = (fileName || "dataset").replace(/\.[a-z0-9]+$/i, "").replace(/[^a-zA-Z0-9-_]+/g, "_");
        const a = document.createElement("a");
        a.href = url;
        a.download = `AquaSense_Report_${baseName}_${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        // Revoke later: Safari and Firefox can cancel the download if the URL is revoked immediately.
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, [rows, fileName]);

    // ── Pie Data ──
    const pieData = [
        { name: "Safe", value: summary.lowerConcern || 0 },
        { name: "Review", value: summary.reviewRequired || 0 },
        { name: "Concern", value: summary.higherConcern || 0 },
    ].filter((d) => d.value > 0);

    // ── Parameter Distribution (bar chart) ──
    const paramDistribution = useMemo(() => {
        if (!rows || !rows.length) return [];
        const bins = { pH: { safe: 0, unsafe: 0 }, TDS: { safe: 0, unsafe: 0 }, Turbidity: { safe: 0, unsafe: 0 } };
        rows.forEach((r) => {
            const m = r.measurements || {};
            const phOk = (m.pH ?? 7) >= 6.5 && (m.pH ?? 7) <= 8.5;
            const tdsOk = (m.TDS_ppm ?? 0) <= 1000;
            const turbOk = (m.Turbidity_NTU ?? 0) <= 5;

            bins.pH[phOk ? "safe" : "unsafe"]++;
            bins.TDS[tdsOk ? "safe" : "unsafe"]++;
            bins.Turbidity[turbOk ? "safe" : "unsafe"]++;
        });
        return Object.entries(bins).map(([param, counts]) => ({
            parameter: param,
            "Within Limits": counts.safe,
            "Exceeds Limits": counts.unsafe,
        }));
    }, [rows]);

    // ── Radar Data — avg values normalized against WHO limits ──
    const radarData = useMemo(() => {
        if (!rows || !rows.length) return [];
        const sums = { pH: 0, TDS: 0, Turbidity: 0, Temp: 0 };
        rows.forEach((r) => {
            const m = r.measurements || {};
            sums.pH += m.pH ?? 7;
            sums.TDS += m.TDS_ppm ?? 0;
            sums.Turbidity += m.Turbidity_NTU ?? 0;
            sums.Temp += m.Temperature_C ?? 0;
        });
        const n = rows.length;
        const avgPH = sums.pH / n;
        const avgTDS = sums.TDS / n;
        const avgTurb = sums.Turbidity / n;

        // Normalize: 100 = at limit, >100 = exceeding. Capped at 150 to match the chart scale.
        const pct = (v) => Math.min(150, Math.max(0, Math.round(Number.isFinite(v) ? v * 100 : 150)));
        return [
            { param: "pH (high)", actual: pct(avgPH / LIMITS.pH_max), limit: 100 },
            { param: "TDS", actual: pct(avgTDS / LIMITS.TDS_max), limit: 100 },
            { param: "Turbidity", actual: pct(avgTurb / LIMITS.Turbidity_max), limit: 100 },
            { param: "pH (low)", actual: avgPH > 0 ? pct(LIMITS.pH_min / avgPH) : 150, limit: 100 },
        ];
    }, [rows]);

    // ── Scatter Data — pH vs TDS ──
    const scatterData = useMemo(() => {
        if (!rows) return [];
        return sampleEvenly(rows, MAX_SCATTER_POINTS).map(({ item: r }) => {
            const m = r.measurements || {};
            return {
                sampleId: r.sampleId,
                pH: m.pH ?? 7,
                TDS: m.TDS_ppm ?? 0,
                label: r.label || "Unknown",
                concern: r.concernStatus || "Unknown",
            };
        });
    }, [rows]);

    const scatterSafe = scatterData.filter((d) => d.label === "Safe");
    const scatterUnsafe = scatterData.filter((d) => d.label === "Unsafe");

    // ── Trend/Area: parameter values across samples ──
    const trendData = useMemo(() => {
        if (!rows) return [];
        // Evenly spaced across the whole dataset (previously only the first 100 rows were shown).
        return sampleEvenly(rows, MAX_TREND_POINTS).map(({ item: r, index }) => {
            const m = r.measurements || {};
            return {
                sample: index + 1,
                pH: m.pH ?? 7,
                TDS: (m.TDS_ppm ?? 0) / 100, // Scale for visibility
                Turbidity: m.Turbidity_NTU ?? 0,
            };
        });
    }, [rows]);

    // ── Which parameters fail most? ──
    const paramFailCounts = useMemo(() => {
        if (!rows) return [];
        const counts = { pH: 0, TDS_ppm: 0, Turbidity_NTU: 0 };
        rows.forEach((r) => {
            if (r.contributions) {
                r.contributions.forEach((c) => {
                    if (!c.withinRange && counts[c.parameter] !== undefined) {
                        counts[c.parameter]++;
                    }
                });
            }
        });
        return Object.entries(counts)
            .map(([param, count]) => ({ param, count, pct: rows.length ? ((count / rows.length) * 100).toFixed(1) : "0" }))
            .sort((a, b) => b.count - a.count);
    }, [rows]);

    // ── Table filtering & sorting ──
    const filteredRows = useMemo(() => {
        if (!rows) return [];
        let filtered = rows;
        if (searchTerm) {
            const term = searchTerm.toLowerCase();
            filtered = rows.filter(
                (r) =>
                    String(r.sampleId || "").toLowerCase().includes(term) ||
                    String(r.sampleName || "").toLowerCase().includes(term) ||
                    String(r.label || "").toLowerCase().includes(term) ||
                    String(r.concernStatus || "").toLowerCase().includes(term)
            );
        }
        if (sortKey) {
            filtered = [...filtered].sort((a, b) => {
                let aVal, bVal;
                if (sortKey === "sampleId") {
                    aVal = a.sampleId || "";
                    bVal = b.sampleId || "";
                } else if (sortKey === "label") {
                    aVal = a.label || "";
                    bVal = b.label || "";
                } else if (sortKey === "concernStatus") {
                    const rank = { "Lower Screening Concern": 0, "Review Required": 1, "Higher Screening Concern": 2 };
                    aVal = rank[a.concernStatus] ?? 3;
                    bVal = rank[b.concernStatus] ?? 3;
                } else {
                    // Missing values always sort to the end.
                    aVal = (a.measurements || {})[sortKey];
                    bVal = (b.measurements || {})[sortKey];
                    if (aVal == null && bVal == null) return 0;
                    if (aVal == null) return 1;
                    if (bVal == null) return -1;
                }
                if (typeof aVal === "number" && typeof bVal === "number") return sortDir === "asc" ? aVal - bVal : bVal - aVal;
                // Natural order so "S2" comes before "S10".
                const cmp = String(aVal).localeCompare(String(bVal), undefined, { numeric: true, sensitivity: "base" });
                return sortDir === "asc" ? cmp : -cmp;
            });
        }
        return filtered;
    }, [rows, searchTerm, sortKey, sortDir]);

    const handleSort = (key) => {
        if (sortKey === key) {
            setSortDir(sortDir === "asc" ? "desc" : "asc");
        } else {
            setSortKey(key);
            setSortDir("asc");
        }
    };

    const sortProps = { sortKey, sortDir };

    const geo = useMemo(() => buildSites(rows), [rows]);
    // No Latitude/Longitude or place names in the data → no map (example sites would be misleading).
    const hasLocationData = geo.source !== "example" && geo.sites.length > 0;

    // Timeline: events recorded during a live session, otherwise worked out from the readings.
    const recordedEvents = data?.metadata?.events;
    const timeline = useMemo(
        () => (recordedEvents?.length ? recordedEvents.map((e, i) => ({ ...e, id: i + 1 })) : buildDataTimeline(rows)),
        [recordedEvents, rows],
    );

    // Average and min–max of each parameter, for the bullet charts.
    const paramStats = useMemo(() => {
        const avg = {}, range = {};
        for (const { key } of PARAMS) {
            const vals = rows.map((r) => r.measurements?.[key]).filter((v) => v != null && Number.isFinite(v));
            if (!vals.length) { avg[key] = null; continue; }
            avg[key] = vals.reduce((a, b) => a + b, 0) / vals.length;
            range[key] = [Math.min(...vals), Math.max(...vals)];
        }
        return { avg, range };
    }, [rows]);


    if (!data) {
        return (
            <div className="card py-16 px-6 flex flex-col items-center text-center">
                <span className="icon-tile neutral" style={{ width: 48, height: 48, borderRadius: 12 }}>
                    <Beaker size={22} />
                </span>
                <p className="mt-4 text-[15px] font-semibold text-[var(--text-primary)]">No dataset open</p>
                <p className="mt-1 text-[13.5px] text-[var(--text-muted)] max-w-sm">
                    Upload a file or open one from Files to see compliance results here.
                </p>
                <div className="mt-5 flex gap-2">
                    <button type="button" className="btn-primary" onClick={() => setPage?.("upload")}><Upload size={16} /> Upload data</button>
                    <button type="button" className="btn-secondary" onClick={() => setPage?.("files")}>Browse files</button>
                </div>
            </div>
        );
    }

    const paramLabels = { pH: "pH", TDS_ppm: "TDS", Turbidity_NTU: "Turbidity" };
    const paramLimits = { pH: "6.5 – 8.5", TDS_ppm: "≤ 1000 ppm", Turbidity_NTU: "≤ 5 NTU" };
    const pctOf = (n) => (summary.total > 0 ? (n / summary.total) * 100 : 0);
    const sortableTh = (key, label, num) => (
        <th
            className={`sortable ${num ? "num" : ""}`}
            onClick={() => handleSort(key)}
            aria-sort={sortKey === key ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
        >
            {label} <SortIcon column={key} {...sortProps} />
        </th>
    );

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="page-header">
                <div className="min-w-0">
                    <span className="page-title-accent" aria-hidden="true" /><h2 className="section-title">Analysis</h2>
                    <p className="section-subtitle flex items-center gap-1.5 min-w-0">
                        <FileSpreadsheet size={14} className="text-[var(--text-muted)] flex-shrink-0" />
                        <span className="truncate font-medium text-[var(--text-primary)]">{fileName || "Dataset"}</span>
                        <span className="text-[var(--text-muted)] whitespace-nowrap">
                            · {plural(summary.total, unit)}{hasRepeatedReadings && ` · ${plural(uniqueSampleCount, "sample")}`}
                        </span>
                    </p>
                </div>
                <div className="flex gap-2">
                    <button type="button" onClick={() => setPage?.("upload")} className="btn-secondary">
                        <Upload size={15} /> New upload
                    </button>
                    <button type="button" onClick={handleDownloadCSV} disabled={!rows.length} className="btn-primary" title="Download analysis as CSV">
                        <Download size={15} /> Export CSV
                    </button>
                </div>
            </div>

            {/* Tabs */}
            <div className="segmented" role="tablist" aria-label="Analysis views">
                {[
                    ["overview", "Overview", LayoutGrid],
                    ["samples", `Samples`, Table2],
                    ["voice", "AI briefing", Sparkles],
                    ["model", "Hybrid model", Brain],
                ].map(([key, label, Icon]) => (
                    <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>
                        <Icon size={14} />
                        {label}
                        {key === "samples" && <span className="text-[11px] text-[var(--text-muted)] tabular">{rows.length.toLocaleString()}</span>}
                        {key === "model" && (data?.ml ? <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)]" title="Results saved" /> : <span className="text-[10.5px] font-semibold text-[var(--text-muted)]">ML</span>)}
                    </button>
                ))}
            </div>

            {tab === "overview" && (
                <div className="space-y-6 animate-fade-in">
                    {/* Verdict */}
                    <div className={`card tint-${verdict.tone} p-5 sm:p-6`}>
                        <div className="grid grid-cols-1 lg:grid-cols-[1.1fr_1.4fr] gap-6 items-center">
                            <div className="flex items-start gap-4">
                                <span className={`icon-tile ${verdict.tone}`} style={{ width: 44, height: 44, borderRadius: 11 }}>
                                    {verdict.tone === "success" ? <CheckCircle2 size={22} /> : verdict.tone === "warning" ? <AlertTriangle size={22} /> : <XCircle size={22} />}
                                </span>
                                <div>
                                    <p className="text-[13px] text-[var(--text-secondary)]">Overall verdict</p>
                                    <p className={`text-[22px] font-semibold tracking-tight text-${verdict.tone}`}>{verdict.text}</p>
                                    <p className="text-[13.5px] text-[var(--text-secondary)] mt-1">{verdict.note}</p>
                                </div>
                            </div>
                            <div>
                                <div className="flex items-baseline justify-between">
                                    <p className="text-[13px] text-[var(--text-secondary)]">
                                        <span className="stat-number text-[26px] text-[var(--text-primary)] mr-1.5">{safePercent}%</span>
                                        meet WHO / KEBS limits
                                    </p>
                                </div>
                                <div className="stack-bar mt-3" style={{ height: 10 }} role="img" aria-label={`Safe ${pctOf(summary.lowerConcern || 0).toFixed(1)}%, review ${pctOf(summary.reviewRequired || 0).toFixed(1)}%, concern ${pctOf(summary.higherConcern || 0).toFixed(1)}%`}>
                                    <div style={{ width: `${pctOf(summary.lowerConcern || 0)}%`, background: "var(--success)" }} />
                                    <div style={{ width: `${pctOf(summary.reviewRequired || 0)}%`, background: "var(--accent-amber)" }} />
                                    <div style={{ width: `${pctOf(summary.higherConcern || 0)}%`, background: "var(--danger)" }} />
                                </div>
                                <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-[var(--text-secondary)] tabular">
                                    <span className="inline-flex items-center gap-1.5"><i className="w-2 h-2 rounded-full bg-[var(--success)]" />Safe {Number(summary.lowerConcern || 0).toLocaleString()}</span>
                                    <span className="inline-flex items-center gap-1.5"><i className="w-2 h-2 rounded-full bg-[var(--accent-amber)]" />Review {Number(summary.reviewRequired || 0).toLocaleString()}</span>
                                    <span className="inline-flex items-center gap-1.5"><i className="w-2 h-2 rounded-full bg-[var(--danger)]" />Concern {Number(summary.higherConcern || 0).toLocaleString()}</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* KPIs */}
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                        <StatCard
                            label={hasRepeatedReadings ? "Total readings" : "Total samples"}
                            value={Number(summary.total).toLocaleString()}
                            sub={hasRepeatedReadings ? `from ${plural(uniqueSampleCount, "sample")}` : "in this dataset"}
                            icon={Beaker}
                            color="cyan"
                        />
                        <StatCard label="Within limits" value={`${safePercent}%`} sub={plural(summary.safe, unit)} icon={ShieldCheck} color="emerald" meter={parseFloat(safePercent)} />
                        <StatCard label="Exceeding limits" value={`${unsafePercent}%`} sub={plural(summary.unsafe, unit)} icon={XCircle} color="rose" meter={parseFloat(unsafePercent)} />
                        <StatCard label="Needs review" value={Number(summary.reviewRequired).toLocaleString()} sub="Close to a limit" icon={AlertTriangle} color="amber" />
                    </div>

                    {/* Parameter breakdown */}
                    <div className="card p-5 sm:p-6">
                        <div className="card-header">
                            <div>
                                <h3 className="card-title">Parameters exceeding limits</h3>
                                <p className="card-subtitle">Share of {unit}s outside the WHO / KEBS range, by parameter</p>
                            </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                            {paramFailCounts.map((p) => {
                                const pct = parseFloat(p.pct);
                                const bad = p.count > 0;
                                return (
                                    <div key={p.param} className="p-4 rounded-[10px] border border-[var(--border-card)] bg-[var(--bg-secondary)]">
                                        <div className="flex items-center justify-between">
                                            <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">{paramLabels[p.param] || p.param}</p>
                                            <span className="text-[12px] text-[var(--text-muted)]">{paramLimits[p.param]}</span>
                                        </div>
                                        <p className={`stat-number text-[22px] mt-2 ${bad ? "text-danger" : "text-success"}`}>{bad ? `${p.pct}%` : "0%"}</p>
                                        <div className="progress-bar-track mt-2">
                                            <div className="progress-bar-fill" style={{ width: `${Math.max(bad ? 2 : 0, pct)}%`, background: bad ? "var(--danger)" : "var(--success)" }} />
                                        </div>
                                        <p className="text-[12px] text-[var(--text-muted)] mt-2">
                                            {bad ? `${plural(p.count, unit)} out of range` : "All within limits"}
                                        </p>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* Average vs limits (bullet charts) + control chart */}
                    <div className="grid grid-cols-1 xl:grid-cols-[1fr_1.6fr] gap-6">
                        <div className="card p-5 sm:p-6">
                            <div className="card-header">
                                <div>
                                    <h3 className="card-title">Average against limits</h3>
                                    <p className="card-subtitle">Bar = dataset average · whisker = lowest to highest {unit}</p>
                                </div>
                            </div>
                            <BulletChart values={paramStats.avg} ranges={paramStats.range} valueLabel="Average" />
                        </div>
                        <div className="card p-5 sm:p-6 min-w-0">
                            <div className="card-header">
                                <div>
                                    <h3 className="card-title">Control chart</h3>
                                    <p className="card-subtitle">Readings in order · points outside ±3σ are flagged as spikes or sensor glitches</p>
                                </div>
                            </div>
                            <ControlChart rows={rows} />
                        </div>
                    </div>

                    {/* Sampling sites — only when the data actually has locations */}
                    {hasLocationData && (
                    <div className="card p-5 sm:p-6">
                        <div className="card-header">
                            <div>
                                <h3 className="card-title flex items-center gap-2"><MapPin size={15} className="text-[var(--primary)]" />Sampling sites</h3>
                                <p className="card-subtitle">{geo.sites.length} site{geo.sites.length === 1 ? "" : "s"} · drag to rotate · colour shows compliance · route follows the order in the data</p>
                            </div>
                            <span className={`badge ${geo.source === "example" ? "badge-review" : "badge-safe"}`}>
                                {{ coordinates: "Dataset coordinates", names: "Dataset place names", example: "Example Dhaka sites" }[geo.source]}
                            </span>
                        </div>
                        <div className="map-theme"><BangladeshMap3D sites={geo.sites} /></div>
                        {(geo.source === "example" || geo.issues.length > 0) && (
                            <div className="callout warning mt-3">
                                <Info size={16} className="text-[var(--warning)] flex-shrink-0 mt-0.5" />
                                <div className="text-[12.5px] text-[var(--text-secondary)] space-y-1">
                                    {geo.source === "example" && <p>No location columns in this file — samples are shown at example Dhaka sites. Add <b>Latitude</b>/<b>Longitude</b> or <b>Location</b> columns to map real sites.</p>}
                                    {geo.issues.map((i) => <p key={i}>{i}</p>)}
                                </div>
                            </div>
                        )}
                    </div>
                    )}

                    {/* Charts row 1 */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <ChartCard title="Concern level distribution" subtitle={`Classification of all ${unit}s`}>
                            {pieData.length === 0 ? (
                                <p className="text-[13px] text-center py-24 text-[var(--text-muted)]">No {unit}s to display</p>
                            ) : (
                                <ResponsiveContainer width="100%" height={260}>
                                    <PieChart>
                                        <Pie data={pieData} dataKey="value" nameKey="name" cx="50%" cy="46%" innerRadius={68} outerRadius={96} paddingAngle={2} stroke="var(--bg-card)" strokeWidth={2}>
                                            {pieData.map((entry, i) => (
                                                <Cell key={i} fill={PIE_COLORS[entry.name === "Safe" ? 0 : entry.name === "Review" ? 1 : 2]} />
                                            ))}
                                        </Pie>
                                        <Tooltip content={<CustomTooltip />} />
                                        <Legend verticalAlign="bottom" iconType="circle" iconSize={8} />
                                        <text x="50%" y="43%" textAnchor="middle" dominantBaseline="middle" fill="var(--text-primary)" fontSize="24" fontWeight="650">
                                            {Number(summary.total).toLocaleString()}
                                        </text>
                                        <text x="50%" y="52%" textAnchor="middle" dominantBaseline="middle" fill="var(--text-muted)" fontSize="12">
                                            {unit}s
                                        </text>
                                    </PieChart>
                                </ResponsiveContainer>
                            )}
                        </ChartCard>

                        <ChartCard title="Compliance by parameter" subtitle="Within vs. exceeding WHO / KEBS limits">
                            <ResponsiveContainer width="100%" height={260}>
                                <BarChart data={paramDistribution} barCategoryGap="28%" barGap={4}>
                                    <CartesianGrid vertical={false} />
                                    <XAxis dataKey="parameter" tickLine={false} />
                                    <YAxis tickLine={false} axisLine={false} />
                                    <Tooltip content={<CustomTooltip />} cursor={{ fill: "var(--bg-glass)" }} />
                                    <Legend iconType="circle" iconSize={8} />
                                    <Bar dataKey="Within Limits" fill={CHART_COLORS.safe} radius={[4, 4, 0, 0]} />
                                    <Bar dataKey="Exceeds Limits" fill={CHART_COLORS.danger} radius={[4, 4, 0, 0]} />
                                </BarChart>
                            </ResponsiveContainer>
                        </ChartCard>
                    </div>

                    {/* Charts row 2 */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <ChartCard title="Average vs. safe limit" subtitle="100 = at the limit; above 100 exceeds it">
                            <ResponsiveContainer width="100%" height={280}>
                                <RadarChart data={radarData} outerRadius="72%">
                                    <PolarGrid />
                                    <PolarAngleAxis dataKey="param" tick={{ fill: "var(--text-secondary)", fontSize: 12 }} />
                                    <PolarRadiusAxis tick={{ fill: "var(--text-muted)", fontSize: 10 }} domain={[0, 150]} axisLine={false} />
                                    <Radar name="Limit" dataKey="limit" stroke={CHART_COLORS.review} fill={CHART_COLORS.review} fillOpacity={0.06} strokeDasharray="4 4" />
                                    <Radar name="Average" dataKey="actual" stroke={CHART_COLORS.cyan} fill={CHART_COLORS.cyan} fillOpacity={0.18} strokeWidth={2} />
                                    <Legend iconType="circle" iconSize={8} />
                                    <Tooltip content={<CustomTooltip />} />
                                </RadarChart>
                            </ResponsiveContainer>
                        </ChartCard>

                        <ChartCard title="pH vs. TDS" subtitle={scatterData.length < rows.length ? `${scatterData.length.toLocaleString()} sampled points` : `Each point is one ${unit}`}>
                            <ResponsiveContainer width="100%" height={280}>
                                <ScatterChart margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                                    <CartesianGrid />
                                    <XAxis type="number" dataKey="pH" name="pH" domain={["auto", "auto"]} tickLine={false} />
                                    <YAxis type="number" dataKey="TDS" name="TDS (ppm)" domain={["auto", "auto"]} tickLine={false} axisLine={false} />
                                    <ZAxis range={[28, 28]} />
                                    <Tooltip content={<CustomTooltip />} />
                                    <Legend iconType="circle" iconSize={8} />
                                    <Scatter name="Safe" data={scatterSafe} fill={CHART_COLORS.safe} fillOpacity={0.7} />
                                    <Scatter name="Unsafe" data={scatterUnsafe} fill={CHART_COLORS.danger} fillOpacity={0.7} />
                                </ScatterChart>
                            </ResponsiveContainer>
                        </ChartCard>
                    </div>

                    {trendData.length > 5 && (
                        <ChartCard title="Parameter trend" subtitle={`Across ${trendData.length < rows.length ? `${trendData.length} evenly sampled` : "all"} ${unit}s · TDS shown ÷ 100`}>
                            <ResponsiveContainer width="100%" height={260}>
                                <AreaChart data={trendData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                                    <defs>
                                        {["1", "2", "3"].map((n) => (
                                            <linearGradient key={n} id={`trend${n}`} x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="0%" stopColor={`var(--chart-${n})`} stopOpacity={0.16} />
                                                <stop offset="100%" stopColor={`var(--chart-${n})`} stopOpacity={0} />
                                            </linearGradient>
                                        ))}
                                    </defs>
                                    <CartesianGrid vertical={false} />
                                    <XAxis dataKey="sample" tickLine={false} minTickGap={30} />
                                    <YAxis tickLine={false} axisLine={false} />
                                    <Tooltip content={<CustomTooltip />} />
                                    <Legend iconType="circle" iconSize={8} />
                                    <Area type="monotone" dataKey="pH" stroke="var(--chart-1)" fill="url(#trend1)" strokeWidth={2} dot={false} />
                                    <Area type="monotone" dataKey="TDS" stroke="var(--chart-2)" fill="url(#trend2)" strokeWidth={2} dot={false} name="TDS (÷100)" />
                                    <Area type="monotone" dataKey="Turbidity" stroke="var(--chart-3)" fill="url(#trend3)" strokeWidth={2} dot={false} />
                                </AreaChart>
                            </ResponsiveContainer>
                        </ChartCard>
                    )}

                    {/* Timeline */}
                    <div className="card p-5 sm:p-6">
                        <div className="card-header">
                            <div>
                                <h3 className="card-title flex items-center gap-2"><History size={15} className="text-[var(--primary)]" />{recordedEvents?.length ? "Session timeline" : "Data timeline"}</h3>
                                <p className="card-subtitle">
                                    {recordedEvents?.length
                                        ? "Connection, device and limit events recorded during this live session"
                                        : "First and last reading, and every time a parameter crossed its WHO / KEBS limit"}
                                </p>
                            </div>
                        </div>
                        <EventTimeline events={timeline} emptyText="No readings to build a timeline from." />
                    </div>
                </div>
            )}

            {tab === "samples" && (
                <div className="card animate-fade-in">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 border-b border-[var(--border-card)]">
                        <div>
                            <h3 className="card-title">Sample results</h3>
                            <p className="card-subtitle tabular">
                                {filteredRows.length.toLocaleString()} of {rows.length.toLocaleString()} {unit}s · click a column to sort
                            </p>
                        </div>
                        <div className="relative sm:w-72">
                            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none" />
                            <input
                                type="search"
                                placeholder="Search ID, label or status"
                                value={searchTerm}
                                onChange={(e) => {
                                    setSearchTerm(e.target.value);
                                    setVisibleCount(TABLE_PAGE_SIZE);
                                }}
                                aria-label="Search samples"
                                className="input-field"
                                style={{ paddingLeft: 34 }}
                            />
                        </div>
                    </div>
                    <div className="overflow-auto max-h-[620px]">
                        <table className="data-table">
                            <thead>
                                <tr>
                                    {sortableTh("sampleId", "Sample")}
                                    {sortableTh("pH", "pH", true)}
                                    {sortableTh("TDS_ppm", "TDS (ppm)", true)}
                                    {sortableTh("Turbidity_NTU", "Turbidity (NTU)", true)}
                                    {sortableTh("Temperature_C", "Temp (°C)", true)}
                                    {sortableTh("label", "Result")}
                                    {sortableTh("concernStatus", "Status")}
                                </tr>
                            </thead>
                            <tbody>
                                {filteredRows.slice(0, visibleCount).map((r, i) => {
                                    const m = r.measurements || {};
                                    const phOk = (m.pH ?? 7) >= 6.5 && (m.pH ?? 7) <= 8.5;
                                    const tdsOk = (m.TDS_ppm ?? 0) <= 1000;
                                    const turbOk = (m.Turbidity_NTU ?? 0) <= 5;
                                    return (
                                        <tr key={`row-${r.sampleId || i}-${i}`}>
                                            <td>{r.sampleId}</td>
                                            <td className={`num ${phOk ? "" : "text-danger font-semibold"}`}>{m.pH ?? "–"}</td>
                                            <td className={`num ${tdsOk ? "" : "text-danger font-semibold"}`}>{m.TDS_ppm ?? "–"}</td>
                                            <td className={`num ${turbOk ? "" : "text-danger font-semibold"}`}>{m.Turbidity_NTU ?? "–"}</td>
                                            <td className="num">{m.Temperature_C ?? "–"}</td>
                                            <td>
                                                <span className={`font-medium ${r.label === "Safe" ? "text-success" : "text-danger"}`}>{r.label || "Unknown"}</span>
                                            </td>
                                            <td><ConcernBadge status={r.concernStatus || "Unknown"} /></td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                        {filteredRows.length === 0 && (
                            <p className="text-center py-10 text-[13px] text-[var(--text-muted)]">
                                No {unit}s match &ldquo;{searchTerm}&rdquo;.
                            </p>
                        )}
                    </div>
                    {(filteredRows.length > visibleCount || (pagination && rows.length < pagination.total)) && (
                        <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-t border-[var(--border-card)]">
                            <span className="text-[12.5px] text-[var(--text-muted)] tabular">
                                Showing {Math.min(visibleCount, filteredRows.length).toLocaleString()} of {filteredRows.length.toLocaleString()} rows
                            </span>
                            <div className="flex gap-2">
                                {filteredRows.length > visibleCount && (
                                    <button type="button" onClick={() => setVisibleCount((c) => c + TABLE_PAGE_SIZE)} className="btn-secondary btn-sm">
                                        Show {Math.min(TABLE_PAGE_SIZE, filteredRows.length - visibleCount)} more
                                    </button>
                                )}
                                {pagination && rows.length < pagination.total && (
                                    <button type="button" onClick={handleLoadMore} disabled={loadingMore} className="btn-secondary btn-sm">
                                        {loadingMore ? "Loading…" : `Load more data (${rows.length} of ${pagination.total})`}
                                    </button>
                                )}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* Kept mounted so playback isn't interrupted when switching tabs */}
            {tab === "model" && (
                <HybridModelPanel
                    rows={rows}
                    fileId={data?.fileId || data?.metadata?.id}
                    fileName={fileName}
                    saved={data?.ml || null}
                    autoRun={!!data?.autoRunModel}
                />
            )}

            <div className={tab === "voice" ? "animate-fade-in" : "hidden"}>
                <AiVoiceSummaryCard data={data} fileName={fileName} />
            </div>
        </div>
    );
}

function ChartCard({ title, subtitle, children }) {
    return (
        <div className="card p-5 sm:p-6">
            <div className="mb-4">
                <h3 className="card-title">{title}</h3>
                {subtitle && <p className="card-subtitle">{subtitle}</p>}
            </div>
            {children}
        </div>
    );
}
