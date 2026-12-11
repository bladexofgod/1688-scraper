#!/usr/bin/env bash
# Search 1688 by image — upload a product photo, find visually similar listings.
# Usage: ./image.sh <image-file-or-url> [--max 20]
#   Put photos in images/ first, e.g. ./image.sh ./images/jacket.jpg --max 20
#   Needs QR login first (see LOGIN.md). Saves JSON + best-effort CSV in output/.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p output
if [ $# -lt 1 ]; then echo "usage: ./image.sh <image-file-or-url> [1688 image-search options...]" >&2; exit 2; fi
IMAGE="$1"; shift
TS=$(date +%Y%m%d-%H%M%S)
TAG=$(printf '%s' "$IMAGE" | md5sum | cut -c1-8)
JSON="output/image-${TS}-${TAG}.json"
CSV="output/image-${TS}-${TAG}.csv"
./1688.sh image-search "$IMAGE" "$@" --json --pretty > "$JSON"
echo "saved: $JSON"
if python3 to_csv.py "$JSON" "$CSV"; then echo "saved: $CSV"; else echo "CSV skipped (see to_csv.py message above)"; fi
