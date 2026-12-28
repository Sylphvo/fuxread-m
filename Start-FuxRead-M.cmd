@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
title FuxRead-M - Local Server

cd /d "%~dp0"

set "PORT=7788"
set "BIND_HOST=127.0.0.1"
set "APP_URL=http://localhost:%PORT%"
set "NO_BROWSER=0"
if /I "%~1"=="--no-browser" set "NO_BROWSER=1"

:: Tim Python phu hop (.venv cua project -> .venv fux-manager -> python he thong)
set "PY="
if exist "%~dp0.venv\Scripts\python.exe" (
    set "PY=%~dp0.venv\Scripts\python.exe"
) else if exist "D:\Fux\fux-manager\.venv\Scripts\python.exe" (
    set "PY=D:\Fux\fux-manager\.venv\Scripts\python.exe"
) else (
    where python >nul 2>&1
    if !errorlevel! EQU 0 (
        set "PY=python"
    )
)

if "%PY%"=="" (
    echo [LOI] Khong tim thay Python hoac .venv!
    echo Hay cai Python 3.11+ hoac tao moi truong .venv truoc khi chay.
    echo.
    pause
    exit /b 1
)

:: Kiem tra xem server da chay san tren cong 7788 chua
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:%PORT%/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if %errorlevel% EQU 0 (
    echo ============================================================
    echo   FuxRead-M dang chay san tai: %APP_URL%
    echo ============================================================
    if "%NO_BROWSER%"=="0" start "" "%APP_URL%"
    timeout /t 3 /nobreak >nul
    exit /b 0
)

echo ============================================================
echo   Khoi dong FuxRead-M Server
echo   URL   : %APP_URL%
echo   Python: %PY%
echo   Nhan Ctrl + C trong cua so nay de dung server.
echo ============================================================
echo.

:: Mo trinh duyet tu dong sau khi server len cong (toi da cho 15 giay)
if "%NO_BROWSER%"=="0" (
    start "" /min powershell -NoProfile -WindowStyle Hidden -Command "for ($i=0; $i -lt 30; $i++) { Start-Sleep -Milliseconds 500; try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:%PORT%/health' -TimeoutSec 1; if ($r.StatusCode -eq 200) { Start-Process '%APP_URL%'; break } } catch {} }"
)

"%PY%" -m uvicorn main:app --app-dir server --host %BIND_HOST% --port %PORT%
set "EXIT_CODE=%errorlevel%"

if not "%EXIT_CODE%"=="0" (
    echo.
    echo [LOI] Server dung dot ngot voi ma loi %EXIT_CODE%.
    pause
)

exit /b %EXIT_CODE%
