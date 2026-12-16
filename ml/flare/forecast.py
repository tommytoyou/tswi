"""Make today's flare forecast from NOAA's live text files.

Reads services.swpc.noaa.gov (last 30 days of daily solar data and the latest
region summary), adds older days from data/raw/dsd if you downloaded them, runs
the saved models and writes output/forecast_latest.json.

    python forecast.py
"""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
import requests

from features import CLASSES, HORIZONS, build, load_dsd, srs_day_features
from parsers import parse_dsd, parse_issue_date, parse_srs

HERE = Path(__file__).resolve().parent
LIVE = "https://services.swpc.noaa.gov/text/"
NICE = {
    "f107": "10.7 cm radio flux", "ssn": "sunspot number", "area": "total sunspot area",
"flare_index_3d": "flare activity in the last 3 days",
    "flare_index_27d": "flare activity in the last 27 days", "days_since_m": "days since the last M flare",
    "days_since_x": "days since the last X flare", "srs_n_delta": "regions with delta magnetic fields",
    "srs_area_delta": "area of delta regions", "srs_n_gamma": "regions with gamma magnetic fields",
    "srs_area_gamma": "area of gamma regions", "srs_n_fkc_like": "large, compact, complex sunspot groups",
    "srs_max_area": "largest sunspot group area", "srs_total_area": "total area of numbered regions",
    "srs_max_spots": "spots in the busiest region", "srs_n_regions": "number of numbered regions",
    "srs_n_east_limb": "regions rotating in at the east limb", "srs_area_visible": "region area facing Earth",
    "srs_max_extent": "longest sunspot group", "srs_total_spots": "total spot count",
    "n_m_7d": "M flares in the last 7 days", "n_c_7d": "C flares in the last 7 days",
    "n_x_27d": "X flares in the last 27 days", "n_m_27d": "M flares in the last 27 days",
    "n_c_today": "C flares today", "n_m_today": "M flares today", "n_x_today": "X flares today",
}


def read_live(name: str, live_dir: Path | None) -> str:
    if live_dir:
        return (live_dir / name).read_text(errors="replace")
    r = requests.get(LIVE + name, timeout=30, headers={"User-Agent": "tswi-flare-model/1.0"})
    r.raise_for_status()
    return r.text


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--live-dir", help="read daily-solar-indices.txt and srs.txt from this folder instead of NOAA (for testing)")
    ap.add_argument("--out", default=str(HERE / "output" / "forecast_latest.json"))
    args = ap.parse_args()
    live_dir = Path(args.live_dir) if args.live_dir else None

    feats = json.loads((HERE / "models" / "features.json").read_text())

    # daily data: archive (if downloaded) + live 30 days
    live_rows = parse_dsd(read_live("daily-solar-indices.txt", live_dir))
    live = pd.DataFrame(live_rows)
    live["date"] = pd.to_datetime(live["date"])
    live = live.set_index("date")
    try:
        dsd = load_dsd(HERE / "data" / "raw" / "dsd")
        dsd = pd.concat([dsd, live])
        dsd = dsd[~dsd.index.duplicated(keep="last")].sort_index()
        dsd = dsd.reindex(pd.date_range(dsd.index.min(), dsd.index.max(), freq="D"))
    except SystemExit:
        print("No archive in data/raw/dsd, so only the last 30 days are used; 'days since the last M/X flare' tops out at 30.")
        dsd = live.reindex(pd.date_range(live.index.min(), live.index.max(), freq="D"))
    last_day = live.index.max()

    srs_text = read_live("srs.txt", live_dir)
    issued = parse_issue_date(srs_text)
    srs_valid_day = pd.Timestamp(issued) - pd.Timedelta(days=1) if issued else last_day
    note = None
    if srs_valid_day != last_day:
        note = (f"Latest region summary describes {srs_valid_day:%Y-%m-%d}; daily data ends "
                f"{last_day:%Y-%m-%d}. The forecast uses both as they are.")
    # the newest region summary always stands for the newest day
    srs = pd.DataFrame([srs_day_features(parse_srs(srs_text))], index=[last_day])

    table = build(dsd, srs)
    day = last_day
    row = table.loc[[day], feats]

    out = {"issued_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
           "data_through_utc": f"{day:%Y-%m-%d}T24:00Z", "model": "TSWI gradient boosting v1",
           "note": note, "forecasts": [], "drivers": {}}
    for c in CLASSES:
        for k in HORIZONS:
            path = HERE / "models" / f"flare_{c}_d{k}.txt"
            if not path.exists():
                continue
            booster = lgb.Booster(model_file=str(path))
            p = float(booster.predict(row)[0])
            out["forecasts"].append({"class": c, "or_bigger": True, "day": k,
                                     "date_utc": f"{day + pd.Timedelta(days=k):%Y-%m-%d}",
                                     "probability": round(p, 3)})
            if k == 1:  # what pushed the day-1 odds up or down (log-odds contributions)
                contrib = booster.predict(row, pred_contrib=True)[0][:-1]
                known = [i for i in np.argsort(-np.abs(contrib)) if not pd.isna(row.iloc[0, i])]
                order = known[:5]
                out["drivers"][c] = [{"feature": feats[i], "label": NICE.get(feats[i], feats[i]),
                                      "value": round(float(row.iloc[0, i]), 3),
                                      "effect": "raises" if contrib[i] > 0 else "lowers",
                                      "weight": round(float(contrib[i]), 3)} for i in order]
    dest = Path(args.out)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(out, indent=1))
    for f in out["forecasts"]:
        what = "X" if f["class"] == "X" else f"{f['class']} or bigger"
        print(f"{what} on {f['date_utc']}: {f['probability']:.0%}")
    print(f"Saved {dest}")


if __name__ == "__main__":
    main()
