' SessionEnd window launcher (Windows only), started by scripts\sweep-detached.mjs with the request it
' made. wscript.exe is a GUI-subsystem host, so Windows gives it NO console of its own. It runs
' index-on-end.cmd beside it HIDDEN (WshShell.Run window style 0), passing the request on, and does not
' wait (bWaitOnReturn False), so it returns in ms. index-on-end.cmd then opens the ONE visible, minimized
' progress window.
CreateObject("WScript.Shell").Run """" & CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName) & "\index-on-end.cmd"" " & WScript.Arguments(0), 0, False
