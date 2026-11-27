// Poor / borderline / good bands per parameter, matching classifySample():
// outside a limit = danger, within the borderline buffer of a limit = warning ("Review"), else success.
import { PH_MIN, PH_MAX, TDS_MAX_PPM, TURBIDITY_MAX_NTU } from "./whoKebsRule";

export const PARAMS = [
    { key: "pH", label: "pH", unit: "", digits: 2, limitText: `${PH_MIN}–${PH_MAX}` },
    { key: "TDS_ppm", label: "TDS", unit: "ppm", digits: 0, limitText: `≤ ${TDS_MAX_PPM} ppm` },
    { key: "Turbidity_NTU", label: "Turbidity", unit: "NTU", digits: 1, limitText: `≤ ${TURBIDITY_MAX_NTU} NTU` },
    { key: "Temperature_C", label: "Temperature", unit: "°C", digits: 1, limitText: "guide 10–35 °C" },
];

// Scale end grows with the data so a very high value still fits on the bar.
export function bandsFor(key, maxSeen = 0) {
    switch (key) {
        case "pH":
            return { min: 0, max: 14, bands: [[0, PH_MIN, "danger"], [PH_MIN, PH_MIN + 0.3, "warning"], [PH_MIN + 0.3, PH_MAX - 0.3, "success"], [PH_MAX - 0.3, PH_MAX, "warning"], [PH_MAX, 14, "danger"]] };
        case "TDS_ppm": {
            const max = Math.max(1500, Math.ceil((maxSeen * 1.1) / 100) * 100);
            return { min: 0, max, bands: [[0, TDS_MAX_PPM - 100, "success"], [TDS_MAX_PPM - 100, TDS_MAX_PPM, "warning"], [TDS_MAX_PPM, max, "danger"]] };
        }
        case "Turbidity_NTU": {
            const max = Math.max(10, Math.ceil(maxSeen * 1.15));
            return { min: 0, max, bands: [[0, TURBIDITY_MAX_NTU - 1, "success"], [TURBIDITY_MAX_NTU - 1, TURBIDITY_MAX_NTU, "warning"], [TURBIDITY_MAX_NTU, max, "danger"]] };
        }
        case "Temperature_C":
        default: {
            const max = Math.max(50, Math.ceil(maxSeen * 1.1));
            return { min: 0, max, bands: [[0, 10, "warning"], [10, 35, "success"], [35, max, "warning"]] };
        }
    }
}

// Same limits as classifySample(): pH 6.5–8.5 inclusive, TDS ≤ 1000, turbidity ≤ 5.
function outOfLimit(key, v) {
    if (key === "pH") return v < PH_MIN || v > PH_MAX;
    if (key === "TDS_ppm") return v > TDS_MAX_PPM;
    if (key === "Turbidity_NTU") return v > TURBIDITY_MAX_NTU;
    return false;
}

export function toneOf(key, value) {
    if (value == null || !Number.isFinite(value)) return null;
    if (outOfLimit(key, value)) return "danger";
    const { bands } = bandsFor(key, value);
    // A value exactly on a limit is within it, so check the non-danger bands (edges inclusive).
    const hit = bands.find(([a, b, t]) => t !== "danger" && value >= a && value <= b);
    return hit ? hit[2] : "warning";
}

export const TONE_LABEL = { success: "Good", warning: "Borderline", danger: "Out of limit" };
