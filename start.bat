@echo off
setlocal
cd /d "%~dp0"

echo ==========================================
echo   ShopLite Micro Frontend - Start Script
echo ==========================================

:: 1. Kiem tra Nginx
where nginx >nul 2>nul
if errorlevel 1 (
  echo [LOI] Khong tim thay "nginx" trong PATH.
  echo Hay cai Nginx (vi du: winget install nginxinc.nginx) hoac them thu muc Nginx vao PATH.
  pause
  exit /b 1
)

:: 2. Tao thu muc logs va temp cho Nginx
if not exist "logs" mkdir "logs"
if not exist "temp" mkdir "temp"

:: 3. Build va publish v1 neu chua co artifact trong deployment\
if not exist "deployment\index.html" (
  echo [INFO] Chua thay Shell trong deployment\, dang build Shell...
  call node scripts\deploy.js shell
  if errorlevel 1 exit /b 1
)

if not exist "deployment\remotes\product\v1\remoteEntry.js" (
  echo [INFO] Dang build va deploy Product v1...
  call node scripts\deploy.js product v1
  if errorlevel 1 exit /b 1
)

if not exist "deployment\remotes\cart\v1\remoteEntry.js" (
  echo [INFO] Dang build va deploy Cart v1...
  call node scripts\deploy.js cart v1
  if errorlevel 1 exit /b 1
)

if not exist "deployment\remotes\order\v1\remoteEntry.js" (
  echo [INFO] Dang build va deploy Order v1...
  call node scripts\deploy.js order v1
  if errorlevel 1 exit /b 1
)

:: 4. Dung Nginx cu (neu dang chay) va khoi dong lai
nginx -p . -c nginx.conf -s stop >nul 2>nul
start "" nginx -p . -c nginx.conf

echo.
echo [OK] ShopLite dang chay tai: http://localhost:8080
echo [INFO] De dung Nginx, chay: nginx -p . -c nginx.conf -s stop
echo.

:: Mo trinh duyet
start "" http://localhost:8080
endlocal
