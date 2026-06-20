# 卸载「登录自启」：删除「启动」文件夹里的自启文件（不影响已在运行的实例）。
# 用法：右键本文件 →「使用 PowerShell 运行」，或执行 ./autostart-remove.ps1
$dest = Join-Path ([Environment]::GetFolderPath('Startup')) 'ProFlow-Hermes-Bridge.vbs'
if (Test-Path $dest) {
  Remove-Item $dest -Force
  Write-Host "已移除登录自启: $dest" -ForegroundColor Green
  Write-Host "提示：当前已在运行的服务不受影响，重启电脑后才不再自启。"
} else {
  Write-Host "未发现自启文件，无需移除。"
}
