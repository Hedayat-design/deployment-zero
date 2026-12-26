"""Train the no-show model on 110,527 real appointments and export it for the browser.

Split is by date: the model is fitted on April-May and judged on June, which it never saw.
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "data/raw/noshow/KaggleV2-May-2016.csv"
FEATURES = ["lead_days", "age", "weekday", "booked_hour"]
# Left out on purpose: the model decides who may be double-booked.
SENSITIVE = ["Scholarship", "Hipertension", "Diabetes", "Alcoholism", "Handcap", "female"]
SPLIT = "2016-06-01"


def load():
    d = pd.read_csv(SRC)
    booked = pd.to_datetime(d.ScheduledDay)
    day = pd.to_datetime(d.AppointmentDay)
    d["lead_days"] = (day.dt.normalize() - booked.dt.normalize()).dt.days
    d["age"] = d.Age
    d["weekday"] = day.dt.day_of_week
    d["booked_hour"] = booked.dt.hour
    d["female"] = (d.Gender == "F").astype(int)
    # The trap in this dataset: the column is "No-show", so "No" means the patient DID attend.
    d["missed"] = (d["No-show"] == "Yes").astype(int)
    d["day"] = day.dt.tz_localize(None)
    return d[(d.lead_days >= 0) & (d.age >= 0)].reset_index(drop=True)


def gbm():
    return GradientBoostingClassifier(n_estimators=80, max_depth=3, learning_rate=0.1,
                                      min_samples_leaf=200, random_state=7)


def score(y, p):
    return {"auc": round(float(roc_auc_score(y, p)), 4),
            "average_precision": round(float(average_precision_score(y, p)), 4),
            "brier": round(float(brier_score_loss(y, p)), 4)}


def export(model):
    trees = []
    for (t,) in model.estimators_:
        t = t.tree_
        trees.append([[int(f), float(th), int(l), int(r), float(v)] for f, th, l, r, v in
                      zip(t.feature, t.threshold, t.children_left, t.children_right, t.value[:, 0, 0])])
    prior = model.init_.class_prior_[1]
    return {"features": FEATURES, "base": float(np.log(prior / (1 - prior))),
            "rate": model.learning_rate, "trees": trees}


def main():
    d = load()
    train, test = d[d.day < SPLIT], d[d.day >= SPLIT]
    new = test[~test.PatientId.isin(train.PatientId)]
    results = {}
    results["guess_average"] = score(test.missed, np.full(len(test), train.missed.mean()))
    lr = make_pipeline(StandardScaler(), LogisticRegression()).fit(train[FEATURES].values, train.missed)
    results["logistic_regression"] = score(test.missed, lr.predict_proba(test[FEATURES].values)[:, 1])
    model = gbm().fit(train[FEATURES].values, train.missed)
    p = model.predict_proba(test[FEATURES].values)[:, 1]
    results["shipped_model"] = score(test.missed, p)
    results["shipped_model_new_patients_only"] = score(new.missed, model.predict_proba(new[FEATURES].values)[:, 1])
    results["same_day_bookings_removed"] = score(test.missed[test.lead_days > 0], p[test.lead_days > 0])
    full = FEATURES + SENSITIVE
    fm = gbm().fit(train[full].values, train.missed)
    results["with_sensitive_features"] = score(test.missed, fm.predict_proba(test[full].values)[:, 1])

    bins = pd.qcut(p, 8, duplicates="drop")
    calib = pd.DataFrame({"p": p, "y": test.missed.values}).groupby(bins, observed=True).agg(["mean", "size"])
    calibration = [{"predicted": round(float(r[("p", "mean")]), 3), "missed": round(float(r[("y", "mean")]), 3),
                    "n": int(r[("p", "size")])} for _, r in calib.iterrows()]

    # Lead times for the simulated diary: a coarse summary, no patient rows.
    lead = np.quantile(train.lead_days[train.lead_days > 0], np.linspace(0, 1, 21)).round().astype(int).tolist()
    out = export(model)
    out["lead_quantiles"] = lead
    rng = np.random.default_rng(7)
    probe = np.column_stack([rng.integers(0, 120, 300), rng.integers(0, 100, 300),
                             rng.integers(0, 6, 300), rng.integers(6, 21, 300)])
    (ROOT / "public/data/model.json").write_text(json.dumps(out, separators=(",", ":")))
    (ROOT / "tests/model_parity.json").write_text(json.dumps(
        {"x": probe.tolist(), "p": model.predict_proba(probe)[:, 1].tolist()}))
    report = {"train_rows": len(train), "test_rows": len(test), "test_rows_new_patients": len(new), "split": SPLIT,
              "missed_rate_test": round(float(test.missed.mean()), 4), "features": FEATURES,
              "importance": dict(zip(FEATURES, model.feature_importances_.round(3).tolist())),
              "results": results, "calibration": calibration}
    (ROOT / "public/data/model_report.json").write_text(json.dumps(report, indent=1))
    print(json.dumps(report, indent=1))


if __name__ == "__main__":
    main()
