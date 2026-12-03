#!/usr/bin/env bash
set -euo pipefail

LOG_FILE="/tmp/youtube-nocookie-dev.log"
PID_FILE="/tmp/youtube-nocookie-dev.pid"

if [ -f "$PID_FILE" ]; then
  OLD_PID="$(cat "$PID_FILE" || true)"
  if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
    echo "Dev server already running (PID $OLD_PID)."
    exit 0
  fi
fi

if [ ! -d "node_modules" ]; then
  npm install
fi

nohup npm run dev </dev/null >"$LOG_FILE" 2>&1 &
echo $! >"$PID_FILE"
echo "Started live-reload dev server in background (PID $(cat "$PID_FILE")). Logs: $LOG_FILE"
