param(
  [int]$Port = 7788,
  [string]$BindHost = "127.0.0.1"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

$Py = Join-Path $Root ".venv\Scripts\python.exe"
if (-not (Test-Path $Py)) {
  $FallbackPy = "D:\Fux\fux-manager\.venv\Scripts\python.exe"
  if (Test-Path $FallbackPy) {
    $Py = $FallbackPy
  } else {
    $Py = "python"
  }
}

Write-Host "Starting FuxRead-M on http://${BindHost}:${Port} using $Py" -ForegroundColor Cyan
& $Py -m uvicorn main:app --app-dir server --host $BindHost --port $Port
