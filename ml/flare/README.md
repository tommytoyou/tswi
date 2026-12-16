# TSWI flare forecasting (gradient boosting, runs on a normal PC)

Daily odds of a **C-class or bigger**, **M-class or bigger** and **X-class** solar flare for the next
three UTC days, from NOAA's own public records. Training takes a minute or two on a laptop CPU;
no graphics card is needed. A small local Ollama model turns each forecast into plain words.

## How it works

| Step | Script | Reads | Writes |
|---|---|---|---|
| 1 | `download.py` | NOAA archive at NCEI (1996 on) | `data/raw/dsd`, `data/raw/srs`, `data/raw/rsga` |
| 2 | `features.py` | `data/raw` | `data/features.csv` |
| 3 | `train.py` | `data/features.csv` | `models/*.txt`, `reports/skill_report.md` |
| 4 | `forecast.py` | live NOAA text files + `models/` | `output/forecast_latest.json` |
| 5 | `explain.py` | `output/forecast_latest.json` + Ollama | `output/forecast_latest_explained.json` |

**Data (all public NOAA SWPC products, archived by NCEI):**
- *Daily Solar Data (DSD)*: daily radio flux, sunspot number and area, and the count of C, M and X
  flares each day. The flare counts are the labels.
- *Solar Region Summary (SRS)*: every numbered sunspot region each day, with its McIntosh class,
  area, spot count and magnetic type (alpha, beta, gamma, delta).
- *Report of Solar-Geophysical Activity (RSGA)*: NOAA's own published M and X probabilities, used
  only to compare against.

**Features** (all known by 24:00 UTC on day D): radio flux and its 27-day mean, sunspot number and
area, recent C/M/X counts (1, 3, 7, 27 days), a weighted flare index, days since the last M and X
flare, and region features: number of regions, largest and total area, gamma and delta regions and
their area, large compact asymmetric groups (Dkc/Ekc/Fkc-like), regions at the east limb.

**Model:** LightGBM, one small model per class and day ahead (9 models). Training years 1996–2014,
2015–2018 to pick the model size, **test years 2019 onward never seen in training**. Scores:
Brier score and Brier skill score against climatology, a persistence baseline, ROC AUC, TSS and
HSS, a reliability table, and the same scores for NOAA's published M and X odds on the same days.

**Explanations:** `explain.py` gives the numbers and the top reasons (from LightGBM's per-feature
contributions) to a 3B Ollama model and asks for three plain sentences. If the reply contains any
percentage the model didn't produce, it is thrown away and a fixed template is used.

## Known limits
- Full-disk daily odds, not per region. Region-level odds are a later step.
- NOAA's GOES-16 era (from about 2020) reports X-ray flux without the old 0.7 scaling factor, so
  C-class counts after 2020 run somewhat higher than before. The test years sit on that side.
- SDO/HMI SHARP magnetic parameters (2010 on) are a possible upgrade; they need a much larger download.

## Run it (Windows)
Quickest: from this folder run `powershell -ExecutionPolicy Bypass -File setup.ps1`, which does all the steps below.

Folder used below: `C:\Users\tommy\tswi-ml\ml\flare`. Results land in its `data`, `models`,
`reports` and `output` subfolders.

```
cd C:\Users\tommy\tswi-ml\ml\flare
py -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python download.py
python features.py
python train.py
ollama list
python forecast.py
python explain.py
```

`ollama list` shows the models already on the PC. The default is gemma3:4b. If that isn't listed, run `ollama pull gemma3:4b`; to use another one, run `python explain.py --model NAME`.

`download.py` fetches about 22,000 small files; it can be stopped and run again and will carry on.

## Tests
`python -m pytest tests` checks the parsers. `python tests/make_synthetic.py` writes made-up
NOAA-format files to `tests/synthetic` for testing the whole pipeline without internet; scores from
that data mean nothing about real skill.
