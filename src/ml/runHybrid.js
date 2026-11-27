// Runs the AquaSense hybrid model on a dataset in a background worker.
const MODEL_URL = `${import.meta.env.BASE_URL || "/"}models/hybrid_model.json`;
export const MODEL_CARD_URL = `${import.meta.env.BASE_URL || "/"}models/model_card.json`;

// Same colours as the notebook's figures, one per problem type.
export const CLASS_COLORS = {
    Acidic: "#f47230",
    Alkaline: "#7b61ff",
    "High TDS": "#f2a600",
    "Multiple Issues": "#c2410c",
    Normal: "#00b894",
    Turbid: "#257de0",
};

/**
 * @param rows dataset rows from AquaSense ({ sampleId, timestamp, measurements })
 * @param onProgress ({ stage, pct }) => void
 * @returns {{ promise: Promise<object>, cancel: () => void }}
 */
export function runHybridModel(rows, onProgress) {
    const worker = new Worker(new URL("./mlWorker.js", import.meta.url), { type: "module" });
    const readings = rows
        .filter((r) => r.measurements && Number.isFinite(r.measurements.pH) && Number.isFinite(r.measurements.TDS_ppm) && Number.isFinite(r.measurements.Turbidity_NTU))
        .map((r, i) => ({
            sampleId: r.sampleId ?? `Reading-${i + 1}`,
            timestamp: r.timestamp || null,
            m: {
                pH: r.measurements.pH,
                TDS_ppm: r.measurements.TDS_ppm,
                Turbidity_NTU: r.measurements.Turbidity_NTU,
                Temperature_C: r.measurements.Temperature_C ?? null,
            },
        }));
    let cancel;
    const promise = new Promise((resolve, reject) => {
        if (!readings.length) { reject(new Error("This dataset has no readings with pH, TDS and turbidity.")); return; }
        worker.onmessage = (e) => {
            const d = e.data;
            if (d.type === "progress") onProgress?.(d);
            else if (d.type === "done") { worker.terminate(); resolve(d.result); }
            else if (d.type === "error") { worker.terminate(); reject(new Error(d.message)); }
        };
        worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message || "The model could not run in this browser.")); };
        worker.postMessage({ readings, modelUrl: new URL(MODEL_URL, window.location.href).href, shapRows: 90, shapPermutations: 2 });
        cancel = () => { worker.terminate(); reject(Object.assign(new Error("Cancelled"), { cancelled: true })); };
    });
    return { promise, cancel: () => cancel?.() };
}
