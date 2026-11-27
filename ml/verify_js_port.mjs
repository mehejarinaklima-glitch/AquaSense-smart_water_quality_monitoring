import { readFileSync } from "fs";
const eng = await import(process.argv[2]);
const model = eng.compileModel(JSON.parse(readFileSync(process.argv[3] + "/hybrid_model.json", "utf8")));
const ref = JSON.parse(readFileSync(process.argv[3] + "/reference.json", "utf8"));
const s = eng.makeScratch(model);
let maxDiff = 0, argDis = 0;
const t0 = performance.now();
ref.X.forEach((x, i) => {
  const p = eng.predictProba(model, x, s);
  const q = ref.proba[i];
  let a = 0, b = 0;
  for (let k = 0; k < p.length; k++) { maxDiff = Math.max(maxDiff, Math.abs(p[k] - q[k])); if (p[k] > p[a]) a = k; if (q[k] > q[b]) b = k; }
  if (a !== b) argDis++;
});
console.log(`readings ${ref.X.length} | class disagreements ${argDis} | max |prob diff| ${maxDiff.toExponential(2)} | ${(performance.now()-t0).toFixed(0)} ms`);
// feature engineering check vs Python on the raw values
let fdiff = 0;
ref.X.slice(0, 2000).forEach((x) => { const { x: y } = eng.buildFeatures({ pH: x[0], TDS_ppm: x[1], Turbidity_NTU: x[2], Temperature_C: x[3] }, model); y.forEach((v, j) => { fdiff = Math.max(fdiff, Math.abs(v - x[j])); }); });
console.log("feature engineering max diff", fdiff.toExponential(2));
// SHAP timing for one reading
const t1 = performance.now();
const { phi, base } = eng.shapForReading(model, ref.X[0], model.background.slice(0, 25), { permutations: 2, rng: eng.seededRng(1), scratch: s });
const sum = phi.reduce((a, r) => a + r.reduce((x, v) => x + v, 0), 0);
const full = eng.predictProba(model, ref.X[0], s);
const k = full.indexOf(Math.max(...full));
const eff = base[k] + phi.reduce((a, r) => a + r[k], 0) - full[k];
console.log(`SHAP one reading: ${(performance.now()-t1).toFixed(0)} ms; sum over classes ~0: ${sum.toExponential(2)}; base + sum(phi) - f(x) = ${eff.toExponential(2)}`);
