import { useState, useCallback, useRef } from "react";
import { uploadFile } from "../api";
import { UploadCloud, FileSpreadsheet, Loader2, AlertCircle, X, ArrowRight, Info, Brain, Check } from "lucide-react";

const ACCEPTED = ["csv", "xls", "xlsx"];
const VALID_TYPES = [
    "text/csv",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];

const COLUMNS = [
    { name: "pH", aliases: "pH", required: true },
    { name: "TDS", aliases: "TDS · tds_ppm · TDS (ppm)", required: true },
    { name: "Turbidity", aliases: "Turbidity · turbidity_ntu · Turbidity (NTU)", required: true },
    { name: "Temperature", aliases: "Temperature · temp_c", required: false },
];

function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function UploadPage({ onUploadComplete }) {
    const [isDragging, setIsDragging] = useState(false);
    const [file, setFile] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [runModel, setRunModel] = useState(false); // optional: also test with the hybrid ML model
    const inputRef = useRef(null);

    const validateAndSetFile = useCallback((f) => {
        setError(null);
        const ext = f.name.split(".").pop().toLowerCase();
        if (VALID_TYPES.includes(f.type) || ACCEPTED.includes(ext)) {
            setFile(f);
        } else {
            setError(`“${f.name}” isn’t a supported file. Please choose a .csv, .xls or .xlsx file.`);
            setFile(null);
        }
    }, []);

    const handleDrag = useCallback((e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.type === "dragenter" || e.type === "dragover") setIsDragging(true);
        else if (e.type === "dragleave") setIsDragging(false);
    }, []);

    const handleDrop = useCallback((e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
        if (e.dataTransfer.files && e.dataTransfer.files[0]) validateAndSetFile(e.dataTransfer.files[0]);
    }, [validateAndSetFile]);

    const handleChange = (e) => {
        if (e.target.files && e.target.files[0]) validateAndSetFile(e.target.files[0]);
        e.target.value = "";
    };

    const handleUpload = async () => {
        if (!file) return;
        setLoading(true);
        setError(null);
        try {
            const data = await uploadFile(file);
            onUploadComplete(data, file.name, { runModel });
        } catch (err) {
            setLoading(false);
            setError(err.response?.data?.error || err.message || "Upload failed. Please try again.");
        }
    };

    return (
        <div className="space-y-6">
            <div className="page-header">
                <div>
                    <span className="page-title-accent" aria-hidden="true" /><h2 className="section-title">Upload data</h2>
                    <p className="section-subtitle">Analyse a CSV or Excel file against WHO / KEBS drinking-water limits.</p>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[1.6fr_1fr] gap-6 items-start">
                <div className="card p-5 sm:p-6 animate-fade-in-up">
                    {!file ? (
                        <div
                            className={`drop-zone ${isDragging ? "drag-over" : ""}`}
                            onDragEnter={handleDrag}
                            onDragLeave={handleDrag}
                            onDragOver={handleDrag}
                            onDrop={handleDrop}
                            role="button"
                            tabIndex={0}
                            onClick={() => inputRef.current?.click()}
                            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
                            aria-label="Choose a file to upload"
                            style={{ cursor: "pointer" }}
                        >
                            <span className="icon-tile mx-auto" style={{ width: 48, height: 48, borderRadius: 12 }}>
                                <UploadCloud size={22} />
                            </span>
                            <p className="mt-4 text-[15px] font-semibold text-[var(--text-primary)]">
                                {isDragging ? "Drop to add file" : "Drag a file here, or click to browse"}
                            </p>
                            <p className="mt-1 text-[13px] text-[var(--text-muted)]">CSV, XLS or XLSX</p>
                            <span className="btn-secondary btn-sm mt-5 pointer-events-none">Browse files</span>
                            <input
                                ref={inputRef}
                                type="file"
                                accept=".csv,.xlsx,.xls"
                                className="hidden"
                                onChange={handleChange}
                            />
                        </div>
                    ) : (
                        <div className="animate-fade-in">
                            <p className="field-label">Selected file</p>
                            <div className="flex items-center gap-3 p-3 rounded-[10px] border border-[var(--border-card)] bg-[var(--bg-secondary)]">
                                <span className="icon-tile success"><FileSpreadsheet size={18} /></span>
                                <div className="min-w-0 flex-1">
                                    <p className="text-[14px] font-medium text-[var(--text-primary)] truncate">{file.name}</p>
                                    <p className="text-[12.5px] text-[var(--text-muted)]">{formatSize(file.size)}</p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setFile(null)}
                                    className="icon-btn"
                                    disabled={loading}
                                    aria-label="Remove file"
                                >
                                    <X size={16} />
                                </button>
                            </div>

                            {/* Optional: AquaSense hybrid ML model */}
                            <button
                                type="button"
                                role="checkbox"
                                aria-checked={runModel}
                                onClick={() => setRunModel((v) => !v)}
                                disabled={loading}
                                className={`mt-4 w-full text-left flex items-start gap-3 p-3.5 rounded-[12px] border transition-colors ${runModel ? "border-[var(--primary)] bg-[var(--primary-soft)]" : "border-[var(--border-card)] bg-[var(--bg-card)] hover:border-[var(--border-strong)]"}`}
                            >
                                <span className={`mt-0.5 w-5 h-5 rounded-[6px] flex items-center justify-center flex-shrink-0 border ${runModel ? "bg-[var(--primary)] border-[var(--primary)] text-white" : "border-[var(--border-strong)] bg-[var(--bg-card)]"}`}>
                                    {runModel && <Check size={13} strokeWidth={3} />}
                                </span>
                                <span className="flex-1 min-w-0">
                                    <span className="flex items-center gap-2 text-[14px] font-semibold text-[var(--text-primary)]">
                                        <Brain size={15} className="text-[var(--primary)]" /> Also test with the AquaSense hybrid model
                                        <span className="badge badge-primary">Optional</span>
                                    </span>
                                    <span className="block text-[12.5px] text-[var(--text-secondary)] mt-1 leading-relaxed">
                                        Machine-learning ensemble (Random Forest + XGBoost + ExtraTrees) that sorts each reading into six problem types and explains
                                        which sensor drove it (SHAP). Runs in your browser in a few seconds. You can also run it later from the Analysis page.
                                    </span>
                                </span>
                            </button>

                            {loading && (
                                <div className="mt-4">
                                    <div className="progress-bar-track"><div className="progress-bar-fill" style={{ width: "70%" }} /></div>
                                    <p className="text-[12.5px] text-[var(--text-muted)] mt-2">Reading file and classifying samples…</p>
                                </div>
                            )}

                            <div className="mt-5 flex flex-wrap justify-end gap-2">
                                <button type="button" onClick={() => setFile(null)} className="btn-secondary" disabled={loading}>
                                    Cancel
                                </button>
                                <button type="button" onClick={handleUpload} className="btn-primary min-w-[150px]" disabled={loading}>
                                    {loading ? <Loader2 size={16} className="animate-spin" /> : null}
                                    {loading ? "Analysing…" : runModel ? "Analyse + run model" : "Analyse data"}
                                    {!loading && <ArrowRight size={16} />}
                                </button>
                            </div>
                        </div>
                    )}

                    {error && (
                        <div className="callout danger mt-4 animate-fade-in" role="alert">
                            <AlertCircle size={18} className="text-[var(--danger)] flex-shrink-0 mt-0.5" />
                            <p className="text-[var(--text-primary)]">{error}</p>
                        </div>
                    )}
                </div>

                <aside className="card p-5 animate-fade-in-up stagger-2">
                    <div className="flex items-center gap-2">
                        <Info size={16} className="text-[var(--primary)]" />
                        <h3 className="card-title">File format</h3>
                    </div>
                    <p className="text-[13px] text-[var(--text-secondary)] mt-2">
                        The first row should contain column headers. Names are matched case-insensitively.
                    </p>
                    <ul className="mt-4 divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
                        {COLUMNS.map((c) => (
                            <li key={c.name} className="py-2.5 flex items-start justify-between gap-3">
                                <div>
                                    <p className="text-[13.5px] font-medium text-[var(--text-primary)]">{c.name}</p>
                                    <p className="text-[12px] text-[var(--text-muted)] mt-0.5">{c.aliases}</p>
                                </div>
                                <span className={`badge ${c.required ? "badge-primary" : "badge-neutral"}`}>
                                    {c.required ? "Required" : "Optional"}
                                </span>
                            </li>
                        ))}
                    </ul>
                    <p className="text-[12.5px] text-[var(--text-muted)] mt-3">
                        Tip: add a <span className="kbd">Sample</span> column to group repeated readings by sample.
                    </p>
                </aside>
            </div>
        </div>
    );
}
