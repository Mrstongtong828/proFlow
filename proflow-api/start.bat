@echo off
chcp 65001 >nul
title ProFlow Task API
echo 正在启动 ProFlow · 任务 API...
node "%~dp0server.js"
pause
