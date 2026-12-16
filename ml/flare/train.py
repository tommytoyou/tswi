"""Train and test the flare models (gradient boosting, LightGBM, CPU only).

One model per flare class (C, M, X: "this class or bigger") and per day ahead
(1, 2, 3). Days are split by time so the test years are never seen in training:

    train  1996 to 2014
    valid  2015 to 2018   (picks the number of trees)
    test   2019 to today  (scores in the report come only from these years)

Then a final model is trained on all years and saved for daily forecasts.

    python train.py      # reads data/features.csv, writes models/ and reports/
"""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.metrics import brier_score_loss, roc_auc_score

from features import CLASSES, HORIZONS, feature_columns

HERE = Path(__file__).resolve().parent
PARAMS = dict(
    objective="binary", learning_rate=0.03, num_leaves=15, min_child_samples=40,
    subsample=0.8, subsample_freq=1, colsample_bytree=0.8, reg_lambda=1.0,
    n_jobs=2, verbose=-1,  # 2 threads keeps BaseCamp usable while it trains
)


def skill_at(y: np.ndarray, p: np.ndarray, thr: float) -> dict:
    yhat = p >= thr
    tp = int(np.sum(yhat & (y == 1))); fn = int(np.sum(~yhat & (y == 1)))
    fp = int(np.sum(yhat & (y == 0))); tn = int(np.sum(~yhat & (y == 0)))
    pod = tp / (tp + fn) if tp + fn else np.nan
    pofd = fp / (fp + tn) if fp + tn else np.nan
    n = tp + fn + fp + tn
    expected = ((tp + fn) * (tp + fp) + (tn + fn) * (tn + fp)) / n if n else np.nan
    hss = (tp + tn - expected) / (n - expected) if n and n != expected else np.nan
    return {"threshold": round(float(thr), 3), "TSS": pod - pofd, "HSS": hss,
            "hits": tp, "misses": fn, "false_alarms": fp, "correct_no": tn}


def best_tss_threshold(y: np.ndarray, p: np.ndarray) -> float:
    grid = np.unique(np.clip(np.round(p, 3), 0.001, 0.999))
    if len(grid) == 0 or y.sum() == 0:
        return 0.5
    return float(max(grid, key=lambda t: skill_at(y, p, t)["TSS"]))


def scores(y: np.ndarray, p: np.ndarray, clim: float, thr: float) -> dict:
    bs = brier_score_loss(y, p)
    bs_clim = brier_score_loss(y, np.full_like(p, clim))
    out = {
        "n_days": int(len(y)), "event_days": int(y.sum()), "event_rate": float(y.mean()),
        "Brier": bs, "BSS_vs_climatology": 1 - bs / bs_clim if bs_clim else np.nan,
        "ROC_AUC": roc_auc_score(y, p) if 0 < y.sum() < len(y) else np.nan,
        "at_0.5": skill_at(y, p, 0.5),
        "at_event_rate_threshold": skill_at(y, p, thr),
    }
    return out


def reliability(y: np.ndarray, p: np.ndarray, bins=(0, .05, .1, .2, .3, .5, .7, .9, 1.0001)) -> list[dict]:
    out = []
    for lo, hi in zip(bins[:-1], bins[1:]):
        m = (p >= lo) & (p < hi)
        if m.sum():
            out.append({"forecast": f"{lo:.0%}-{min(hi, 1):.0%}", "days": int(m.sum()),
                        "mean_forecast": float(p[m].mean()), "observed": float(y[m].mean())})
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--features", default=str(HERE / "data" / "features.csv"))
    ap.add_argument("--train-end", default="2014-12-31")
    ap.add_argument("--valid-end", default="2018-12-31")
    ap.add_argument("--start", default="1996-01-01")
    args = ap.parse_args()

    df = pd.read_csv(args.features, parse_dates=["date"], index_col="date").loc[args.start:]
    feats = feature_columns(df)
    tr_end, va_end = pd.Timestamp(args.train_end), pd.Timestamp(args.valid_end)
    (HERE / "models").mkdir(exist_ok=True)
    (HERE / "reports").mkdir(exist_ok=True)

    report: dict = {"trained_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    "train": f"{df.index.min():%Y-%m-%d} to {args.train_end}",
                    "valid": f"to {args.valid_end}", "test": f"after {args.valid_end}",
                    "features": feats, "models": {}}
    for c in CLASSES:
        for k in HORIZONS:
            ycol = f"y_{c}_d{k}"
            d = df[df[ycol].notna()]
            tr, va, te = d[d.index <= tr_end], d[(d.index > tr_end) & (d.index <= va_end)], d[d.index > va_end]
            if tr[ycol].sum() < 5 or te.empty:
                print(f"{ycol}: too few events to train, skipped")
                continue

            m = lgb.train(PARAMS, lgb.Dataset(tr[feats], tr[ycol]), num_boost_round=2000,
                          valid_sets=[lgb.Dataset(va[feats], va[ycol])],
                          callbacks=[lgb.early_stopping(100, verbose=False)])
            rounds = max(50, m.best_iteration or 200)

            # refit on train+valid with the chosen size, then score on the untouched test years
            trva = d[d.index <= va_end]
            m2 = lgb.train(PARAMS, lgb.Dataset(trva[feats], trva[ycol]), num_boost_round=rounds)
            y = te[ycol].to_numpy()
            p = m2.predict(te[feats])
            clim = float(trva[ycol].mean())
            # yes/no cut-off = the long-run event rate. For a well calibrated forecast that is where TSS peaks,
            # and it doesn't depend on which phase of the solar cycle the validation years fell in.
            thr = clim

            # baseline: "same as today" as a probability (how often an event day follows an event day)
            ge_today = _event_today(df, c)
            pers_rate = {v: float(trva[ycol][ge_today.loc[trva.index] == v].mean()) for v in (0, 1)}
            p_pers = ge_today.loc[te.index].map(pers_rate).fillna(clim).to_numpy()

            entry = {
                "rounds": rounds,
                "model": scores(y, p, clim, thr),
                "baseline_climatology": scores(y, np.full_like(p, clim), clim, thr),
                "baseline_persistence": scores(y, p_pers, clim, thr),
                "reliability": reliability(y, p),
            }
            ncol = f"noaa_{c}_d{k}"
            if ncol in te.columns and te[ncol].notna().sum() > 100:
                both = te[te[ncol].notna()]
                yb = both[ycol].to_numpy()
                pm = m2.predict(both[feats])
                entry["same_days_as_noaa"] = {
                    "model": scores(yb, pm, clim, thr),
                    "noaa": scores(yb, both[ncol].to_numpy(), clim, thr),
                }
            report["models"][f"{c}_d{k}"] = entry

            # production model: all years, same size
            final = lgb.train(PARAMS, lgb.Dataset(d[feats], d[ycol]), num_boost_round=rounds)
            final.save_model(str(HERE / "models" / f"flare_{c}_d{k}.txt"))
            ms = entry["model"]
            print(f"{c} day {k}: test Brier {ms['Brier']:.3f} (climatology {entry['baseline_climatology']['Brier']:.3f}), "
                  f"BSS {ms['BSS_vs_climatology']:.2f}, TSS {ms['at_event_rate_threshold']['TSS']:.2f}, AUC {ms['ROC_AUC']:.2f}")

    (HERE / "models" / "features.json").write_text(json.dumps(feats, indent=1))
    (HERE / "reports" / "skill_report.json").write_text(json.dumps(report, indent=1, default=float))
    (HERE / "reports" / "skill_report.md").write_text(markdown_report(report))
    print(f"Saved models to {HERE / 'models'} and the report to {HERE / 'reports' / 'skill_report.md'}")


def _event_today(df: pd.DataFrame, c: str) -> pd.Series:
    n = {"C": df["n_c_today"] + df["n_m_today"] + df["n_x_today"],
         "M": df["n_m_today"] + df["n_x_today"], "X": df["n_x_today"]}[c]
    return (n.fillna(0) > 0).astype(int)


def markdown_report(r: dict) -> str:
    lines = ["# TSWI flare model: test-year skill", "",
             f"Trained {r['trained_utc']}. Scores below are from the test years only ({r['test']}).", "",
             "Brier: lower is better. BSS: share of climatology's error removed (0 = no better, 1 = perfect). "
             "TSS: hit rate minus false alarm rate (1 = perfect, 0 = no skill), counting a forecast as yes when it is above the "
             "long-run event rate (the same cut-off for the model and for NOAA).", "",
             "| Model | Event days | Brier | Clim. Brier | Persist. Brier | BSS | TSS | AUC | Model Brier (NOAA days) | NOAA Brier | Model TSS (NOAA days) | NOAA TSS |",
             "|---|---|---|---|---|---|---|---|---|---|---|"]
    for key, e in r["models"].items():
        m = e["model"]
        nb = e.get("same_days_as_noaa", {})
        mbs = f"{nb['model']['Brier']:.3f}" if nb else "n/a"
        nbs = f"{nb['noaa']['Brier']:.3f}" if nb else "n/a"
        nts = f"{nb['noaa']['at_event_rate_threshold']['TSS']:.2f}" if nb else "n/a"
        mts = f"{nb['model']['at_event_rate_threshold']['TSS']:.2f}" if nb else "n/a"
        lines.append(f"| {key.replace('_d', ' day ')} | {m['event_days']}/{m['n_days']} | {m['Brier']:.3f} | "
                     f"{e['baseline_climatology']['Brier']:.3f} | {e['baseline_persistence']['Brier']:.3f} | "
                     f"{m['BSS_vs_climatology']:.2f} | {m['at_event_rate_threshold']['TSS']:.2f} | {m['ROC_AUC']:.2f} | "
                     f"{mbs} | {nbs} | {mts} | {nts} |")
    lines += ["", "NOAA publishes M and X odds only in its daily report, so C has no NOAA comparison. "
              "NOAA issues its report at 2200 UTC; "
              "the model uses data to 2400 UTC, so it sees up to two more hours.", ""]
    return "\n".join(lines)


if __name__ == "__main__":
    main()
