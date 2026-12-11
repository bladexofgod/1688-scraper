#!/usr/bin/env bash
# Persistent 1688-cli entry point. Survives VM replacement (everything lives
# under ~/workspace). Ensures the local forward proxy is running, then runs
# the locally installed 1688-cli v0.1.47 (with the Hatch proxy patch).
# Usage: ./1688.sh search "denim jacket" --max 5 --json
#        ./1688.sh doctor
set -euo pipefail
cd "$(dirname "$0")"
./ensure-proxy.sh
exec ./node_modules/.bin/1688 "$@"
