# ProFlow · Hermes 桥接服务

让 ProFlow 网页里的助手浮窗能调用本地的 Hermes CLI。

## 为什么需要它

浏览器出于安全限制**不能直接运行本地命令行程序**。这个零依赖的 Node 服务在中间转一道：

```
ProFlow 网页 ──HTTP──> 桥接服务(127.0.0.1:8765) ──spawn──> hermes -z "<问题>"
            <─JSON──                              <─stdout──
```

多轮对话通过 Hermes 的 `--continue <session>` 维持上下文，每个浏览器有独立 session。

## 启动

双击 `start.bat`，或在本目录执行：

```powershell
node server.js
```

看到 `桥接服务已启动` 即可。保持这个窗口开着，然后正常打开 ProFlow 网页，右下角会出现助手按钮。

关闭：在窗口里按 `Ctrl+C`。

## 登录自启（免手动启动）

> 浏览器无法主动拉起本地进程，所以做不到"打开网页时才启动"。替代方案是让服务在**登录后隐藏后台常驻**，这样打开 ProFlow 时它已就绪。

**已默认安装。** 文件位于「启动」文件夹：`ProFlow-Hermes-Bridge.vbs`（隐藏窗口、无需管理员）。

- 重新安装 / 移动项目后更新路径：运行 `autostart-install.ps1`
- 取消自启：运行 `autostart-remove.ps1`（或直接删掉「启动」文件夹里的那个 `.vbs`）
- `run-hidden.vbs`：手动双击即可隐藏启动（无黑窗），等价于 `start.bat` 但不弹窗

服务带**防重复启动**保护：端口已被占用时新实例会自动退出，自启与手动启动不会冲突。

## 配置（可选，环境变量）

| 变量 | 默认 | 说明 |
|------|------|------|
| `HERMES_BRIDGE_PORT` | `8765` | 服务端口（改了要同步改前端 `js/hermes-assistant.js` 里的 `BRIDGE_URL`） |
| `HERMES_BIN` | 自动定位 | hermes.exe 路径 |
| `HERMES_TIMEOUT_MS` | `180000` | 单次回复超时（毫秒） |

例：

```powershell
$env:HERMES_BRIDGE_PORT="9000"; node server.js
```

## 验证

浏览器或命令行访问 <http://127.0.0.1:8765/health>，返回 `"ok": true` 且 `"hermesFound": true` 即正常。

## 安全说明

- 只监听 `127.0.0.1`，外部网络访问不到。
- 服务会以你的身份执行 Hermes（含其工具能力），仅在本机自用，**不要**把端口暴露到公网。
