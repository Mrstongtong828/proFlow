' ProFlow · Hermes 桥接服务 —— 隐藏窗口启动器（无黑窗后台运行）
' 登录自启用：本文件的副本会被放到「启动」文件夹。
' 手动启动也可双击本文件。
Dim shell, fso, here
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
' 用 node 绝对路径，避免登录时 PATH 不可靠；窗口样式 0 = 隐藏
shell.Run """C:\Program Files\node.exe"" """ & here & "\server.js""", 0, False
