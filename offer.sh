#!/usr/bin/env bash
# Detailed product info for one or more 1688 offers.
# Usage: ./offer.sh <offerId> [<offerId> ...]
#   e.g. ./offer.sh 628196518518
#   Returns priceTiers, attributes, packageInfo, SKUs (per README).
#   Needs QR login first (see LOGIN.md). Saves JSON + best-effort CSV in output/.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p output
if [ $# -lt 1 ]; then echo "usage: ./offer.sh <offerId> [<offerId> ...]" >&2; exit 2; fi
TS=$(date +%Y%m%d-%H%M%S)
TAG=$(printf '%s' "$*" | md5sum | cut -c1-8)
JSON="output/offer-${TS}-${TAG}.json"
CSV="output/offer-${TS}-${TAG}.csv"
./1688.sh offer "$@" --json --pretty --pro > "$JSON"
echo "saved: $JSON"
if python3 to_csv.py "$JSON" "$CSV" offers; then echo "saved: $CSV"; else echo "CSV skipped (see to_csv.py message above)"; fi
