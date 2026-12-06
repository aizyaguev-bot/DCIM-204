@echo off
cd /d "%~dp0"
echo Team room: http://127.0.0.1:4317
echo Keep this window open. Press Ctrl+C to stop.
node tools\team-room.mjs serve
pause
