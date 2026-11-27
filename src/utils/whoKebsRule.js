// WHO / Kenya Bureau of Standards (KS 459-1:2007) thresholds
export const PH_MIN = 6.5;
export const PH_MAX = 8.5;
export const TDS_MAX_PPM = 1000;
export const TURBIDITY_MAX_NTU = 5;

// how close to a boundary counts as "borderline" (used for Review Required)
const BORDERLINE_BUFFER = {
    pH: 0.3,
    TDS_ppm: 100,
    Turbidity_NTU: 1,
};

function paramStatus(name, value, min, max) {
    const withinRange = value >= min && value <= max;
    let distanceToNearestLimit;

    if (withinRange) {
        distanceToNearestLimit = Math.min(value - min, max - value);
    } else {
        distanceToNearestLimit = value < min ? min - value : value - max;
    }

    return { name, value, withinRange, distanceToNearestLimit };
}

export function classifySample({ pH, TDS_ppm, Turbidity_NTU, Temperature_C }) {
    const phStatus = paramStatus("pH", pH, PH_MIN, PH_MAX);
    const tdsStatus = paramStatus("TDS_ppm", TDS_ppm, -Infinity, TDS_MAX_PPM);
    const turbStatus = paramStatus("Turbidity_NTU", Turbidity_NTU, -Infinity, TURBIDITY_MAX_NTU);

    const allWithinRange = phStatus.withinRange && tdsStatus.withinRange && turbStatus.withinRange;
    const label = allWithinRange ? "Safe" : "Unsafe";

    // Rank parameters by how strongly they push the decision (largest distance
    // from the limit they violate, or smallest safety margin if all are fine)
    const contributions = [phStatus, tdsStatus, turbStatus]
        .map((s) => ({
            parameter: s.name,
            value: s.value,
            withinRange: s.withinRange,
            margin: Number(s.distanceToNearestLimit.toFixed(3)),
        }))
        .sort((a, b) => (a.withinRange === b.withinRange ? a.margin - b.margin : a.withinRange ? 1 : -1));

    // Concern status: three-state dashboard logic on top of the binary label
    let concernStatus;
    const violatedParams = [phStatus, tdsStatus, turbStatus].filter((s) => !s.withinRange);
    const borderlineParams = [phStatus, tdsStatus, turbStatus].filter((s) => {
        const buffer = BORDERLINE_BUFFER[s.name];
        return s.withinRange && s.distanceToNearestLimit <= buffer;
    });

    if (violatedParams.length >= 2) {
        concernStatus = "Higher Screening Concern";
    } else if (violatedParams.length === 1) {
        concernStatus = "Review Required";
    } else if (borderlineParams.length > 0) {
        concernStatus = "Review Required";
    } else {
        concernStatus = "Lower Screening Concern";
    }

    return {
        label,
        concernStatus,
        contributions,
        measurements: { pH, TDS_ppm, Turbidity_NTU, Temperature_C },
    };
}