#!/usr/bin/env bash
# Local live deploy test for the 1688 Scraper API.
# Usage: ./deploy-test.sh
#   Starts the API in LIVE mode on PORT=3001, runs the full suite once,
#   90s apart (1688 risk control), saves every response under
#   ../output/deploy-test-2026-12-10/, then stops the server.
#   Research is attempted only if the daemon is not paused (the API
#   itself returns 503 DAEMON_PAUSED in that case — that counts as the
#   guard working, not a failure of the test). The API key is read from
#   .env and never printed.
#   Run this ONLY after the daemon pause has cleared (see ../guard.sh),
#   and only once per session — do not re-run it back-to-back.
set -u
cd "$(dirname "$0")"
OUT="../output/deploy-test-2026-12-10"
mkdir -p "$OUT"
KEY=$(grep '^API_KEY=' .env | cut -d= -f2)
if [ -z "$KEY" ]; then echo "no API_KEY in .env" >&2; exit 2; fi
PORT=3001
MOCK_1688=0 PORT=$PORT node server.js > "$OUT/server.log" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null; wait $PID 2>/dev/null; echo "server stopped"' EXIT
for _ in $(seq 1 20); do
  if curl -s -m 3 "http://127.0.0.1:$PORT/health" > /dev/null 2>&1; then break; fi
  sleep 1
done
echo "== server up (pid $PID) =="
step() { # step <name> <curl-args...>
  local name="$1"; shift
  echo "--- $name ---"
  curl -s -m 320 "$@" | tee "$OUT/$name.json"
  echo
}
# No live call:
step 00-no-key "http://127.0.0.1:$PORT/v1/search?keyword=x"
# Cheap (whoami / cached session, no page load):
step 01-health "http://127.0.0.1:$PORT/health"
echo "sleep 90 (pace)"; sleep 90
# Live probe (own browser, bypasses daemon):
step 02-reviews -H "X-API-Key: $KEY" "http://127.0.0.1:$PORT/v1/reviews/846879253694"
echo "sleep 90 (pace)"; sleep 90
# Live offer (--pro bypasses a paused daemon):
step 03-offer -H "X-API-Key: $KEY" "http://127.0.0.1:$PORT/v1/offer/846879253694"
echo "sleep 90 (pace)"; sleep 90
# Daemon-routed live calls (fail with 502 RISK_CONTROL while paused):
step 04-search -H "X-API-Key: $KEY" "http://127.0.0.1:$PORT/v1/search?keyword=denim%20jacket&max=3"
echo "sleep 90 (pace)"; sleep 90
step 05-suppliers -H "X-API-Key: $KEY" "http://127.0.0.1:$PORT/v1/suppliers/search?keyword=denim%20jacket&max=3"
echo "sleep 90 (pace)"; sleep 90
step 06-image-search -H "X-API-Key: $KEY" -F "image=@../images/test-denim.jpg" "http://127.0.0.1:$PORT/v1/image-search?max=5"
echo "sleep 90 (pace)"; sleep 90
step 07-research -H "X-API-Key: $KEY" "http://127.0.0.1:$PORT/v1/research?keywords=denim%20jacket&max_per_query=3"
echo "== done, stopping server =="
