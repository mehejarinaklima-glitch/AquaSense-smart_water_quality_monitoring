import { useState } from "react";
import { Plug, Cpu, WifiOff, AlertTriangle, CheckCircle2, Volume2, Unplug, Info, Flag, PlayCircle, StopCircle, Save } from "lucide-react";

const EVENT_ICON = { connect: Plug, online: Cpu, offline: WifiOff, alert: AlertTriangle, ok: CheckCircle2, brief: Volume2, lost: Unplug, spike: Flag, start: PlayCircle, end: StopCircle, saved: Save };
const EVENT_TONE = { online: "tone-success", offline: "tone-danger", alert: "tone-danger", ok: "tone-success", brief: "text-[var(--primary)]", lost: "tone-warning", spike: "tone-warning" };
const SHOWN = 8;

function timeLabel(e) {
    if (e.at == null) return e.label || "";
    const d = new Date(e.at);
    if (Number.isNaN(d.getTime())) return e.label || "";
    return e.withDate
        ? d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
        : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/**
 * Vertical list of session / data events.
 * events: [{ id, at (ms or ISO, optional), label (used when no time), kind, text, withDate }]
 * newestFirst: show the latest events at the top (useful for long datasets)
 */
export default function EventTimeline({ events, emptyText = "Events appear here as the session runs.", newestFirst = false, live = false }) {
    const [showAll, setShowAll] = useState(false);
    const list = newestFirst ? [...events].reverse() : events;
    const shown = showAll ? list : newestFirst ? list.slice(0, SHOWN) : list.slice(-SHOWN);
    return (
        <div>
            {events.length === 0 ? (
                <p className="text-[13px] text-[var(--text-muted)]">{emptyText}</p>
            ) : (
                <ol className="timeline" aria-live={live ? "polite" : undefined}>
                    {shown.map((e, i) => {
                        const Icon = EVENT_ICON[e.kind] || Info;
                        return (
                            <li key={e.id ?? i} className="timeline-item">
                                <span className={`timeline-dot ${EVENT_TONE[e.kind] || "text-[var(--text-secondary)]"}`} aria-hidden="true"><Icon size={11} strokeWidth={2.5} /></span>
                                <span className="timeline-time">{timeLabel(e)}</span>
                                <span className="min-w-0">{e.text}</span>
                            </li>
                        );
                    })}
                </ol>
            )}
            {events.length > SHOWN && (
                <button type="button" className="btn-ghost btn-sm mt-2" onClick={() => setShowAll((v) => !v)}>
                    {showAll ? (newestFirst ? "Show latest only" : "Show latest") : `Show all ${events.length.toLocaleString()} events`}
                </button>
            )}
        </div>
    );
}
