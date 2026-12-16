"""Download the NOAA archive files the flare model trains on.

Saves into data/raw/ next to this script (dsd/, srs/, rsga/). Files already on
disk are skipped, so you can stop it and run it again to carry on.

    python download.py                # 1996 to today
    python download.py --start 2010   # fewer years, faster
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import time
from datetime import date, timedelta
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
RAW = HERE / "data" / "raw"
NCEI = "https://www.ngdc.noaa.gov/stp/space-weather/swpc-products"
DSD_URL = NCEI + "/annual_reports/daily_solar_indices_summaries/daily_solar_data/{name}"
SRS_URL = NCEI + "/daily_reports/solar_region_summaries/{y:04d}/{m:02d}/{y:04d}{m:02d}{d:02d}SRS.txt"
RSGA_URL = NCEI + "/daily_reports/reports_solar_geophysical_activity/{y:04d}/{m:02d}/{y:04d}{m:02d}{d:02d}RSGA.txt"
HEADERS = {"User-Agent": "tswi-flare-model/1.0"}


def dsd_names(start: int, end: int) -> list[str]:
    """NCEI keeps whole-year files to 2017 and quarterly files from 2018."""
    names = []
    for y in range(start, end + 1):
        if y <= 2017:
            names.append(f"{y}_DSD.txt")
        else:
            names += [f"{y}Q{q}_DSD.txt" for q in range(1, 5)]
    return names


def fetch(session: requests.Session, url: str, dest: Path) -> str:
    if dest.exists() and dest.stat().st_size > 0:
        return "cached"
    for attempt in range(4):
        try:
            r = session.get(url, headers=HEADERS, timeout=30)
            if r.status_code == 404:
                return "missing"
            r.raise_for_status()
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(r.content)
            return "ok"
        except requests.RequestException:
            time.sleep(2 * (attempt + 1))
    return "failed"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", type=int, default=1996)
    ap.add_argument("--end", type=int, default=date.today().year)
    ap.add_argument("--workers", type=int, default=4, help="parallel downloads (be polite to NOAA)")
    ap.add_argument("--skip-rsga", action="store_true", help="skip NOAA's own forecasts (only needed for the comparison)")
    args = ap.parse_args()

    jobs: list[tuple[str, Path]] = []
    for name in dsd_names(args.start, args.end):
        jobs.append((DSD_URL.format(name=name), RAW / "dsd" / name))
    d = date(args.start, 1, 1)
    last = min(date(args.end, 12, 31), date.today())
    while d <= last:
        kw = dict(y=d.year, m=d.month, d=d.day)
        jobs.append((SRS_URL.format(**kw), RAW / "srs" / f"{d:%Y}" / f"{d:%Y%m%d}SRS.txt"))
        if not args.skip_rsga:
            jobs.append((RSGA_URL.format(**kw), RAW / "rsga" / f"{d:%Y}" / f"{d:%Y%m%d}RSGA.txt"))
        d += timedelta(days=1)

    print(f"{len(jobs)} files to check, saving under {RAW}")
    tally: dict[str, int] = {}
    failed: list[str] = []
    with requests.Session() as s, cf.ThreadPoolExecutor(args.workers) as pool:
        futures = {pool.submit(fetch, s, url, dest): url for url, dest in jobs}
        for i, fut in enumerate(cf.as_completed(futures), 1):
            status = fut.result()
            tally[status] = tally.get(status, 0) + 1
            if status == "failed":
                failed.append(futures[fut])
            if i % 500 == 0 or i == len(jobs):
                print(f"  {i}/{len(jobs)}  {tally}")
    if failed:
        (RAW / "failed.txt").write_text("\n".join(failed))
        print(f"{len(failed)} downloads failed; run the script again to retry them (list in data/raw/failed.txt)")
    print("Done.")


if __name__ == "__main__":
    main()
