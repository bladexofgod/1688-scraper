#!/usr/bin/env bash
# Pace guard for live 1688 calls. 1688 risk control punishes bursts
# (2026-12-10: RISK_CONTROL + daemon pause after ~6 live calls in 7 min).
# Usage:
#   ./guard.sh        # exit 0 = OK to run a live call; exit 3 = refuse
#   ./guard.sh mark   # record now as the last live call (call after a live run)
# Refuses when (a) the daemon is paused for risk control, or (b) <60s have
# passed since the last live call. The caller must wait and retry later —
# never loop on the refusal.
set -euo pipefail
cd "$(dirname "$0")"
STATE_FILE=".last-live-call"

if [ "${1:-}" = "mark" ]; then
  date +%s > "$STATE_FILE"
  exit 0
fi

PAUSED_UNTIL=$(./1688.sh daemon status 2>/dev/null | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('stats',{}).get('health',{}).get('pausedUntil') or '')" 2>/dev/null || true)
if [ -n "$PAUSED_UNTIL" ]; then
  PAUSED_EPOCH=$(python3 -c "from datetime import datetime,timezone; print(int(datetime.fromisoformat('$PAUSED_UNTIL'.replace('Z','+00:00')).timestamp()))" 2>/dev/null || echo 0)
  NOW=$(date +%s)
  if [ "$PAUSED_EPOCH" -gt "$NOW" ]; then
    WAIT=$((PAUSED_EPOCH - NOW))
    echo "REFUSED: 1688 daemon is paused for risk control until $PAUSED_UNTIL (in ${WAIT}s). Wait — do not retry sooner." >&2
    exit 3
  fi
fi

if [ -f "$STATE_FILE" ]; then
  LAST=$(cat "$STATE_FILE" 2>/dev/null || echo 0)
  NOW=$(date +%s)
  ELAPSED=$((NOW - LAST))
  if [ "$ELAPSED" -lt 60 ]; then
    WAIT=$((60 - ELAPSED))
    echo "REFUSED: only ${ELAPSED}s since the last live 1688 call — wait ${WAIT}s more (60s minimum gap, risk control)." >&2
    exit 3
  fi
fi

exit 0
