import AquaLogo from "./AquaLogo";
import { Upload, FolderOpen, Radio, LayoutDashboard, BarChart3, X, ShieldCheck, Home } from "lucide-react";

const groups = [
    {
        label: "Workspace",
        items: [
            { key: "welcome", label: "Home", icon: Home },
            { key: "home", label: "Overview", icon: LayoutDashboard },
            { key: "dashboard", label: "Analysis", icon: BarChart3, needsData: true },
        ],
    },
    {
        label: "Data",
        items: [
            { key: "upload", label: "Upload data", icon: Upload },
            { key: "files", label: "Files", icon: FolderOpen },
            { key: "live", label: "Live monitor", icon: Radio },
        ],
    },
];

export function Brand() {
    return (
        <div className="flex items-center gap-2.5">
            <AquaLogo size={32} />
            <div className="leading-tight">
                <p className="text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">AquaSense</p>
                <p className="text-[11px] text-[var(--text-muted)]">Water quality analytics</p>
            </div>
        </div>
    );
}

export default function Sidebar({ page, setPage, open, onClose, hasData }) {
    const nav = (
        <aside
            className="flex flex-col w-[248px] h-full sidebar-surface border-r border-[var(--border-card)]"
            aria-label="Main navigation"
        >
            <div className="flex items-center justify-between h-16 px-4 border-b border-[var(--border-subtle)]">
                <button type="button" onClick={() => setPage("welcome")} className="text-left" aria-label="AquaSense home">
                    <Brand />
                </button>
                <button type="button" onClick={onClose} className="icon-btn lg:hidden" aria-label="Close menu">
                    <X size={18} />
                </button>
            </div>

            <nav className="flex-1 px-3 pb-4 overflow-y-auto">
                {groups.map((g) => (
                    <div key={g.label}>
                        <p className="nav-group-label">{g.label}</p>
                        <div className="space-y-0.5">
                            {g.items.map(({ key, label, icon: Icon, needsData }) => {
                                const active = page === key;
                                return (
                                    <button
                                        key={key}
                                        type="button"
                                        onClick={() => setPage(key)}
                                        className={`nav-item ${active ? "active" : ""}`}
                                        aria-current={active ? "page" : undefined}
                                    >
                                        <Icon size={17} strokeWidth={2} />
                                        <span>{label}</span>
                                        {needsData && hasData && (
                                            <span className="nav-badge w-1.5 h-1.5 rounded-full bg-[var(--success)]" title="Dataset loaded" />
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                ))}
            </nav>

            <div className="m-3 p-3 rounded-[10px] bg-[var(--bg-secondary)] border border-[var(--border-card)]">
                <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[var(--text-primary)]">
                    <ShieldCheck size={15} className="text-[var(--success)]" />
                    WHO / KEBS limits
                </div>
                <dl className="mt-2 space-y-1 text-[12px] text-[var(--text-secondary)] tabular">
                    <div className="flex justify-between"><dt>pH</dt><dd className="font-medium text-[var(--text-primary)]">6.5 – 8.5</dd></div>
                    <div className="flex justify-between"><dt>TDS</dt><dd className="font-medium text-[var(--text-primary)]">≤ 1000 ppm</dd></div>
                    <div className="flex justify-between"><dt>Turbidity</dt><dd className="font-medium text-[var(--text-primary)]">≤ 5 NTU</dd></div>
                </dl>
            </div>
        </aside>
    );

    return (
        <>
            {/* Desktop */}
            <div className="hidden lg:flex flex-shrink-0">{nav}</div>

            {/* Mobile drawer */}
            {open && (
                <div className="lg:hidden fixed inset-0 z-[60]">
                    <div className="absolute inset-0 bg-black/40 animate-fade-in" onClick={onClose} />
                    <div className="absolute inset-y-0 left-0 shadow-[var(--shadow-pop)] animate-slide-in-left">{nav}</div>
                </div>
            )}
        </>
    );
}
