#!/usr/bin/env bash
# Keyword product search on 1688.
# Usage: ./search.sh "<keyword>" [--max 20] [--sort best-selling] [--price-max 50] [--enrich]
#   --enrich: after the search, run `offer --pro` on the top 3 results and
#   merge price/supplier/orderCount into the saved JSON (fills the nulls that
#   best-selling search leaves). Enrich adds 3 live calls, 60s apart — slow
#   by design, do not run it back-to-back with other live calls.
#   Default sort is relevance: best-selling returned price/supplier/orderCount
#   as null on all 5 offers in the 2026-12-10 live test; relevance returned
#   them. Extra args are passed straight to `1688 search`.
#   Needs QR login first (see LOGIN.md). Saves JSON + best-effort CSV in output/.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p output
if [ $# -lt 1 ]; then echo "usage: ./search.sh \"<keyword>\" [1688 search options...] [--enrich]" >&2; exit 2; fi
KEYWORD="$1"; shift
ENRICH=0
ARGS=()
for a in "$@"; do
  if [ "$a" = "--enrich" ]; then ENRICH=1; else ARGS+=("$a"); fi
done
if ! printf '%s\n' "${ARGS[@]}" | grep -qE '^--sort(=|$)'; then
  ARGS+=(--sort relevance)
fi
TS=$(date +%Y%m%d-%H%M%S)
TAG=$(printf '%s' "$KEYWORD" | md5sum | cut -c1-8)
JSON="output/search-${TS}-${TAG}.json"
CSV="output/search-${TS}-${TAG}.csv"
./1688.sh search "$KEYWORD" "${ARGS[@]}" --json --pretty > "$JSON"
echo "saved: $JSON"
./guard.sh mark
if [ "$ENRICH" = "1" ]; then
  echo "enrich: fetching top 3 offers with --pro (60s apart)..."
  IDS=$(python3 -c "import json; d=json.load(open('$JSON')); print(' '.join(str(o.get('offerId','')) for o in (d.get('offers') or [])[:3] if o.get('offerId')))")
  for id in $IDS; do
    sleep 60
    ./1688.sh offer "$id" --json --pretty --pro > "output/enrich-${TS}-${id}.json"
    echo "saved: output/enrich-${TS}-${id}.json"
    ./guard.sh mark
  done
  python3 - "$JSON" "$TS" <<'PYEOF'
import json, sys, glob
path, ts = sys.argv[1], sys.argv[2]
d = json.load(open(path))
for f in glob.glob(f"output/enrich-{ts}-*.json"):
    try:
        o = json.load(open(f))
    except Exception:
        continue
    oid = str(o.get("offerId", ""))
    for offer in d.get("offers", []):
        if str(offer.get("offerId", "")) != oid:
            continue
        p = offer.get("price") or {}
        if not p.get("min") and o.get("priceMin"):
            p["min"] = o.get("priceMin"); p["max"] = o.get("priceMax")
            p["text"] = o.get("priceRange", "")
            offer["price"] = p
        s = offer.get("supplier") or {}
        if not s.get("name") and o.get("supplier", {}).get("name"):
            s["name"] = o["supplier"]["name"]
            offer["supplier"] = s
        if o.get("priceTiers"):
            offer["priceTiers"] = o["priceTiers"]
        offer["enriched"] = True
json.dump(d, open(path, "w"), ensure_ascii=False, indent=2)
print("enriched: top offers merged into", path)
PYEOF
fi
if python3 to_csv.py "$JSON" "$CSV" offers; then echo "saved: $CSV"; else echo "CSV skipped (see to_csv.py message above)"; fi
