#!/usr/bin/env python3
"""Best-effort JSON -> CSV flattener for 1688-cli output.

Usage: to_csv.py <input.json> <output.csv> [record-key]
  - Finds the first list in the JSON (or uses record-key, e.g. offers/items).
  - One row per item; nested dicts/lists become a JSON string in the cell.
  - Columns are the union of scalar keys, in first-seen order.
  - Exits 0 with a CSV, or 1 with a message on stderr if no list is found
    (e.g. the command failed and the JSON is an error envelope).
"""
import csv
import json
import sys


def find_records(data, key=None):
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        if key and isinstance(data.get(key), list):
            return data[key]
        for value in data.values():
            if isinstance(value, list) and value and isinstance(value[0], dict):
                return value
    return None


def main():
    if len(sys.argv) < 3:
        print("usage: to_csv.py <input.json> <output.csv> [record-key]", file=sys.stderr)
        return 2
    with open(sys.argv[1], encoding="utf-8") as f:
        data = json.load(f)
    records = find_records(data, sys.argv[3] if len(sys.argv) > 3 else None)
    if not records:
        print(f"to_csv: no record list found in {sys.argv[1]} (probably an error envelope, not results)", file=sys.stderr)
        return 1
    columns = []
    for rec in records:
        for k in rec:
            if k not in columns:
                columns.append(k)
    with open(sys.argv[2], "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=columns)
        w.writeheader()
        for rec in records:
            row = {}
            for k in columns:
                v = rec.get(k, "")
                if isinstance(v, (dict, list)):
                    v = json.dumps(v, ensure_ascii=False)
                row[k] = v
            w.writerow(row)
    print(f"wrote {sys.argv[2]} ({len(records)} rows)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
