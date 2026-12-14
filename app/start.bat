@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "data\db\gallery.db" (
  echo 首次启动：初始化演示数据…
  node scripts\seed.js
)
node server\index.js
pause
