"""Explain the latest forecast in plain words with a small local Ollama model.

The model only rewords: the odds come from the gradient boosting models, and
the explanation is checked so it can't invent or change a percentage. If
Ollama isn't running, or the wording fails the check, a fixed template is used.

    python explain.py                       # uses llama3.2:3b
    python explain.py --model qwen2.5:3b
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
OLLAMA = "http://localhost:11434/api/chat"
NAMES = {"C": "C-class or bigger", "M": "M-class or bigger", "X": "X-class"}


def facts(fc: dict) -> str:
    lines = [f"Data through {fc['data_through_utc']}."]
    for f in fc["forecasts"]:
        lines.append(f"- {NAMES[f['class']]} flare on {f['date_utc']} (day {f['day']}): {round(f['probability'] * 100)}%")
    for c, drv in fc.get("drivers", {}).items():
        parts = [f"{d['label']} {d['effect']} the odds" for d in drv[:3]]
        lines.append(f"Main reasons for the day 1 {NAMES[c]} odds: " + "; ".join(parts) + ".")
    if fc.get("note"):
        lines.append(fc["note"])
    return "\n".join(lines)


def template(fc: dict) -> str:
    d1 = {f["class"]: round(f["probability"] * 100) for f in fc["forecasts"] if f["day"] == 1}
    s = (f"For {fc['forecasts'][0]['date_utc']} the model gives a {d1.get('C', '?')}% chance of a C-class or bigger flare, "
         f"{d1.get('M', '?')}% for M-class or bigger and {d1.get('X', '?')}% for X-class.")
    drv = fc.get("drivers", {}).get("M", [])[:2]
    if drv:
        s += " The M-class odds are mostly driven by " + " and ".join(f"{d['label']} ({d['effect']})" for d in drv) + "."
    return s


def allowed_numbers(fc: dict) -> set[int]:
    return {round(f["probability"] * 100) for f in fc["forecasts"]}


def check(text: str, fc: dict) -> bool:
    """Every percentage in the text must be one the model produced."""
    found = {int(x) for x in re.findall(r"(\d{1,3})\s*(?:%|percent)", text)}
    return bool(text.strip()) and found <= allowed_numbers(fc)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="llama3.2:3b")
    ap.add_argument("--forecast", default=str(HERE / "output" / "forecast_latest.json"))
    args = ap.parse_args()
    fc = json.loads(Path(args.forecast).read_text())

    prompt = ("You explain space weather forecasts to satellite and radio operators. Using ONLY the facts below, "
              "write 3 short sentences in plain English: the chance of a flare tomorrow, how it changes over the next "
              "days, and the main reasons. Use only the percentages given. Do not add numbers, advice or anything else.\n\n"
              + facts(fc))
    text, source = None, "template"
    try:
        r = requests.post(OLLAMA, timeout=120, json={
            "model": args.model, "stream": False, "options": {"temperature": 0.2},
            "messages": [{"role": "user", "content": prompt}]})
        r.raise_for_status()
        candidate = r.json()["message"]["content"].strip()
        if check(candidate, fc):
            text, source = candidate, f"ollama:{args.model}"
        else:
            print("Ollama's wording changed or added a number, so the template is used instead.")
    except (requests.RequestException, KeyError, ValueError) as e:
        print(f"Ollama not reachable ({e.__class__.__name__}); using the template.")
    if text is None:
        text = template(fc)

    fc["explanation"] = {"text": text, "source": source}
    out = Path(args.forecast).with_name("forecast_latest_explained.json")
    out.write_text(json.dumps(fc, indent=1))
    print(text)
    print(f"Saved {out}")


if __name__ == "__main__":
    main()
