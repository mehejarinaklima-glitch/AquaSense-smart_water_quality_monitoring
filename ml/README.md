# AquaSense hybrid model

Machine-learning model behind the **Hybrid model** tab in the web app.

| | |
|---|---|
| Task | Multi-class: **Acidic, Alkaline, High TDS, Multiple Issues, Normal, Turbid** |
| Model | `StackingClassifier`: Random Forest + XGBoost + ExtraTrees → logistic regression (`stack_method="predict_proba"`) |
| Features | pH, TDS, turbidity, temperature + 6 engineered limit features (`pH_lo`, `pH_hi`, `pH_margin`, `logTDS_margin`, `logTurb_margin`, `n_viol`) |
| Data | `data/final_check.csv` — 10,560 readings from 352 samples (30 readings each), 26 Aug – 13 Nov 2026 |
| Validation | Train/test split and 5-fold CV **grouped by sample** and stratified by class (no sample appears in both sides) |
| Hold-out accuracy | **99.03 %** (72 unseen samples) |
| 5-fold CV accuracy | **99.08 % ± 0.73 %** |
| Explanations | Permutation SHAP (same method as the notebook), computed in the browser |

Labels come from each sample's mean readings against pH 6.5–8.5, TDS ≤ 1000 ppm and turbidity ≤ 10 NTU,
so very high accuracy is expected; a lab-verified label would be needed to measure a true margin over simpler models.

## Contents

```
ml/
├── notebooks/shapwater.ipynb   full study: baselines vs hybrid, confusion matrices, ROC, SHAP
├── data/final_check.csv        training data
├── train_export.py             retrains the hybrid and exports it for the browser
├── verify_js_port.mjs          checks the JavaScript model against scikit-learn on every reading
└── requirements.txt
```

## How the model runs in the app

The trained model is exported to plain JSON (`public/models/hybrid_model.json`, ~1.1 MB) and executed by
`src/ml/hybridEngine.js` in a Web Worker — **no server, and the user's data never leaves the browser**.
The model file is only downloaded when someone chooses to run it. Training metrics shown in the app's
model card come from `public/models/model_card.json`.

## Retrain and re-export

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r ml/requirements.txt
python ml/train_export.py ml/data/final_check.csv ml/out
cp ml/out/hybrid_model.json ml/out/model_card.json public/models/
```

> macOS: XGBoost needs the OpenMP runtime (`brew install libomp`).

Then confirm the browser port still matches scikit-learn exactly:

```bash
node ml/verify_js_port.mjs "$PWD/src/ml/hybridEngine.js" ml/out
# readings 10560 | class disagreements 0 | max |prob diff| ~1e-7
```
