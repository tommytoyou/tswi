"""Parsers for the NOAA SWPC text products used by the flare model.

DSD  = Daily Solar Data (radio flux, sunspots, X-ray background, daily C/M/X flare counts)
SRS  = Solar Region Summary (one line per numbered sunspot region, McIntosh class, magnetic type)
RSGA = Report of Solar-Geophysical Activity (holds NOAA's own M and X probabilities)

All functions take text, so the same code reads the NCEI archive files and the
live files on services.swpc.noaa.gov.
"""
from __future__ import annotations

import math
import re
from datetime import date, datetime, timedelta

NAN = float("nan")
MONTHS = {m: i for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], start=1)}


def xray_class_to_flux(token: str) -> float:
    """'C2.2' -> 2.2e-6 W/m2. Missing ('*', '-999', 'A0.0') -> NaN."""
    token = token.strip().upper()
    m = re.fullmatch(r"([ABCMX])(\d+(?:\.\d+)?)", token)
    if not m:
        return NAN
    scale = {"A": 1e-8, "B": 1e-7, "C": 1e-6, "M": 1e-5, "X": 1e-4}[m.group(1)]
    value = float(m.group(2)) * scale
    return value if value > 0 else NAN


def _num(token: str) -> float:
    try:
        v = float(token)
    except ValueError:
        return NAN
    return NAN if v <= -999 else v


def parse_dsd(text: str) -> list[dict]:
    """Rows of a DSD file (annual, quarterly, or the live 30-day file)."""
    rows = []
    for line in text.splitlines():
        if not re.match(r"^\d{4}\s+\d{1,2}\s+\d{1,2}\s", line):
            continue
        t = line.split()
        if len(t) < 12:
            continue
        try:
            d = date(int(t[0]), int(t[1]), int(t[2]))
        except ValueError:
            continue
        counts = [_num(x) for x in t[9:12]]
        rows.append({
            "date": d,
            "f107": _num(t[3]),
            "ssn": _num(t[4]),
            "area": _num(t[5]),
            "new_regions": _num(t[6]),
            "xray_bkgd": xray_class_to_flux(t[8]),
            "n_c": counts[0],
            "n_m": counts[1],
            "n_x": counts[2],
        })
    return rows


def parse_issue_date(text: str) -> date | None:
    """Issue date from ':Issued: 2024 May 10 0030 UTC' (SRS, RSGA) style headers."""
    m = re.search(r":Issued:\s*(\d{4})\s+([A-Za-z]{3})\s+(\d{1,2})", text)
    if m:
        return date(int(m.group(1)), MONTHS[m.group(2).lower()], int(m.group(3)))
    m = re.search(r"Issued at \d{4}Z on (\d{1,2}) ([A-Za-z]{3}) (\d{4})", text, re.I)
    if m:
        return date(int(m.group(3)), MONTHS[m.group(2).lower()], int(m.group(1)))
    return None


SRS_ROW = re.compile(
    r"^\s*(\d{4,5})\s+([NS])(\d{2})([EW])(\d{2})\s+(\d{1,3})\s+(\d{1,4})\s+"
    r"([A-Za-z]{3})\s+(\d{1,3})\s+(\d{1,3})\s*([A-Za-z\-]*)")


def parse_srs(text: str) -> list[dict]:
    """Section I (regions with sunspots) of an SRS file."""
    regions = []
    in_section = False
    for line in text.splitlines():
        s = line.strip()
        if re.match(r"^I\.\s", s):
            in_section = True
            continue
        if re.match(r"^(IA|II)\.", s):
            in_section = False
            continue
        if not in_section:
            continue
        m = SRS_ROW.match(line)
        if not m:
            continue
        z = m.group(8)
        lon = int(m.group(5)) * (1 if m.group(4).upper() == "W" else -1)  # + = west of central meridian
        regions.append({
            "region": int(m.group(1)),
            "lat": int(m.group(3)) * (1 if m.group(2).upper() == "N" else -1),
            "cmd": lon,
            "area": int(m.group(7)),
            "zurich": z[0].upper(),
            "penumbra": z[1].lower(),
            "compact": z[2].lower(),
            "extent": int(m.group(9)),
            "n_spots": int(m.group(10)),
            "mag": m.group(11).lower(),
        })
    return regions


def parse_rsga_probs(text: str, issue: date) -> list[dict]:
    """NOAA M and X probabilities for days 1-3 after the RSGA issue date.

    NOAA issues the RSGA at 2200 UTC, so day 1 is the next UTC day.
    """
    out = []
    day1 = issue + timedelta(days=1)
    m = re.search(r"Event probabilities\s+(\d{1,2})\s*([A-Za-z]{3})", text, re.I)
    if m:
        try:
            cand = date(issue.year, MONTHS[m.group(2).lower()], int(m.group(1)))
            if cand < issue - timedelta(days=2):  # year rollover (Dec 31 -> Jan 01)
                cand = date(issue.year + 1, cand.month, cand.day)
            day1 = cand
        except (KeyError, ValueError):
            pass
    for cls in ("M", "X"):
        m = re.search(rf"Class\s+{cls}\s+(\d{{1,3}})\s*/\s*(\d{{1,3}})\s*/\s*(\d{{1,3}})", text, re.I)
        if not m:
            continue
        for k in range(3):
            out.append({"cls": cls, "horizon": k + 1,
                        "target_date": day1 + timedelta(days=k),
                        "prob": int(m.group(k + 1)) / 100.0})
    return out


def date_from_filename(name: str) -> date | None:
    m = re.search(r"(\d{4})(\d{2})(\d{2})", name)
    if not m:
        return None
    try:
        return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def safe_log10(x: float) -> float:
    return math.log10(x) if x and x > 0 and not math.isnan(x) else NAN
