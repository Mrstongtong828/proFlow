# 安装/更新「登录自启」：把桥接服务设为开机登录后隐藏后台运行。
# 用法：右键本文件 →「使用 PowerShell 运行」，或在本目录执行 ./autostart-install.ps1
# 路径自动从本脚本位置推导，移动项目后重新运行即可更新。
$ErrorActionPreference = 'Stop'
$server = Join-Path $PSScriptRoot 'server.js'
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = 'C:\Program Files\node.exe' }
$dest = Join-Path ([Environment]::GetFolderPath('Startup')) 'ProFlow-Hermes-Bridge.vbs'

# 写成 UTF-16，确保含中文/特殊字符的路径被 WSH 正确解析；窗口样式 0 = 隐藏
$vbs = @"
' ProFlow · Hermes 桥接服务 —— 登录自启（隐藏窗口）
' 卸载：运行 autostart-remove.ps1，或删除「启动」文件夹里的本文件。
CreateObject("WScript.Shell").Run """$node"" ""$server""", 0, False
"@
$vbs | Out-File -FilePath $dest -Encoding Unicode
Write-Host "已安装登录自启:" -ForegroundColor Green
Write-Host "  $dest"
Write-Host "  node:   $node"
Write-Host "  server: $server"
Write-Host "现在可立即启动一次（无需重启）："
Start-Process wscript.exe -ArgumentList "`"$dest`""
Write-Host "完成。" -ForegroundColor Green
