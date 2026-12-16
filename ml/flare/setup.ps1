# One-time setup and first run of the TSWI flare model on Windows.
# Run from this folder:  powershell -ExecutionPolicy Bypass -File setup.ps1
# Everything stays inside this folder (.venv, data, models, reports, output).
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

function Step($name, [scriptblock]$cmd) {
    Write-Host "`n=== $name ===" -ForegroundColor Cyan
    & $cmd
    if ($LASTEXITCODE -ne 0) { Write-Host "Stopped at: $name" -ForegroundColor Red; exit 1 }
}

$py = $null
if (Get-Command py -ErrorAction SilentlyContinue) { $py = "py" }
elseif (Get-Command python -ErrorAction SilentlyContinue) { $py = "python" }
if (-not $py) { Write-Host "Python isn't installed. Install Python 3.12 from python.org, then run this again." -ForegroundColor Red; exit 1 }

if (-not (Test-Path ".venv")) { Step "Create Python environment (.venv)" { & $py -m venv .venv } }
$vpy = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"

Step "Install packages" { & $vpy -m pip install --quiet --upgrade pip; & $vpy -m pip install --quiet -r requirements.txt }
Step "Check the parsers" { & $vpy -m pytest -q tests }
Step "Download NOAA archive (about 22,000 files; safe to stop and rerun)" { & $vpy download.py }
Step "Build features" { & $vpy features.py }
Step "Train and test (scores in reports\skill_report.md)" { & $vpy train.py }
Step "Today's forecast (output\forecast_latest.json)" { & $vpy forecast.py }
Step "Plain-words explanation with Ollama" { & $vpy explain.py --model gemma3:4b }

Write-Host "`nDone. Scores: $PSScriptRoot\reports\skill_report.md" -ForegroundColor Green
