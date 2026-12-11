#!/usr/bin/env bash
# Multi-keyword catalog research on 1688 (systematic, NOT a bulk dump of the site).
# Usage: ./research.sh <keyword...> [--max-per-query 5] [--sort relevance]
#   e.g. ./research.sh 牛仔夹克 牛仔外套 --max-per-query 5
#   Uses the tool's native CSV export. Needs QR login first (see LOGIN.md).
#   GUARD: ./guard.sh refuses while the daemon is paused (RISK_CONTROL) or
#   <60s since the last live call — if it refuses, wait and retry later;
#   never loop on the refusal. Keep the pace human — do not run many
#   keywords back-to-back. Default sort is relevance (best-selling
#   returned null price/supplier fields in the 2026-12-10 live test).
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p output
if [ $# -lt 1 ]; then echo "usage: ./research.sh <keyword...> [1688 research options...]" >&2; exit 2; fi
./guard.sh || exit $?
ARGS=()
if ! printf '%s\n' "$@" | grep -qE '^--max-per-query(=|$)'; then
  ARGS+=(--max-per-query 50)
fi
if ! printf '%s\n' "$@" | grep -qE '^--sort(=|$)'; then
  ARGS+=(--sort relevance)
fi
TS=$(date +%Y%m%d-%H%M%S)
TAG=$(printf '%s' "$*" | md5sum | cut -c1-8)
CSV="output/research-${TS}-${TAG}.csv"
./1688.sh research "${ARGS[@]}" "$@" --csv --output "$CSV"
echo "saved: $CSV"
./guard.sh mark
