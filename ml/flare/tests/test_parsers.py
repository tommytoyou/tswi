"""Parser checks. DSD samples are copied from NCEI files; SRS and RSGA samples follow
NOAA's layout with illustrative values. Run from ml/flare:  python -m pytest tests"""
import sys
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from parsers import parse_dsd, parse_issue_date, parse_rsga_probs, parse_srs, xray_class_to_flux  # noqa: E402

FX = HERE / "fixtures"


def test_dsd_2003():
    rows = parse_dsd((FX / "2003_DSD_sample.txt").read_text())
    assert len(rows) == 4
    r = rows[2]
    assert r["date"] == date(2003, 10, 28) and r["n_c"] == 5 and r["n_m"] == 0 and r["n_x"] == 1
    assert abs(r["xray_bkgd"] - 3.2e-6) < 1e-12 and r["f107"] == 274


def test_dsd_missing_background():
    rows = parse_dsd((FX / "2024Q2_DSD_sample.txt").read_text())
    assert len(rows) == 2 and rows[0]["xray_bkgd"] != rows[0]["xray_bkgd"]  # NaN
    assert rows[0]["n_m"] == 1


def test_xray():
    assert xray_class_to_flux("X1.0") == 1e-4
    assert xray_class_to_flux("*") != xray_class_to_flux("*")


def test_srs_modern():
    text = (FX / "20240510SRS.txt").read_text()
    regs = parse_srs(text)
    assert [r["region"] for r in regs] == [3663, 3664, 3672, 3666]
    big = regs[1]
    assert big["zurich"] == "F" and big["penumbra"] == "k" and big["compact"] == "c"
    assert "delta" in big["mag"] and big["n_spots"] == 81 and big["cmd"] == 34
    assert regs[2]["cmd"] == -58
    assert parse_issue_date(text) == date(2024, 5, 10)


def test_srs_uppercase_old_style():
    regs = parse_srs((FX / "19970101SRS.txt").read_text())
    assert len(regs) == 1 and regs[0]["zurich"] == "D" and regs[0]["mag"] == "beta"


def test_rsga():
    p = parse_rsga_probs((FX / "20240510RSGA.txt").read_text(), date(2024, 5, 10))
    m1 = [x for x in p if x["cls"] == "M" and x["horizon"] == 1][0]
    assert m1["prob"] == 0.95 and m1["target_date"] == date(2024, 5, 11)
    x3 = [x for x in p if x["cls"] == "X" and x["horizon"] == 3][0]
    assert x3["prob"] == 0.75 and x3["target_date"] == date(2024, 5, 13)


def test_rsga_year_rollover():
    p = parse_rsga_probs((FX / "20241231RSGA.txt").read_text(), date(2024, 12, 31))
    assert p[0]["target_date"] == date(2025, 1, 1)
