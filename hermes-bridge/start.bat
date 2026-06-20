@echo off
chcp 65001 >nul
title ProFlow Hermes Bridge
echo 正在启动 ProFlow · Hermes 桥接服务...
node "%~dp0server.js"
pause
