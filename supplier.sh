#!/usr/bin/env bash
# Vendor / supplier search on 1688.
# Usage: ./supplier.sh <keyword> [--factory-only] [--min-years 3] ...
#   Extra args are passed straight to `1688 supplier search` (see its --help).
#   Needs QR login first (see LOGIN.md). Saves JSON + best-effort CSV in output/.
#   For a scored dataset with inspect enrichment, use:
#     1688 supplier research <keyword> --enrich top:5 --csv --output output/suppliers.csv
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p output
if [ $# -lt 1 ]; then echo "usage: ./supplier.sh <keyword> [1688 supplier search options...]" >&2; exit 2; fi
TS=$(date +%Y%m%d-%H%M%S)
TAG=$(printf '%s' "$*" | md5sum | cut -c1-8)
JSON="output/supplier-${TS}-${TAG}.json"
CSV="output/supplier-${TS}-${TAG}.csv"
./1688.sh supplier search "$@" --json --pretty > "$JSON"
echo "saved: $JSON"
if python3 to_csv.py "$JSON" "$CSV" items; then echo "saved: $CSV"; else echo "CSV skipped (see to_csv.py message above)"; fi
