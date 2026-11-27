"""
Reproduces shapwater.ipynb (hybrid Stack(RF+XGB+ET)->LR on engineered features) and exports
1) the fitted hybrid as compact JSON that AquaSense runs in the browser (pure JS, no server)
2) a model card (hold-out metrics, CV, baselines, confusion matrix, per-class report)
3) a reference file of Python predictions so the JS port can be verified exactly.
"""
import json, sys, time, warnings
import numpy as np, pandas as pd
from sklearn.ensemble import ExtraTreesClassifier, RandomForestClassifier, StackingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (accuracy_score, classification_report, cohen_kappa_score, confusion_matrix,
                             f1_score, precision_score, recall_score, roc_auc_score)
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.svm import SVC
import sklearn, xgboost
from xgboost import XGBClassifier

warnings.filterwarnings("ignore")
DATA, OUT = sys.argv[1], sys.argv[2]
SEED, TEST_SIZE, CV_FOLDS, N_JOBS = 42, 0.20, 5, -1
CLASS_NAMES = ["Acidic", "Alkaline", "High TDS", "Multiple Issues", "Normal", "Turbid"]
PH_LOW, PH_HIGH, TDS_MAX, TURB_MAX = 6.5, 8.5, 1000.0, 10.0
RAW = ["pH", "TDS_ppm", "turbidity_NTU", "temp_C"]
ENG = ["pH_lo", "pH_hi", "pH_margin", "logTDS_margin", "logTurb_margin", "n_viol"]
ALL = RAW + ENG

df = pd.read_csv(DATA, parse_dates=["timestamp"])
REQ = ["sample_id", "reading_no", "timestamp"] + RAW
df = df.dropna(subset=REQ).drop_duplicates().reset_index(drop=True)
assert (df[["TDS_ppm", "turbidity_NTU"]] > 0).all().all()

def problem_type(ph, tds, turb):
    acid, alk, hi, tu = ph < PH_LOW, ph > PH_HIGH, tds > TDS_MAX, turb > TURB_MAX
    n = int(acid) + int(alk) + int(hi) + int(tu)
    if n == 0: return "Normal"
    if n > 1: return "Multiple Issues"
    return "Acidic" if acid else "Alkaline" if alk else "High TDS" if hi else "Turbid"

means = df.groupby("sample_id")[["pH", "TDS_ppm", "turbidity_NTU"]].mean()
means["problem_type"] = [problem_type(a, b, c) for a, b, c in zip(means.pH, means.TDS_ppm, means.turbidity_NTU)]
CLASS_NAMES = [c for c in CLASS_NAMES if c in set(means.problem_type)]
K = len(CLASS_NAMES)
means["label"] = means.problem_type.map({c: i for i, c in enumerate(CLASS_NAMES)})
df = df.join(means[["problem_type", "label"]], on="sample_id")
df["pH_lo"] = df.pH - PH_LOW
df["pH_hi"] = PH_HIGH - df.pH
df["pH_margin"] = np.minimum(df.pH_lo, df.pH_hi)
df["logTDS_margin"] = np.log(TDS_MAX) - np.log(df.TDS_ppm)
df["logTurb_margin"] = np.log(TURB_MAX) - np.log(df.turbidity_NTU)
df["n_viol"] = (df.pH_margin < 0).astype(int) + (df.logTDS_margin < 0).astype(int) + (df.logTurb_margin < 0).astype(int)

y, groups = df.label.to_numpy(), df.sample_id.to_numpy()
X_raw, X_eng = df[RAW].to_numpy(), df[ALL].to_numpy()
train_idx, test_idx = next(StratifiedGroupKFold(n_splits=int(round(1 / TEST_SIZE)), shuffle=True,
                                                random_state=SEED).split(df, y, groups))
folds = list(StratifiedGroupKFold(n_splits=CV_FOLDS, shuffle=True, random_state=SEED).split(df, y, groups))
print(f"{len(df)} readings | {df.sample_id.nunique()} samples | train {len(train_idx)} test {len(test_idx)}", flush=True)

rf = lambda: RandomForestClassifier(n_estimators=300, random_state=SEED, n_jobs=N_JOBS)
xgb = lambda n=300, d=4, lr=0.1: XGBClassifier(n_estimators=n, max_depth=d, learning_rate=lr, random_state=SEED,
                                               eval_metric="mlogloss", n_jobs=N_JOBS)
et = lambda: ExtraTreesClassifier(n_estimators=300, random_state=SEED, n_jobs=N_JOBS)
mlp = lambda: make_pipeline(StandardScaler(), MLPClassifier(hidden_layer_sizes=(64, 32), max_iter=1000, random_state=SEED))
svm = lambda: make_pipeline(StandardScaler(), SVC(kernel="rbf", C=10, probability=True, random_state=SEED))
hybrid_f = lambda: StackingClassifier([("rf", rf()), ("xgb", xgb()), ("et", et())],
                                      final_estimator=LogisticRegression(max_iter=2000),
                                      stack_method="predict_proba", cv=5)

def evaluate(name, make, X, feats):
    t0 = time.time()
    m = make().fit(X[train_idx], y[train_idx])
    yt, pred, proba = y[test_idx], m.predict(X[test_idx]).astype(int), m.predict_proba(X[test_idx])
    cv = [accuracy_score(y[va], make().fit(X[tr], y[tr]).predict(X[va]).astype(int)) for tr, va in folds]
    r = dict(model=name, features=feats,
             test_accuracy=accuracy_score(yt, pred),
             precision_macro=precision_score(yt, pred, average="macro", zero_division=0),
             recall_macro=recall_score(yt, pred, average="macro", zero_division=0),
             f1_macro=f1_score(yt, pred, average="macro", zero_division=0),
             cohen_kappa=cohen_kappa_score(yt, pred),
             roc_auc_ovr=roc_auc_score(yt, proba, multi_class="ovr", labels=list(range(K))),
             cv_accuracy_mean=float(np.mean(cv)), cv_accuracy_std=float(np.std(cv)), cv_folds=[float(c) for c in cv])
    print(f"  {name:<26} test {r['test_accuracy']:.4f} | CV {r['cv_accuracy_mean']:.4f} ± {r['cv_accuracy_std']:.4f} | {time.time()-t0:.0f}s", flush=True)
    return r, m, pred

results = []
for n, f in {"RandomForest": rf, "XGBoost": xgb, "MLP": mlp, "SVM": svm}.items():
    results.append(evaluate(n, f, X_raw, "raw")[0])
hyb_res, hyb, hyb_pred = evaluate("Hybrid Stack(RF+XGB+ET)->LR", hybrid_f, X_eng, "engineered")
results.append(hyb_res)

cm = confusion_matrix(y[test_idx], hyb_pred, labels=list(range(K)))
rep = classification_report(y[test_idx], hyb_pred, labels=list(range(K)), target_names=CLASS_NAMES,
                            output_dict=True, zero_division=0)

# ---------------- export the fitted hybrid ----------------
def export_sklearn_forest(forest):
    trees = []
    for est in forest.estimators_:
        t = est.tree_
        val = t.value[:, 0, :]
        val = val / np.maximum(val.sum(axis=1, keepdims=True), 1e-12)
        nodes_f, nodes_t, left, right, leaf = [], [], [], [], []
        for i in range(t.node_count):
            if t.children_left[i] == -1:
                v = val[i]
                nz = np.flatnonzero(v > 1e-9)
                leaf.append(int(nz[0]) if len(nz) == 1 and v[nz[0]] > 1 - 1e-9 else [round(float(x), 6) for x in v])
                nodes_f.append(-1); nodes_t.append(0); left.append(-1); right.append(-1)
            else:
                leaf.append(None)
                nodes_f.append(int(t.feature[i])); nodes_t.append(float(t.threshold[i]))
                left.append(int(t.children_left[i])); right.append(int(t.children_right[i]))
        trees.append({"f": nodes_f, "t": nodes_t, "l": left, "r": right, "v": leaf})
    return trees

def export_xgb(model):
    dumps = model.get_booster().get_dump(dump_format="json")
    out = []
    for d in dumps:
        root = json.loads(d)
        f, t, l, r, v = [], [], [], [], []
        def walk(node):
            idx = len(f)
            f.append(-1); t.append(0.0); l.append(-1); r.append(-1); v.append(None)
            if "leaf" in node:
                v[idx] = float(node["leaf"])
                return idx
            f[idx] = int(node["split"].lstrip("f"))
            t[idx] = float(node["split_condition"])
            kids = {c["nodeid"]: c for c in node["children"]}
            li = walk(kids[node["yes"]]); ri = walk(kids[node["no"]])
            l[idx], r[idx] = li, ri
            return idx
        walk(root)
        out.append({"f": f, "t": t, "l": l, "r": r, "v": v})
    return out

base = dict(hyb.named_estimators_)
lr = hyb.final_estimator_
model_json = {
    "name": "AquaSense hybrid — Stack(RF + XGBoost + ExtraTrees) → logistic regression",
    "source": "shapwater.ipynb, retrained with the notebook's settings",
    "trained": time.strftime("%Y-%m-%d"),
    "versions": {"scikit-learn": sklearn.__version__, "xgboost": xgboost.__version__},
    "classes": CLASS_NAMES,
    "features": ALL,
    "limits": {"pH_low": PH_LOW, "pH_high": PH_HIGH, "tds_max": TDS_MAX, "turb_max": TURB_MAX},
    "train_median": {c: float(df[c].median()) for c in RAW},
    "rf": export_sklearn_forest(base["rf"]),
    "et": export_sklearn_forest(base["et"]),
    "xgb": {"n_classes": K, "trees": export_xgb(base["xgb"])},
    "lr": {"coef": lr.coef_.tolist(), "intercept": lr.intercept_.tolist()},
    # background set for permutation SHAP (same idea as shap.sample(train, 50))
    "background": df.iloc[train_idx].sample(50, random_state=SEED)[ALL].round(6).values.tolist(),
}
json.dump(model_json, open(f"{OUT}/hybrid_model.json", "w"), separators=(",", ":"))

card = {
    "dataset": {"readings": int(len(df)), "samples": int(df.sample_id.nunique()),
                "from": str(df.timestamp.min().date()), "to": str(df.timestamp.max().date()),
                "samples_per_class": {c: int((means.problem_type == c).sum()) for c in CLASS_NAMES},
                "train_readings": int(len(train_idx)), "test_readings": int(len(test_idx)),
                "train_samples": int(len(set(groups[train_idx]))), "test_samples": int(len(set(groups[test_idx])))},
    "results": results,
    "hybrid": {"confusion_matrix": cm.tolist(),
               "per_class": {c: {k: round(float(rep[c][k]), 4) for k in ("precision", "recall", "f1-score", "support")} for c in CLASS_NAMES}},
}
json.dump(card, open(f"{OUT}/model_card.json", "w"), indent=1)

# reference predictions for verifying the JS port
ref = {"X": X_eng.tolist(), "proba": hyb.predict_proba(X_eng).round(7).tolist()}
json.dump(ref, open(f"{OUT}/reference.json", "w"), separators=(",", ":"))
print("exported", flush=True)
