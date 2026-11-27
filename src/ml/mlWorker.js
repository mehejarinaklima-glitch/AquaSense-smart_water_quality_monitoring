// Runs the hybrid model off the main thread so the page stays responsive.
import { compileModel, buildFeatures, ruleLabel, predictProba, makeScratch, shapForReading, seededRng, SENSOR_OF } from "./hybridEngine";

let model = null;

async function loadModel(url) {
    if (model) return model;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not load the model file (${res.status}).`);
    model = compileModel(await res.json());
    return model;
}

const post = (type, data) => self.postMessage({ type, ...data });
const argmax = (a) => { let b = 0; for (let k = 1; k < a.length; k++) if (a[k] > a[b]) b = k; return b; };

self.onmessage = async (e) => {
    const { readings, modelUrl, shapRows = 60, shapPermutations = 2 } = e.data;
    const VERSION = 3; // results format (v2: decision maps + full SHAP; v3: per-class histograms)
    try {
        const t0 = performance.now();
        post("progress", { stage: "Loading model", pct: 2 });
        const M = await loadModel(modelUrl);
        const K = M.K, C = M.classes;
        const scratch = makeScratch(M);

        /* 1. predict every reading */
        const out = new Array(readings.length);
        const issueCounts = {};
        const X = new Array(readings.length);
        for (let i = 0; i < readings.length; i++) {
            const r = readings[i];
            const { x, issues } = buildFeatures(r.m, M);
            issues.forEach((k) => { issueCounts[k] = (issueCounts[k] || 0) + 1; });
            X[i] = x;
            const p = predictProba(M, x, scratch);
            const k = argmax(p);
            out[i] = { pred: k, conf: p[k], proba: Array.from(p, (v) => Math.round(v * 1000) / 1000) };
            if (i % 500 === 0) post("progress", { stage: "Classifying readings", pct: 5 + Math.round((i / readings.length) * 55) });
        }

        /* 2. per sample: model label = argmax of the mean probability; rule label = notebook rule on the sample mean */
        const bySample = new Map();
        readings.forEach((r, i) => {
            if (!bySample.has(r.sampleId)) bySample.set(r.sampleId, []);
            bySample.get(r.sampleId).push(i);
        });
        const samples = [];
        for (const [sampleId, idx] of bySample) {
            const meanP = new Float64Array(K);
            let pH = 0, tds = 0, turb = 0;
            idx.forEach((i) => {
                out[i].proba.forEach((v, k) => { meanP[k] += v / idx.length; });
                pH += readings[i].m.pH / idx.length;
                tds += readings[i].m.TDS_ppm / idx.length;
                turb += readings[i].m.Turbidity_NTU / idx.length;
            });
            const k = argmax(meanP);
            const rule = ruleLabel(pH, tds, turb, M.limits);
            const agreeReadings = idx.filter((i) => out[i].pred === k).length / idx.length;
            samples.push({
                sampleId, readings: idx.length,
                model: C[k], confidence: meanP[k], proba: Array.from(meanP, (v) => Math.round(v * 1000) / 1000),
                rule, agree: C[k] === rule, consistency: agreeReadings,
                mean: { pH, TDS: tds, Turb: turb },
            });
        }

        const countBy = (arr, key) => Object.fromEntries(C.map((c) => [c, arr.filter((s) => key(s) === c).length]));
        const readingCounts = countBy(out, (o) => C[o.pred]);
        const sampleCounts = countBy(samples, (s) => s.model);
        const ruleCounts = countBy(samples, (s) => s.rule);
        const confusion = C.map((r) => C.map((m) => samples.filter((s) => s.rule === r && s.model === m).length));
        const readingRuleAgree = readings.filter((r, i) => ruleLabel(r.m.pH, r.m.TDS_ppm, r.m.Turbidity_NTU, M.limits) === C[out[i].pred]).length;

        /* 3. SHAP on a balanced set of readings (up to N per predicted class), like the notebook */
        post("progress", { stage: "Explaining predictions (SHAP)", pct: 62 });
        const rng = seededRng(42);
        const perClass = Math.max(4, Math.ceil(shapRows / K));
        const chosen = [];
        for (let k = 0; k < K; k++) {
            const pool = out.map((o, i) => (o.pred === k ? i : -1)).filter((i) => i >= 0);
            for (let j = pool.length - 1; j > 0; j--) { const q = Math.floor(rng() * (j + 1)); [pool[j], pool[q]] = [pool[q], pool[j]]; }
            chosen.push(...pool.slice(0, perClass));
        }
        const bg = M.background.slice(0, 25);
        const shapRowsOut = [];
        chosen.forEach((i, n) => {
            const { phi, base } = shapForReading(M, X[i], bg, { permutations: shapPermutations, rng, scratch });
            shapRowsOut.push({ i, pred: out[i].pred, base, phi: phi.map((row) => Array.from(row)) });
            post("progress", { stage: "Explaining predictions (SHAP)", pct: 62 + Math.round(((n + 1) / chosen.length) * 36) });
        });

        const F = M.features;
        const sensors = [...new Set(F.map((f) => SENSOR_OF[f]))];
        const featImp = F.map((_, j) => shapRowsOut.reduce((a, r) => a + r.phi[j].reduce((s, v) => s + Math.abs(v), 0) / K, 0) / Math.max(1, shapRowsOut.length));
        // sensor importance: add up SHAP of the features that come from the same sensor (SHAP is additive)
        const sensorPhi = (r, sensor, k) => F.reduce((a, f, j) => (SENSOR_OF[f] === sensor ? a + r.phi[j][k] : a), 0);
        const sensorImp = sensors.map((sn) => shapRowsOut.reduce((a, r) => {
            let s = 0; for (let k = 0; k < K; k++) s += Math.abs(sensorPhi(r, sn, k));
            return a + s / K;
        }, 0) / Math.max(1, shapRowsOut.length));
        const perClassSensor = C.map((_, k) => {
            const rows = shapRowsOut.filter((r) => r.pred === k);
            return sensors.map((sn) => (rows.length ? rows.reduce((a, r) => a + Math.abs(sensorPhi(r, sn, k)), 0) / rows.length : 0));
        });
        const topDriver = C.map((_, k) => {
            const counts = Object.fromEntries(sensors.map((s) => [s, 0]));
            shapRowsOut.filter((r) => r.pred === k).forEach((r) => {
                let best = sensors[0], bv = -1;
                sensors.forEach((sn) => { const v = Math.abs(sensorPhi(r, sn, k)); if (v > bv) { bv = v; best = sn; } });
                counts[best]++;
            });
            return counts;
        });
        const explained = shapRowsOut.map((r) => ({
            sampleId: readings[r.i].sampleId,
            reading: r.i + 1,
            pred: r.pred,
            conf: Math.round(out[r.i].conf * 1000) / 1000,
            base: Math.round(r.base[r.pred] * 10000) / 10000,
            x: X[r.i].map((v) => Math.round(v * 1000) / 1000),
            phi: r.phi.map((row) => Math.round(row[r.pred] * 100000) / 100000),
            m: readings[r.i].m,
        }));

        /* 4. decision maps: run the model over a grid of two sensors, the others fixed at the dataset median */
        post("progress", { stage: "Mapping decision regions", pct: 98 });
        const med = (key) => { const v = readings.map((r) => Number(r.m[key])).filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
        const medians = { pH: med("pH"), TDS_ppm: Math.max(1, med("TDS_ppm")), Turbidity_NTU: Math.max(0.05, med("Turbidity_NTU")), Temperature_C: med("Temperature_C") ?? M.train_median.temp_C };
        const AXES = {
            pH: { key: "pH", min: 3, max: 10.5, log: false, label: "pH" },
            TDS_ppm: { key: "TDS_ppm", min: 20, max: 40000, log: true, label: "TDS (ppm)" },
            Turbidity_NTU: { key: "Turbidity_NTU", min: 0.1, max: 700, log: true, label: "Turbidity (NTU)" },
        };
        const NX = 72, NY = 54;
        const mapFor = (ax, ay) => {
            const A = AXES[ax], B = AXES[ay];
            const at = (a, t) => (a.log ? Math.exp(Math.log(a.min) + t * (Math.log(a.max) - Math.log(a.min))) : a.min + t * (a.max - a.min));
            const cls = new Array(NX * NY), conf = new Array(NX * NY);
            for (let yi = 0; yi < NY; yi++) {
                for (let xi = 0; xi < NX; xi++) {
                    const m = { ...medians, [A.key]: at(A, (xi + 0.5) / NX), [B.key]: at(B, (yi + 0.5) / NY) };
                    const p = predictProba(M, buildFeatures(m, M).x, scratch);
                    const k = argmax(p);
                    cls[yi * NX + xi] = k;
                    conf[yi * NX + xi] = Math.round(p[k] * 100) / 100;
                }
            }
            return { x: A, y: B, nx: NX, ny: NY, cls, conf };
        };
        const maps = {
            "pH-Turbidity_NTU": mapFor("pH", "Turbidity_NTU"),
            "pH-TDS_ppm": mapFor("pH", "TDS_ppm"),
            "TDS_ppm-Turbidity_NTU": mapFor("TDS_ppm", "Turbidity_NTU"),
        };

        /* 5. sensor readings by predicted class (like the notebook's "Sensor readings by class" figure) */
        const HIST_SPECS = [
            { key: "pH", label: "pH", log: false, min: 3, max: 10, bins: 42, limits: [M.limits.pH_low, M.limits.pH_high] },
            { key: "TDS_ppm", label: "TDS (ppm, log scale)", log: true, min: 30, max: 40000, bins: 40, limits: [M.limits.tds_max] },
            { key: "Turbidity_NTU", label: "Turbidity (NTU, log scale)", log: true, min: 0.1, max: 700, bins: 40, limits: [M.limits.turb_max] },
            { key: "Temperature_C", label: "Temperature (°C)", log: false, min: null, max: null, bins: 30, limits: [] },
        ];
        const hist = HIST_SPECS.map((sp) => {
            const vals = readings.map((r) => Number(r.m[sp.key]));
            const ok = vals.filter((v) => Number.isFinite(v) && (!sp.log || v > 0));
            if (!ok.length) return { ...sp, empty: true };
            let lo = sp.min, hi = sp.max;
            if (lo === null) { lo = Math.min(...ok); hi = Math.max(...ok); if (hi - lo < 1) { lo -= 0.5; hi += 0.5; } }
            const T = (v) => (sp.log ? Math.log10(v) : v);
            const tlo = T(lo), thi = T(hi);
            const counts = C.map(() => new Array(sp.bins).fill(0));
            vals.forEach((v, i) => {
                if (!Number.isFinite(v) || (sp.log && !(v > 0))) return;
                const b = Math.min(sp.bins - 1, Math.max(0, Math.floor(((T(v) - tlo) / (thi - tlo)) * sp.bins)));
                counts[out[i].pred][b]++;
            });
            return { ...sp, min: lo, max: hi, counts };
        });

        const examples = shapRowsOut.map((r) => {
            const rd = readings[r.i];
            const contrib = F.map((f, j) => ({ feature: f, value: X[r.i][j], shap: r.phi[j][r.pred] }))
                .sort((a, b) => Math.abs(b.shap) - Math.abs(a.shap)).slice(0, 4);
            return { sampleId: rd.sampleId, reading: r.i + 1, timestamp: rd.timestamp || null, pred: C[r.pred], conf: out[r.i].conf, m: rd.m, contrib };
        });

        post("done", {
            result: {
                version: VERSION,
                runAt: new Date().toISOString(),
                seconds: Math.round((performance.now() - t0) / 100) / 10,
                model: { name: M.name, trained: M.trained, versions: M.versions, classes: C, features: F, limits: M.limits },
                nReadings: readings.length,
                nSamples: samples.length,
                issues: issueCounts,
                predictions: out.map((o) => [o.pred, Math.round(o.conf * 1000) / 1000]),
                probaMean: C.map((_, k) => out.reduce((a, o) => a + o.proba[k], 0) / out.length),
                meanConfidence: out.reduce((a, o) => a + o.conf, 0) / out.length,
                lowConfidence: out.filter((o) => o.conf < 0.6).length,
                readingCounts, sampleCounts, ruleCounts, confusion,
                sampleAgreement: samples.filter((s) => s.agree).length / Math.max(1, samples.length),
                readingAgreement: readingRuleAgree / Math.max(1, readings.length),
                samples,
                shap: {
                    rows: shapRowsOut.length, background: bg.length, permutations: shapPermutations,
                    features: F, featureImportance: featImp,
                    sensors, sensorImportance: sensorImp, perClassSensor, topDriver, examples, explained,
                },
                maps, medians, hist,
            },
        });
    } catch (err) {
        post("error", { message: err.message || String(err) });
    }
};
