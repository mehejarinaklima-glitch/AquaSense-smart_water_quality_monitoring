// AquaSense hybrid model — browser inference engine (pure JavaScript, no server).
//
// Mirrors shapwater.ipynb:
//   features = pH, TDS_ppm, turbidity_NTU, temp_C + pH_lo, pH_hi, pH_margin, logTDS_margin, logTurb_margin, n_viol
//   model    = StackingClassifier([RandomForest, XGBoost, ExtraTrees], final = LogisticRegression, stack_method = predict_proba)
//
// The fitted model is exported from Python to /models/hybrid_model.json and verified against
// scikit-learn's predict_proba on every training reading (see ml/verify_js_port.mjs).

const f32 = Math.fround;

/** Builds the 10 model features for one reading. Returns { x, issues }. */
export function buildFeatures(m, model) {
    const { pH_low, pH_high, tds_max, turb_max } = model.limits;
    const issues = [];
    const pH = Number(m.pH);
    let tds = Number(m.TDS_ppm);
    let turb = Number(m.Turbidity_NTU);
    let temp = m.Temperature_C == null || m.Temperature_C === "" ? NaN : Number(m.Temperature_C);
    if (!Number.isFinite(temp)) { temp = model.train_median.temp_C; issues.push("temp-missing"); }
    // log() needs values above zero (the training data had none at 0)
    if (!(tds > 0)) { tds = 0.01; issues.push("tds-zero"); }
    if (!(turb > 0)) { turb = 0.01; issues.push("turb-zero"); }
    const pH_lo = pH - pH_low;
    const pH_hi = pH_high - pH;
    const pH_margin = Math.min(pH_lo, pH_hi);
    const logTDS = Math.log(tds_max) - Math.log(tds);
    const logTurb = Math.log(turb_max) - Math.log(turb);
    const n_viol = (pH_margin < 0 ? 1 : 0) + (logTDS < 0 ? 1 : 0) + (logTurb < 0 ? 1 : 0);
    return { x: [pH, tds, turb, temp, pH_lo, pH_hi, pH_margin, logTDS, logTurb, n_viol], issues };
}

/** The notebook's rule label (used to label training samples), for comparison with the model. */
export function ruleLabel(pH, tds, turb, limits) {
    const acid = pH < limits.pH_low, alk = pH > limits.pH_high, hi = tds > limits.tds_max, tu = turb > limits.turb_max;
    const n = +acid + +alk + +hi + +tu;
    if (n === 0) return "Normal";
    if (n > 1) return "Multiple Issues";
    return acid ? "Acidic" : alk ? "Alkaline" : hi ? "High TDS" : "Turbid";
}

/* ---------- compile exported trees into flat typed arrays (fast traversal) ---------- */

function compileForest(trees, K) {
    return trees.map((t) => {
        const n = t.f.length;
        const feat = Int8Array.from(t.f);
        const thr = Float64Array.from(t.t);
        const left = Int32Array.from(t.l);
        const right = Int32Array.from(t.r);
        const leaf = new Float32Array(n * K);
        for (let i = 0; i < n; i++) {
            const v = t.v[i];
            if (v === null || v === undefined) continue;
            if (typeof v === "number") leaf[i * K + v] = 1;
            else for (let k = 0; k < K; k++) leaf[i * K + k] = v[k];
        }
        return { feat, thr, left, right, leaf };
    });
}

function compileXgb(trees) {
    return trees.map((t) => ({
        feat: Int8Array.from(t.f),
        thr: Float32Array.from(t.t), // XGBoost stores split values as float32
        left: Int32Array.from(t.l),
        right: Int32Array.from(t.r),
        leaf: Float64Array.from(t.v.map((v) => (v == null ? 0 : v))),
    }));
}

export function compileModel(json) {
    const K = json.classes.length;
    return {
        ...json,
        K,
        rfC: compileForest(json.rf, K),
        etC: compileForest(json.et, K),
        xgbC: compileXgb(json.xgb.trees),
    };
}

/* ---------- prediction ---------- */

const softmaxInto = (z, out) => {
    let mx = -Infinity;
    for (let k = 0; k < z.length; k++) if (z[k] > mx) mx = z[k];
    let s = 0;
    for (let k = 0; k < z.length; k++) { out[k] = Math.exp(z[k] - mx); s += out[k]; }
    for (let k = 0; k < z.length; k++) out[k] /= s;
    return out;
};

// scikit-learn trees: X is cast to float32, then compared with the float64 threshold (x <= t → left)
function forestProba(forest, xs, K, out, offset) {
    for (let k = 0; k < K; k++) out[offset + k] = 0;
    for (let t = 0; t < forest.length; t++) {
        const { feat, thr, left, right, leaf } = forest[t];
        let i = 0;
        while (feat[i] !== -1) i = xs[feat[i]] <= thr[i] ? left[i] : right[i];
        const base = i * K;
        for (let k = 0; k < K; k++) out[offset + k] += leaf[base + k];
    }
    for (let k = 0; k < K; k++) out[offset + k] /= forest.length;
}

// XGBoost: float32 comparison (x < split → "yes" branch), one tree per class per round, softmax
function xgbProba(trees, xs, K, out, offset, margin) {
    for (let k = 0; k < K; k++) margin[k] = 0;
    for (let t = 0; t < trees.length; t++) {
        const { feat, thr, left, right, leaf } = trees[t];
        let i = 0;
        while (feat[i] !== -1) i = xs[feat[i]] < thr[i] ? left[i] : right[i];
        margin[t % K] += leaf[i];
    }
    const p = softmaxInto(margin, new Float64Array(K));
    for (let k = 0; k < K; k++) out[offset + k] = p[k];
}

/** predict_proba for one feature vector x (length 10). Returns Float64Array(K). */
export function predictProba(model, x, scratch) {
    const K = model.K;
    const s = scratch || makeScratch(model);
    for (let j = 0; j < x.length; j++) s.xs[j] = f32(x[j]);
    // StackingClassifier: [rf proba, xgb proba, et proba] → logistic regression
    forestProba(model.rfC, s.xs, K, s.stack, 0);
    xgbProba(model.xgbC, s.xs, K, s.stack, K, s.margin);
    forestProba(model.etC, s.xs, K, s.stack, 2 * K);
    const { coef, intercept } = model.lr;
    for (let k = 0; k < K; k++) {
        let z = intercept[k];
        const c = coef[k];
        for (let j = 0; j < s.stack.length; j++) z += c[j] * s.stack[j];
        s.z[k] = z;
    }
    return softmaxInto(s.z, new Float64Array(K));
}

export function makeScratch(model) {
    const K = model.K;
    return { xs: new Float32Array(model.features.length), stack: new Float64Array(3 * K), margin: new Float64Array(K), z: new Float64Array(K) };
}

/* ---------- Permutation SHAP (same idea as shap.PermutationExplainer + Independent masker) ---------- */

/**
 * SHAP values of every feature for every class, for one reading.
 * value(S) = mean over the background rows of predict_proba(x with features outside S taken from the background).
 * Each permutation is walked forwards and backwards (antithetic), like the shap package.
 */
export function shapForReading(model, x, background, { permutations = 2, rng = Math.random, scratch } = {}) {
    const M = x.length, K = model.K;
    const s = scratch || makeScratch(model);
    const phi = Array.from({ length: M }, () => new Float64Array(K));
    const masked = background.map((b) => b.slice());
    const value = () => {
        const acc = new Float64Array(K);
        for (const row of masked) {
            const p = predictProba(model, row, s);
            for (let k = 0; k < K; k++) acc[k] += p[k];
        }
        for (let k = 0; k < K; k++) acc[k] /= masked.length;
        return acc;
    };
    let runs = 0;
    let base = null; // value with every feature masked = the model's average output on the background
    for (let r = 0; r < permutations; r++) {
        const order = Array.from({ length: M }, (_, j) => j);
        for (let j = M - 1; j > 0; j--) { const q = Math.floor(rng() * (j + 1)); [order[j], order[q]] = [order[q], order[j]]; }
        for (const seq of [order, [...order].reverse()]) {
            masked.forEach((row, bi) => { for (let j = 0; j < M; j++) row[j] = background[bi][j]; });
            let prev = value();
            if (!base) base = Array.from(prev);
            for (const j of seq) {
                for (const row of masked) row[j] = x[j];
                const cur = value();
                for (let k = 0; k < K; k++) phi[j][k] += cur[k] - prev[k];
                prev = cur;
            }
            runs++;
        }
    }
    for (let j = 0; j < M; j++) for (let k = 0; k < K; k++) phi[j][k] /= runs;
    return { phi, base }; // phi: [feature][class]; base: [class]
}

/** Seeded random numbers so SHAP results are repeatable. */
export function seededRng(seed = 42) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export const SENSOR_OF = {
    pH: "pH", pH_lo: "pH", pH_hi: "pH", pH_margin: "pH",
    TDS_ppm: "TDS", logTDS_margin: "TDS",
    turbidity_NTU: "Turbidity", logTurb_margin: "Turbidity",
    temp_C: "Temperature", n_viol: "Limits broken (all sensors)",
};
