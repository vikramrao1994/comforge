#!/usr/bin/env bash
# `evidence/docs-rendering-001/measure.sh <base-checkout> <head-checkout> <out.jsonl>` — builds the
# website of two checkouts alternately, three times each, and appends one JSON line per build:
# generate time, pages, files, JavaScript, search index and homepage gzip sizes, HTML bytes, the
# gzip size of each diagram page, and the Mermaid SVGs shipped. Each checkout's apps/website must
# have its dependencies installed (bun install --frozen-lockfile).
set -euo pipefail
BASE="$(cd "$1" && pwd)"
HEAD="$(cd "$2" && pwd)"
OUT="$3"
for run in 1 2 3; do
  for side in base head; do
    if [ "$side" = base ]; then D="$BASE/apps/website"; else D="$HEAD/apps/website"; fi
    cd "$D"
    start=$(python3 -c 'import time; print(time.time())')
    bun run generate >/dev/null 2>&1
    end=$(python3 -c 'import time; print(time.time())')
    bun run check:output >/dev/null 2>&1 || true
    python3 - "$side" "$run" "$start" "$end" "$D" >>"$OUT" <<'PY'
import gzip, json, os, sys
side, run, start, end, D = sys.argv[1:]
r = json.load(open(os.path.join(D, "reports/output-check.json")))
pub = os.path.join(D, ".output/public")
html = [os.path.join(dp, f) for dp, _, fs in os.walk(pub) for f in fs if f.endswith(".html")]
mdir = os.path.join(pub, "docs-assets", "mermaid")
svg = [os.path.join(mdir, f) for f in os.listdir(mdir)] if os.path.isdir(mdir) else []
gz = lambda p: len(gzip.compress(open(p, "rb").read(), 9))
pages = ["docs/concepts/artifact-exchange", "docs/concepts/architecture", "docs/concepts/repository-policy", "docs/benchmarks/guided-integration-001"]
print(json.dumps({
    "side": side, "run": int(run), "seconds": round(float(end) - float(start), 2),
    "htmlPages": r["htmlPages"], "files": r["files"], "jsGzip": r["javascript"]["totalGzip"],
    "largestJs": r["javascript"]["largest"][0]["gzip"], "searchIndexGzip": r["searchIndexGzip"],
    "homeGzip": r["homeDocumentGzip"], "htmlBytes": sum(os.path.getsize(h) for h in html),
    "diagramPageGzip": {p: gz(os.path.join(pub, p, "index.html")) for p in pages},
    "mermaidSvgBytes": sum(os.path.getsize(p) for p in svg), "mermaidSvgs": len(svg),
    "diagrams": r.get("diagrams"), "problems": len(r["problems"]),
}))
PY
  done
done
