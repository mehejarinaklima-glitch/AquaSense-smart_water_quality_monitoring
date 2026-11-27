import { Upload, Radio, FolderOpen, ArrowRight, FileSpreadsheet, Gauge, FileDown, BarChart3, CheckCircle2, ShieldCheck } from "lucide-react";

const LIMITS = [
    { param: "pH", range: "6.5 – 8.5", note: "Acidity / alkalinity", buffer: "± 0.3 flagged for review" },
    { param: "Total dissolved solids", range: "≤ 1000 ppm", note: "Mineral & salt content", buffer: "within 100 ppm flagged" },
    { param: "Turbidity", range: "≤ 5 NTU", note: "Cloudiness / suspended particles", buffer: "within 1 NTU flagged" },
];

export default function LandingPage({ setPage, activeFileName }) {
    return (
        <div className="space-y-8">
            {/* Welcome */}
            <section className="hero-gradient animate-fade-in-up">
                <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_1fr] gap-8 p-6 sm:p-8 lg:p-10 pb-12 sm:pb-14">
                    <div>
                        <span className="hero-chip"><ShieldCheck size={13} /> WHO / KEBS drinking-water screening</span>
                        <h2 className="mt-5 text-[28px] sm:text-[38px] font-semibold tracking-tight leading-[1.12] text-white">
                            Know if your water is safe —<br className="hidden sm:block" />
                            <span className="text-[#a5f3fc]"> in seconds, not spreadsheets.</span>
                        </h2>
                        <p className="mt-4 text-[15.5px] text-[#d6e9f5] max-w-xl leading-relaxed">
                            Upload lab or field measurements, or stream from a USB sensor. AquaSense checks every reading
                            for pH, TDS and turbidity against drinking-water limits and tells you what needs attention.
                        </p>
                        <div className="mt-7 flex flex-wrap gap-3">
                            <button type="button" onClick={() => setPage("upload")} className="btn-light">
                                <Upload size={17} />
                                Upload a dataset
                            </button>
                            <button type="button" onClick={() => setPage("live")} className="btn-outline-light">
                                <Radio size={17} />
                                Connect a sensor
                            </button>
                        </div>
                        {activeFileName && (
                            <button
                                type="button"
                                onClick={() => setPage("dashboard")}
                                className="mt-5 inline-flex items-center gap-2 text-[13.5px] font-medium text-[#a5f3fc] hover:text-white"
                            >
                                <FileSpreadsheet size={15} />
                                Continue with “{activeFileName}”
                                <ArrowRight size={14} />
                            </button>
                        )}
                        <dl className="mt-8 grid grid-cols-3 gap-4 max-w-md">
                            {[["3", "parameters checked"], ["2", "standards applied"], ["USB", "live sensor input"]].map(([v, l]) => (
                                <div key={l}>
                                    <dt className="text-[22px] font-semibold text-white tabular">{v}</dt>
                                    <dd className="text-[12px] text-[#b9d6ea]">{l}</dd>
                                </div>
                            ))}
                        </dl>
                    </div>

                    {/* Preview panel */}
                    <div className="hidden lg:flex flex-col justify-center gap-3">
                        <p className="text-[11.5px] font-semibold uppercase tracking-[.08em] text-[#b9d6ea]">Example result</p>
                        <div className="hero-glass p-4">
                            <div className="flex items-center justify-between">
                                <span className="text-[13px] font-medium text-[#d6e9f5]">Compliance</span>
                                <span className="hero-chip" style={{ height: 22, color: "#a7f3d0" }}>● Good</span>
                            </div>
                            <p className="stat-number text-[34px] mt-1 text-white">86.4%</p>
                            <div className="stack-bar mt-3" style={{ background: "rgba(255,255,255,.15)" }}>
                                <div style={{ width: "86%", background: "linear-gradient(90deg,#34d399,#2dd4bf)" }} />
                                <div style={{ width: "8%", background: "#fbbf24" }} />
                                <div style={{ width: "6%", background: "#fb7185" }} />
                            </div>
                            <p className="text-[12px] text-[#b9d6ea] mt-2">1,240 readings · 42 samples</p>
                        </div>
                        <div className="grid grid-cols-3 gap-3">
                            {[["pH", "7.2", "#a7f3d0"], ["TDS", "412", "#a7f3d0"], ["NTU", "6.1", "#fecdd3"]].map(([k, v, c]) => (
                                <div key={k} className="hero-glass p-3">
                                    <p className="text-[11.5px] text-[#b9d6ea]">{k}</p>
                                    <p className="stat-number text-[19px] mt-0.5" style={{ color: c }}>{v}</p>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </section>

            {/* Quick actions */}
            <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <ActionCard
                    icon={Upload}
                    title="Upload data"
                    desc="CSV, XLS or XLSX. Columns for pH, TDS and turbidity are detected automatically."
                    cta="Choose a file"
                    onClick={() => setPage("upload")}
                />
                <ActionCard
                    icon={Radio}
                    title="Live monitor"
                    desc="Stream from an ESP32 / Arduino over USB. Each session is saved as a CSV."
                    cta="Open monitor"
                    onClick={() => setPage("live")}
                />
                <ActionCard
                    icon={FolderOpen}
                    title="Files"
                    desc="Reopen previous uploads and recorded sessions, download or delete them."
                    cta="Browse files"
                    onClick={() => setPage("files")}
                />
            </section>

            <section className="grid grid-cols-1 lg:grid-cols-[1fr_1.2fr] gap-4">
                {/* How it works */}
                <div className="card p-5 sm:p-6">
                    <h3 className="card-title">How it works</h3>
                    <p className="card-subtitle">Three steps from raw readings to a shareable report.</p>
                    <ol className="mt-5 space-y-5">
                        <Step n={1} icon={FileSpreadsheet} title="Bring your data" desc="Upload a file or record a live USB session." />
                        <Step n={2} icon={Gauge} title="Automatic screening" desc="Every reading is classified as Safe, Review or Concern." />
                        <Step n={3} icon={FileDown} title="Review & export" desc="Explore charts, filter samples and export a CSV report." />
                    </ol>
                </div>

                {/* Standards */}
                <div className="card p-5 sm:p-6">
                    <div className="card-header">
                        <div>
                            <h3 className="card-title">Screening limits</h3>
                            <p className="card-subtitle">WHO guidelines and KEBS KS 459-1 drinking-water standard.</p>
                        </div>
                        <BarChart3 size={18} className="text-[var(--text-muted)]" />
                    </div>
                    <div className="table-wrap">
                        <table className="data-table">
                            <thead>
                                <tr><th>Parameter</th><th>Safe range</th><th className="hidden sm:table-cell">Review band</th></tr>
                            </thead>
                            <tbody>
                                {LIMITS.map((l) => (
                                    <tr key={l.param}>
                                        <td>
                                            <div className="text-[var(--text-primary)] font-medium">{l.param}</div>
                                            <div className="text-[12px] text-[var(--text-muted)] font-normal">{l.note}</div>
                                        </td>
                                        <td className="text-[var(--text-primary)] font-semibold">{l.range}</td>
                                        <td className="hidden sm:table-cell">{l.buffer}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <ul className="mt-4 grid sm:grid-cols-3 gap-2 text-[12.5px]">
                        <li className="flex items-center gap-2"><span className="badge badge-safe"><span className="dot" />Safe</span><span className="text-[var(--text-muted)]">all in range</span></li>
                        <li className="flex items-center gap-2"><span className="badge badge-review"><span className="dot" />Review</span><span className="text-[var(--text-muted)]">near a limit</span></li>
                        <li className="flex items-center gap-2"><span className="badge badge-danger"><span className="dot" />Concern</span><span className="text-[var(--text-muted)]">out of range</span></li>
                    </ul>
                </div>
            </section>

            <footer className="pt-2 pb-4 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-[var(--text-muted)]">
                <span className="inline-flex items-center gap-1.5"><CheckCircle2 size={14} /> Screening tool — confirm critical results with an accredited lab.</span>
                <span>AquaSense v1.0</span>
            </footer>
        </div>
    );
}

function ActionCard({ icon: Icon, title, desc, cta, onClick }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="glass-card group p-5 text-left flex flex-col h-full focus-visible:outline-2"
        >
            <span className="icon-tile"><Icon size={18} /></span>
            <h3 className="mt-4 text-[15px] font-semibold text-[var(--text-primary)]">{title}</h3>
            <p className="mt-1 text-[13.5px] text-[var(--text-secondary)] leading-relaxed flex-1">{desc}</p>
            <span className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--primary)]">
                {cta}
                <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
            </span>
        </button>
    );
}

function Step({ n, icon: Icon, title, desc }) {
    return (
        <li className="flex gap-4">
            <div className="relative flex flex-col items-center">
                <span className="flex items-center justify-center w-8 h-8 rounded-full brand-mark text-[13px] font-semibold">
                    {n}
                </span>
            </div>
            <div className="pt-0.5">
                <p className="flex items-center gap-2 text-[14px] font-semibold text-[var(--text-primary)]">
                    <Icon size={15} className="text-[var(--text-muted)]" />
                    {title}
                </p>
                <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">{desc}</p>
            </div>
        </li>
    );
}
