import { useState, useEffect, useMemo } from "react";
import { getFiles, deleteFile, triggerDownload } from "../api";
import { FolderOpen, FileText, Activity, Trash2, Download, Search, Upload, ArrowRight } from "lucide-react";

const FILTERS = [
    { key: "all", label: "All" },
    { key: "upload", label: "Uploads" },
    { key: "session", label: "USB sessions" },
];

function rate(file) {
    return file.sampleCount > 0 ? Math.round((file.safeCount / file.sampleCount) * 100) : 0;
}

export default function FileManagerPage({ onSelectFile, setPage }) {
    const [files, setFiles] = useState([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState("");
    const [filter, setFilter] = useState("all");
    const [deleteConfirm, setDeleteConfirm] = useState(null);

    useEffect(() => {
        (async () => {
            try {
                const data = await getFiles();
                setFiles(data.files || []);
            } catch (err) {
                console.error(err);
            } finally {
                setLoading(false);
            }
        })();
    }, []);

    const handleDelete = async (id) => {
        try {
            await deleteFile(id);
            setFiles((prev) => prev.filter((f) => f.id !== id));
            setDeleteConfirm(null);
        } catch (err) {
            console.error("Failed to delete", err);
        }
    };

    const visible = useMemo(() => {
        const term = searchTerm.toLowerCase();
        return files
            .filter((f) => filter === "all" || f.type === filter)
            .filter((f) => (f.originalName || "").toLowerCase().includes(term) || (f.id || "").toLowerCase().includes(term))
            .sort((a, b) => new Date(b.uploadedAt || b.startedAt) - new Date(a.uploadedAt || a.startedAt));
    }, [files, filter, searchTerm]);

    const counts = useMemo(() => ({
        all: files.length,
        upload: files.filter((f) => f.type === "upload").length,
        session: files.filter((f) => f.type === "session").length,
    }), [files]);

    return (
        <div className="space-y-6">
            <div className="page-header">
                <div>
                    <span className="page-title-accent" aria-hidden="true" /><h2 className="section-title">Files</h2>
                    <p className="section-subtitle">Uploaded datasets and recorded USB sessions, newest first.</p>
                </div>
                <button type="button" className="btn-primary" onClick={() => setPage?.("upload")}>
                    <Upload size={16} /> Upload data
                </button>
            </div>

            <div className="card">
                {/* Toolbar */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 border-b border-[var(--border-card)]">
                    <div className="segmented" role="tablist" aria-label="Filter files">
                        {FILTERS.map((f) => (
                            <button
                                key={f.key}
                                type="button"
                                role="tab"
                                aria-selected={filter === f.key}
                                className={filter === f.key ? "active" : ""}
                                onClick={() => setFilter(f.key)}
                            >
                                {f.label}
                                <span className="text-[11px] text-[var(--text-muted)] tabular">{counts[f.key]}</span>
                            </button>
                        ))}
                    </div>
                    <div className="relative sm:w-72">
                        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] pointer-events-none" />
                        <input
                            type="search"
                            placeholder="Search by name or ID"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="input-field"
                            style={{ paddingLeft: 34 }}
                            aria-label="Search files"
                        />
                    </div>
                </div>

                {loading ? (
                    <div className="p-4 space-y-3">
                        {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-12" />)}
                    </div>
                ) : files.length === 0 ? (
                    <EmptyState
                        title="No files yet"
                        desc="Upload a dataset or record a live session — it will appear here."
                        action={<button type="button" className="btn-primary" onClick={() => setPage?.("upload")}><Upload size={16} /> Upload data</button>}
                    />
                ) : visible.length === 0 ? (
                    <EmptyState title="No matching files" desc="Try a different search term or filter." />
                ) : (
                    <div className="overflow-x-auto">
                        <table className="data-table">
                            <thead>
                                <tr>
                                    <th>Name</th>
                                    <th className="hidden md:table-cell">Date</th>
                                    <th className="num hidden sm:table-cell">Samples</th>
                                    <th className="hidden sm:table-cell" style={{ width: 200 }}>Compliance</th>
                                    <th className="num"><span className="sr-only">Actions</span></th>
                                </tr>
                            </thead>
                            <tbody>
                                {visible.map((file) => {
                                    const isSession = file.type === "session";
                                    const r = rate(file);
                                    const total = file.sampleCount || 0;
                                    const review = file.summary?.reviewRequired || 0;
                                    return (
                                        <tr key={file.id}>
                                            <td style={{ whiteSpace: "normal" }}>
                                                <button
                                                    type="button"
                                                    onClick={() => onSelectFile(file.id, file.originalName)}
                                                    className="flex items-center gap-3 text-left group"
                                                >
                                                    <span className={`icon-tile ${isSession ? "neutral" : ""}`} style={{ width: 32, height: 32 }}>
                                                        {isSession ? <Activity size={15} /> : <FileText size={15} />}
                                                    </span>
                                                    <span className="min-w-0">
                                                        <span className="block font-medium text-[var(--text-primary)] group-hover:text-[var(--primary)] truncate max-w-[260px]" title={file.originalName}>
                                                            {file.originalName}
                                                        </span>
                                                        <span className="block text-[12px] text-[var(--text-muted)] font-normal">
                                                            {isSession ? "USB session" : "Upload"}<span className="sm:hidden"> · {total.toLocaleString()} samples</span>
                                                            <span className="md:hidden"> · {new Date(file.uploadedAt || file.startedAt).toLocaleDateString()}</span>
                                                        </span>
                                                    </span>
                                                </button>
                                            </td>
                                            <td className="hidden md:table-cell">
                                                {new Date(file.uploadedAt || file.startedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
                                            </td>
                                            <td className="num hidden sm:table-cell text-[var(--text-primary)]">{total.toLocaleString()}</td>
                                            <td className="hidden sm:table-cell">
                                                <div className="flex items-center gap-3">
                                                    <div className="stack-bar flex-1" style={{ height: 6 }}>
                                                        {total > 0 && (
                                                            <>
                                                                <div style={{ width: `${(file.safeCount / total) * 100}%`, background: "var(--success)" }} />
                                                                {review > 0 && <div style={{ width: `${(review / total) * 100}%`, background: "var(--accent-amber)" }} />}
                                                                <div style={{ width: `${(file.unsafeCount / total) * 100}%`, background: "var(--danger)" }} />
                                                            </>
                                                        )}
                                                    </div>
                                                    <span className={`w-10 text-right font-semibold ${r >= 90 ? "text-success" : r >= 70 ? "text-warning" : "text-danger"}`}>{r}%</span>
                                                </div>
                                            </td>
                                            <td className="num">
                                                {deleteConfirm === file.id ? (
                                                    <div className="inline-flex items-center gap-1.5 animate-fade-in">
                                                        <span className="text-[12px] text-[var(--text-secondary)] mr-1">Delete?</span>
                                                        <button type="button" className="btn-danger btn-sm" onClick={() => handleDelete(file.id)}>Delete</button>
                                                        <button type="button" className="btn-ghost btn-sm" onClick={() => setDeleteConfirm(null)}>Cancel</button>
                                                    </div>
                                                ) : (
                                                    <div className="inline-flex items-center gap-1">
                                                        <button type="button" className="btn-secondary btn-sm hidden sm:inline-flex" onClick={() => onSelectFile(file.id, file.originalName)}>
                                                            Open <ArrowRight size={14} />
                                                        </button>
                                                        <button type="button" className="icon-btn" onClick={() => triggerDownload(file.id)} title="Download CSV" aria-label="Download CSV">
                                                            <Download size={16} />
                                                        </button>
                                                        <button type="button" className="icon-btn danger" onClick={() => setDeleteConfirm(file.id)} title="Delete" aria-label="Delete file">
                                                            <Trash2 size={16} />
                                                        </button>
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}

function EmptyState({ title, desc, action }) {
    return (
        <div className="flex flex-col items-center justify-center text-center py-16 px-6">
            <span className="icon-tile neutral" style={{ width: 48, height: 48, borderRadius: 12 }}>
                <FolderOpen size={22} />
            </span>
            <p className="mt-4 text-[15px] font-semibold text-[var(--text-primary)]">{title}</p>
            <p className="mt-1 text-[13.5px] text-[var(--text-muted)] max-w-sm">{desc}</p>
            {action && <div className="mt-5">{action}</div>}
        </div>
    );
}
