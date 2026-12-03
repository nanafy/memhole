@echo off
REM Windows session-end window, run HIDDEN by sweep-window.vbs beside it (via wscript, which has no
REM console of its own) so ONLY the one minimized window below appears. %1 is the sweep request the
REM SessionEnd hook made. The window shows that request's sweep while it runs and closes 2 s after it
REM ends. Closing it early stops only the window: the queue's worker runs the sweep on its own.
REM The line below is relative to the plugin root, so step up out of scripts\win\ first.
cd /d "%~dp0..\.."
start "memhole: indexing session" /min cmd /c "node scripts\entry.mjs request-sweep --show --for %1 & timeout /t 2 >nul"
exit /b 0
