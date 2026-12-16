"""Turn the raw NOAA files into one table: one row per day D, with features known
by the end of day D (UTC) and labels for days D+1, D+2 and D+3.

    python features.py          # reads data/raw, writes data/features.csv
"""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import pandas as pd

from parsers import date_from_filename, parse_dsd, parse_issue_date, parse_rsga_probs, parse_srs

HERE = Path(__file__).resolve().parent
CLASSES = ("C", "M", "X")
HORIZONS = (1, 2, 3)


# ---------------------------------------------------------------- loading
def load_dsd(dsd_dir: Path) -> pd.DataFrame:
    rows = []
    for f in sorted(dsd_dir.glob("*.txt")):
        rows += parse_dsd(f.read_text(errors="replace"))
    if not rows:
        raise SystemExit(f"No DSD rows found in {dsd_dir}. Run download.py first.")
    df = pd.DataFrame(rows).drop_duplicates("date", keep="last")
    df["date"] = pd.to_datetime(df["date"])
    df = df.set_index("date").sort_index()
    return df.reindex(pd.date_range(df.index.min(), df.index.max(), freq="D"))


def srs_day_features(regions: list[dict]) -> dict:
    """Full-disk summary of the numbered regions on one day."""
    f = {
        "srs_n_regions": len(regions),
        "srs_total_area": 0, "srs_max_area": 0, "srs_total_spots": 0, "srs_max_spots": 0,
        "srs_max_extent": 0, "srs_n_beta": 0, "srs_n_gamma": 0, "srs_n_delta": 0,
        "srs_area_delta": 0, "srs_area_gamma": 0,
        "srs_n_zurich_d": 0, "srs_n_zurich_e": 0, "srs_n_zurich_f": 0,
        "srs_n_pen_k": 0, "srs_n_pen_h": 0, "srs_n_compact_c": 0, "srs_n_compact_i": 0,
        "srs_n_fkc_like": 0, "srs_n_east_limb": 0, "srs_area_visible": 0,
    }
    for r in regions:
        f["srs_total_area"] += r["area"]
        f["srs_max_area"] = max(f["srs_max_area"], r["area"])
        f["srs_total_spots"] += r["n_spots"]
        f["srs_max_spots"] = max(f["srs_max_spots"], r["n_spots"])
        f["srs_max_extent"] = max(f["srs_max_extent"], r["extent"])
        mag = r["mag"]
        if "beta" in mag:
            f["srs_n_beta"] += 1
        if "gamma" in mag:
            f["srs_n_gamma"] += 1
            f["srs_area_gamma"] += r["area"]
        if "delta" in mag:
            f["srs_n_delta"] += 1
            f["srs_area_delta"] += r["area"]
        z = r["zurich"]
        if z in "DEF":
            f[f"srs_n_zurich_{z.lower()}"] += 1
        if r["penumbra"] in "kh":
            f[f"srs_n_pen_{r['penumbra']}"] += 1
        if r["compact"] in "ci":
            f[f"srs_n_compact_{r['compact']}"] += 1
        # large, asymmetric, compact groups (Dkc/Ekc/Fkc and similar) flare most often
        if z in "DEF" and r["penumbra"] in "kh" and r["compact"] in "ci":
            f["srs_n_fkc_like"] += 1
        if r["cmd"] <= -60:  # near the east limb, rotating into view
            f["srs_n_east_limb"] += 1
        if abs(r["cmd"]) <= 75:  # flares here are seen from Earth over the next days
            f["srs_area_visible"] += r["area"]
    return f


def load_srs(srs_dir: Path) -> pd.DataFrame:
    """SRS issued 0030 UTC on day N describes the disk at 2400 UTC of day N-1."""
    rows = []
    for f in sorted(srs_dir.rglob("*SRS*.txt")):
        text = f.read_text(errors="replace")
        issued = date_from_filename(f.name) or parse_issue_date(text)
        if issued is None:
            continue
        feats = srs_day_features(parse_srs(text))
        feats["date"] = pd.Timestamp(issued) - pd.Timedelta(days=1)
        rows.append(feats)
    if not rows:
        return pd.DataFrame()
    return pd.DataFrame(rows).drop_duplicates("date", keep="last").set_index("date").sort_index()


def load_noaa_probs(rsga_dir: Path) -> pd.DataFrame:
    """NOAA's published probabilities, one column per class and horizon, indexed by issue day D."""
    rows = []
    for f in sorted(rsga_dir.rglob("*RSGA*.txt")):
        issued = date_from_filename(f.name)
        if issued is None:
            continue
        for p in parse_rsga_probs(f.read_text(errors="replace"), issued):
            rows.append({"date": pd.Timestamp(issued), "col": f"noaa_{p['cls']}_d{p['horizon']}", "prob": p["prob"]})
    if not rows:
        return pd.DataFrame()
    df = pd.DataFrame(rows).drop_duplicates(["date", "col"], keep="last")
    return df.pivot(index="date", columns="col", values="prob").sort_index()


# ---------------------------------------------------------------- features
def _days_since(event: pd.Series, cap: int = 365) -> pd.Series:
    out, last = [], None
    for i, (_, v) in enumerate(event.items()):
        if v:
            last = i
        out.append(cap if last is None else min(cap, i - last))
    return pd.Series(out, index=event.index, dtype=float)


def build(dsd: pd.DataFrame, srs: pd.DataFrame) -> pd.DataFrame:
    df = pd.DataFrame(index=dsd.index)
    for col in ("f107", "ssn", "area", "new_regions"):
        df[col] = dsd[col]
    # X-ray background is left out on purpose: recent DSD files list it as "*", so the model
    # would learn "missing = recent years" instead of anything about the Sun.
    for c in CLASSES:
        n = dsd[f"n_{c.lower()}"]
        df[f"n_{c.lower()}_today"] = n
        for w in (3, 7, 27):
            df[f"n_{c.lower()}_{w}d"] = n.rolling(w, min_periods=1).sum()
    # flare index: weights each class by roughly its energy
    fi = dsd["n_c"].fillna(0) + 10 * dsd["n_m"].fillna(0) + 100 * dsd["n_x"].fillna(0)
    df["flare_index_3d"] = np.log1p(fi.rolling(3, min_periods=1).sum())
    df["flare_index_27d"] = np.log1p(fi.rolling(27, min_periods=1).sum())
    df["days_since_m"] = _days_since((dsd["n_m"].fillna(0) + dsd["n_x"].fillna(0)) > 0)
    df["days_since_x"] = _days_since(dsd["n_x"].fillna(0) > 0)
    df["f107_27d_mean"] = dsd["f107"].rolling(27, min_periods=7).mean()
    df["f107_change_3d"] = dsd["f107"] - dsd["f107"].shift(3)
    df["area_change_1d"] = dsd["area"] - dsd["area"].shift(1)

    if not srs.empty:
        srs = srs.reindex(df.index)
        df = df.join(srs)  # same-day region summary only, so a live run needs just today's srs.txt

    # labels: was there at least one flare of this class or bigger on day D+k?
    ge = {
        "C": dsd["n_c"] + dsd["n_m"] + dsd["n_x"],
        "M": dsd["n_m"] + dsd["n_x"],
        "X": dsd["n_x"],
    }
    for c in CLASSES:
        for k in HORIZONS:
            future = ge[c].shift(-k)
            df[f"y_{c}_d{k}"] = np.where(future.isna(), np.nan, (future > 0).astype(float))
    return df


def feature_columns(df: pd.DataFrame) -> list[str]:
    return [c for c in df.columns if not c.startswith(("y_", "noaa_"))]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", default=str(HERE / "data" / "raw"))
    ap.add_argument("--out", default=str(HERE / "data" / "features.csv"))
    args = ap.parse_args()
    raw = Path(args.raw)
    dsd = load_dsd(raw / "dsd")
    srs = load_srs(raw / "srs")
    df = build(dsd, srs)
    noaa = load_noaa_probs(raw / "rsga")
    if not noaa.empty:
        df = df.join(noaa.reindex(df.index))
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(out, index_label="date")
    print(f"Wrote {len(df)} days x {len(feature_columns(df))} features to {out}")
    print(f"  DSD days {dsd.index.min():%Y-%m-%d} to {dsd.index.max():%Y-%m-%d}, SRS days {len(srs)}, NOAA forecast days {len(noaa)}")


if __name__ == "__main__":
    main()
