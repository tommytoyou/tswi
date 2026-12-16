"""Write FAKE NOAA-format files so the whole pipeline can be tested without internet.

The numbers are invented (a made-up solar cycle). Scores from this data say only
that the code runs end to end, nothing about real forecasting skill.

    python tests/make_synthetic.py --out tests/synthetic
"""
import argparse
import math
import random
from datetime import date, timedelta
from pathlib import Path

DSD_HEAD = """:Product: Daily Solar Data         {name}
#
#                         Sunspot       Stanford GOES15
#           Radio  SESC     Area          Solar  X-Ray  ------ Flares ------
#           Flux  Sunspot  10E-6   New     Mean  Bkgd    X-Ray      Optical
#  Date     10.7cm Number  Hemis. Regions Field  Flux   C  M  X  S  1  2  3
#---------------------------------------------------------------------------
"""


def xclass(flux):
    for letter, s in (("X", 1e-4), ("M", 1e-5), ("C", 1e-6), ("B", 1e-7), ("A", 1e-8)):
        if flux >= s:
            return f"{letter}{flux / s:.1f}"
    return "A0.0"


def poisson(lam, rng):
    l, k, p = math.exp(-lam), 0, 1.0
    while True:
        p *= rng.random()
        if p <= l:
            return k
        k += 1


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="tests/synthetic")
    ap.add_argument("--start", type=int, default=1996)
    ap.add_argument("--end", type=int, default=2026)
    args = ap.parse_args()
    rng = random.Random(7)
    out = Path(args.out)
    raw = out / "raw"
    regions, next_id = [], 8000
    dsd_lines = {}
    d, last = date(args.start, 1, 1), date(args.end, 11, 30)
    noise = 0.0
    while d <= last:
        t = (d - date(1996, 5, 1)).days / 365.25
        cycle = max(0.0, math.sin(math.pi * (t % 11) / 11)) ** 2
        noise = 0.9 * noise + rng.gauss(0, 0.15)
        act = max(0.0, cycle + noise)
        # regions: rotate, grow, decay, appear
        for r in regions:
            r["cmd"] += 13
            r["area"] = max(10, int(r["area"] * rng.uniform(0.85, 1.2)))
        regions = [r for r in regions if r["cmd"] < 90 and r["area"] > 15]
        for _ in range(poisson(1.2 * act + 0.05, rng)):
            delta = rng.random() < 0.08 * act
            regions.append({"id": next_id % 10000, "cmd": rng.randint(-80, 40), "lat": rng.randint(-30, 30),
                            "area": rng.randint(20, 400 if not delta else 1200), "delta": delta,
                            "gamma": delta or rng.random() < 0.15 * act})
            next_id += 1
        area = sum(r["area"] for r in regions)
        dmass = sum(r["area"] for r in regions if r["delta"]) / 1000
        lam_c, lam_m, lam_x = 0.3 + 4 * act + 3 * dmass, 0.02 + 0.5 * act ** 2 + 1.5 * dmass, 0.002 + 0.3 * dmass ** 2
        nc, nm, nx = poisson(lam_c, rng), poisson(lam_m, rng), poisson(lam_x, rng)
        f107 = int(68 + 150 * act + rng.gauss(0, 5))
        ssn = int(10 * len(regions) + sum(1 for _ in regions) * 3)
        bkgd = xclass(1e-7 * (1 + 20 * act)) if d.year < 2020 else "*"
        dsd_lines.setdefault(d.year if d.year <= 2017 else f"{d.year}Q{(d.month - 1) // 3 + 1}", []).append(
            f"{d:%Y %m %d}  {f107:3d}    {ssn:3d}     {area:4d}      {rng.randint(0, 3)}    -999   {bkgd:>4}"
            f"  {nc:2d} {nm:2d} {nx:2d}  0  0  0  0")
        # SRS issued next day 0030 describing today
        issue = d + timedelta(days=1)
        lines = [":Product: SRS", f":Issued: {issue:%Y %b %d} 0030 UTC",
                 f"I.  Regions with Sunspots.  Locations Valid at {d:%d}/2400Z", "Nmbr Location  Lo  Area  Z   LL   NN Mag Type"]
        for r in regions:
            z = ("F" if r["area"] > 800 else "E" if r["area"] > 400 else "D" if r["area"] > 150 else "C") + \
                ("k" if r["delta"] else "a") + ("c" if r["delta"] else "o")
            mag = "Beta-Gamma-Delta" if r["delta"] else "Beta-Gamma" if r["gamma"] else "Beta"
            ew = "W" if r["cmd"] >= 0 else "E"
            lines.append(f"{r['id']:04d} {'N' if r['lat'] >= 0 else 'S'}{abs(r['lat']):02d}{ew}{abs(r['cmd']):02d}   100  "
                         f"{r['area']:04d} {z}  08   {max(1, r['area'] // 30):02d} {mag}")
        lines.append("IA. H-alpha Plages without Spots.")
        p_srs = raw / "srs" / f"{issue:%Y}" / f"{issue:%Y%m%d}SRS.txt"
        p_srs.parent.mkdir(parents=True, exist_ok=True)
        p_srs.write_text("\n".join(lines) + "\n")
        # RSGA: a crude "forecaster" that knows activity
        pm = min(0.99, 1 - math.exp(-lam_m * 0.9)); px = min(0.99, 1 - math.exp(-lam_x * 0.9))
        nxt = d + timedelta(days=1)
        rs = (f"III.  Event probabilities {nxt:%d %b}-{nxt + timedelta(days=2):%d %b}\n"
              f"Class M    {int(pm * 100):02d}/{int(pm * 95):02d}/{int(pm * 90):02d}\n"
              f"Class X    {int(px * 100):02d}/{int(px * 95):02d}/{int(px * 90):02d}\n")
        p_rs = raw / "rsga" / f"{d:%Y}" / f"{d:%Y%m%d}RSGA.txt"
        p_rs.parent.mkdir(parents=True, exist_ok=True)
        p_rs.write_text(rs)
        if d == last:
            live = out / "live"
            live.mkdir(parents=True, exist_ok=True)
            (live / "srs.txt").write_text("\n".join(lines) + "\n")
        d += timedelta(days=1)
    (raw / "dsd").mkdir(parents=True, exist_ok=True)
    for key, rows in dsd_lines.items():
        name = f"{key}_DSD.txt"
        (raw / "dsd" / name).write_text(DSD_HEAD.format(name=name) + "\n".join(rows) + "\n")
    last30 = [l for rows in dsd_lines.values() for l in rows][-30:]
    (out / "live" / "daily-solar-indices.txt").write_text(DSD_HEAD.format(name="DSD.txt") + "\n".join(last30) + "\n")
    print(f"Fake data written to {out}")


if __name__ == "__main__":
    main()
