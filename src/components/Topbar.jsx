import { Menu, Sun, Moon, FileSpreadsheet, Upload, ChevronRight, Home } from "lucide-react";

export default function Topbar({ page, meta, theme, toggleTheme, onMenu, activeFileName, setPage }) {
    return (
        <header className="sticky top-0 z-40 flex-shrink-0 h-16 topbar-surface border-b border-[var(--border-card)]">
            <div className="h-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 flex items-center gap-3">
                <button type="button" onClick={onMenu} className="icon-btn lg:hidden -ml-2" aria-label="Open menu">
                    <Menu size={20} />
                </button>

                <button type="button" onClick={() => setPage("welcome")} className="icon-btn bordered" aria-label="Home" title="Home">
                    <Home size={17} />
                </button>

                <div className="min-w-0 flex-1">
                    <nav className="flex items-center gap-1.5 text-[13.5px] min-w-0" aria-label="Breadcrumb">
                        <button type="button" onClick={() => setPage("home")} className="text-[var(--text-muted)] hover:text-[var(--text-primary)] hidden sm:inline">
                            AquaSense
                        </button>
                        <ChevronRight size={14} className="text-[var(--text-muted)] hidden sm:inline" />
                        <span className="font-semibold text-[var(--text-primary)] truncate">{meta.title}</span>
                    </nav>
                </div>

                {activeFileName && page !== "dashboard" && (
                    <button
                        type="button"
                        onClick={() => setPage("dashboard")}
                        className="hidden md:inline-flex items-center gap-2 h-8 max-w-[240px] px-3 rounded-full border border-[var(--border-card)] bg-[var(--bg-secondary)] text-[12.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                        title="Open current analysis"
                    >
                        <FileSpreadsheet size={14} className="text-[var(--primary)] flex-shrink-0" />
                        <span className="truncate">{activeFileName}</span>
                    </button>
                )}

                {page !== "upload" && (
                    <button type="button" onClick={() => setPage("upload")} className="btn-primary btn-sm hidden sm:inline-flex">
                        <Upload size={15} />
                        Upload data
                    </button>
                )}

                <button
                    type="button"
                    onClick={toggleTheme}
                    className="icon-btn bordered"
                    aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
                    title={theme === "dark" ? "Light theme" : "Dark theme"}
                >
                    {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
                </button>
            </div>
        </header>
    );
}
