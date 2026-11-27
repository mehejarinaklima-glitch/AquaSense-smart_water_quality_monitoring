const MAP = {
    "Lower Screening Concern": { cls: "badge-safe", label: "Safe" },
    "Review Required": { cls: "badge-review", label: "Review" },
    "Higher Screening Concern": { cls: "badge-danger", label: "Concern" },
};

export default function ConcernBadge({ status }) {
    const s = MAP[status] || { cls: "badge-neutral", label: status || "Unknown" };
    return (
        <span className={`badge ${s.cls}`} title={status}>
            <span className="dot" />
            {s.label}
        </span>
    );
}
