import { CheckCircle2, AlertTriangle, XCircle } from "lucide-react";
import { PARAMS, bandsFor, toneOf, TONE_LABEL } from "../utils/paramBands";

const TONE_ICON = { success: CheckCircle2, warning: AlertTriangle, danger: XCircle };

const fmt = (v, digits) => (v == null || !Number.isFinite(v) ? "—" : Number(v).toFixed(digits));

/**
 * Bullet charts: each parameter's value as a dark bar over good / borderline / out-of-limit bands.
 * values:  { pH, TDS_ppm, Turbidity_NTU, Temperature_C }
 * ranges:  optional { key: [min, max] } drawn as a whisker (e.g. min–max over a dataset)
 */
export default function BulletChart({ values, ranges = null, valueLabel = "Now" }) {
    return (
        <div className="space-y-4">
            {PARAMS.map((p) => {
                const v = values?.[p.key];
                const range = ranges?.[p.key];
                const { min, max, bands } = bandsFor(p.key, Math.max(v ?? 0, range?.[1] ?? 0));
                const pct = (x) => Math.min(100, Math.max(0, ((x - min) / (max - min)) * 100));
                const tone = toneOf(p.key, v);
                const Icon = tone ? TONE_ICON[tone] : null;
                // Label the real limits (edges of the out-of-limit bands); with none, label every edge.
                const dangerEdges = bands.flatMap(([a, b, t], i) => t === "danger" ? [i > 0 ? a : null, i < bands.length - 1 ? b : null] : []).filter((e) => e != null);
                const candidates = (dangerEdges.length ? dangerEdges : bands.slice(0, -1).map((b) => b[1])).sort((a, b) => a - b);
                const edges = [];
                for (const e of candidates) {
                    // keep labels apart from each other and from the scale ends
                    if (pct(e) > 7 && pct(e) < 93 && (!edges.length || pct(e) - pct(edges[edges.length - 1]) > 8)) edges.push(e);
                }
                const aria = v == null
                    ? `${p.label}: not measured`
                    : `${p.label} ${fmt(v, p.digits)} ${p.unit}, ${TONE_LABEL[tone]}. Limit ${p.limitText}.${range ? ` Range ${fmt(range[0], p.digits)} to ${fmt(range[1], p.digits)}.` : ""}`;
                return (
                    <div key={p.key} role="img" aria-label={aria}>
                        <div className="flex items-baseline justify-between gap-3">
                            <p className="text-[13px] font-medium text-[var(--text-primary)]">
                                {p.label}
                                <span className="ml-2 text-[12px] font-normal text-[var(--text-muted)]">{p.limitText}</span>
                            </p>
                            <p className="flex items-center gap-1.5 text-[13px] tabular">
                                {Icon && <Icon size={14} className={`tone-${tone}`} aria-hidden="true" />}
                                <span className="font-semibold text-[var(--text-primary)]">{fmt(v, p.digits)}</span>
                                {v != null && <span className="text-[var(--text-muted)]">{p.unit}</span>}
                                {tone && <span className={`text-[12px] font-medium tone-${tone}`}>{TONE_LABEL[tone]}</span>}
                            </p>
                        </div>
                        <div className="bullet-track mt-1.5">
                            {bands.map(([a, b, t]) => (
                                <div key={`${a}-${b}`} className={`bullet-band ${t}`} style={{ left: `${pct(a)}%`, width: `${pct(b) - pct(a)}%` }} />
                            ))}
                            {range && <div className="bullet-range" style={{ left: `${pct(range[0])}%`, width: `${Math.max(0.6, pct(range[1]) - pct(range[0]))}%` }} />}
                            {v != null && <div className="bullet-value" style={{ width: `${pct(v)}%` }} />}
                            {v != null && <div className="bullet-marker" style={{ left: `${pct(v)}%` }} />}
                        </div>
                        <div className="relative h-4 mt-0.5 text-[11px] text-[var(--text-muted)] tabular">
                            <span className="absolute left-0">{min}</span>
                            {edges.map((e) => (
                                <span key={e} className="absolute -translate-x-1/2" style={{ left: `${pct(e)}%` }}>{Number(e.toFixed(1))}</span>
                            ))}
                            <span className="absolute right-0">{max}</span>
                        </div>
                    </div>
                );
            })}
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[var(--text-secondary)]">
                <span className="inline-flex items-center gap-1.5"><i className="bullet-key success" />Good</span>
                <span className="inline-flex items-center gap-1.5"><i className="bullet-key warning" />Borderline</span>
                <span className="inline-flex items-center gap-1.5"><i className="bullet-key danger" />Out of limit</span>
                <span className="inline-flex items-center gap-1.5"><i className="inline-block w-4 h-[5px] rounded-full bg-[var(--text-primary)]" />{valueLabel}</span>
                {ranges && <span className="inline-flex items-center gap-1.5"><i className="inline-block w-4 h-[3px] border-y border-[var(--text-secondary)]" />Min–max</span>}
            </div>
        </div>
    );
}
