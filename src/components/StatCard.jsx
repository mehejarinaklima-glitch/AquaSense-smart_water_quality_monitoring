const TONES = {
    cyan: "",
    primary: "",
    emerald: "success",
    amber: "warning",
    rose: "danger",
    purple: "neutral",
    neutral: "neutral",
};

const VALUE_COLOR = {
    emerald: "var(--success)",
    amber: "var(--warning)",
    rose: "var(--danger)",
};

const METER = { emerald: "var(--grad-success)", amber: "var(--grad-warning)", rose: "var(--grad-danger)" };

/** Compact KPI tile: label, big number, supporting line, optional icon and progress meter. */
export default function StatCard({ label, value, sub, icon: Icon, color = "cyan", meter, className = "" }) {
    const tone = TONES[color] ?? "";
    return (
        <div className={`card kpi ${tone} p-4 sm:p-5 h-full ${className}`}>
            <div className="flex items-start justify-between gap-3">
                <p className="text-[13px] font-medium text-[var(--text-secondary)]">{label}</p>
                {Icon && (
                    <span className={`icon-tile ${tone}`} style={{ width: 32, height: 32 }}>
                        <Icon size={16} />
                    </span>
                )}
            </div>
            <p className="stat-number text-[26px] mt-1" style={{ color: VALUE_COLOR[color] || "var(--text-primary)" }}>
                {value}
            </p>
            {typeof meter === "number" && (
                <div className="progress-bar-track mt-3">
                    <div
                        className="progress-bar-fill"
                        style={{ width: `${Math.max(0, Math.min(100, meter))}%`, background: METER[color] || "var(--grad-brand)" }}
                    />
                </div>
            )}
            {sub && <p className="text-[12.5px] mt-2 text-[var(--text-muted)]">{sub}</p>}
        </div>
    );
}
