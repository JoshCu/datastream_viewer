#!/usr/bin/env bash
# Builds the standalone dist/datastream_viewer.html plus its sidecar workers.
#
# Bun's HTML bundler doesn't understand `new Worker(new URL(...))` — it leaves
# that call untouched rather than splitting/rewriting it (true for --compile
# single-file output and for plain --outdir output alike). So each worker has
# to be built as its own entrypoint and placed where the URL in its call site
# points. The inline module script that --compile produces resolves
# import.meta.url to the HTML document's own URL, so these sidecar paths are
# resolved relative to wherever the html file is served from.
#
# DEM worker task modules (flow/fieldtask.js) are import()ed by the worker
# from a URL the page builds with the same new URL(..., import.meta.url)
# pattern, so each is its own entrypoint too, named as its source file. A
# plugin's DEM task modules (flood's worker/handtask.js) sit in its worker/
# folder and are built with its worker tasks below.
#
# Plugins (src/plugins/<id>/) name their panel.html, panel.css and worker task
# modules relative to their own folder; the host resolves them against its own
# import.meta.url, which in this build is the page. So each plugin's files go
# to dist/<id>/, and each worker task module under its worker/ folder is built
# as its own entrypoint there.
#
# The live-routing wasm (src/vendor/mc_route) is the same story: the glue's
# `new URL("mc_route_bg.wasm", import.meta.url)` is left as-is, so it resolves
# next to the html file and the binary is copied there. That glue is built by
# ./build-wasm.sh and committed; this script doesn't rebuild it.
set -euo pipefail
cd "$(dirname "$0")"

# Pinned: older buns (1.3.5 and before) accept --compile --target=browser, print
# "No output files to bundle" and exit 0. The first run downloads it into bun's cache.
BUN=(bunx bun@1.4.4)

rm -rf dist/datastream_viewer.html dist/workers dist/flow.worker.js dist/terrain.worker.js dist/dem.worker.js dist/fieldtask.js dist/handtask.js dist/sim.worker.js dist/mc_route_bg.wasm

"${BUN[@]}" build ./index.html --compile --target=browser --outfile=dist/datastream_viewer.html
"${BUN[@]}" build ./src/data/workers/parse.worker.js --target=browser --format=esm --outfile=dist/workers/parse.worker.js
"${BUN[@]}" build ./src/dem/dem.worker.js --target=browser --format=esm --outfile=dist/dem.worker.js
"${BUN[@]}" build ./src/flow/fieldtask.js --target=browser --format=esm --outfile=dist/fieldtask.js
"${BUN[@]}" build ./src/sim/sim.worker.js --target=browser --format=esm --outfile=dist/sim.worker.js
cp src/vendor/mc_route/mc_route_bg.wasm dist/mc_route_bg.wasm
for dir in src/plugins/*/; do
  id=$(basename "$dir")
  rm -rf "dist/$id"
  for f in panel.html panel.css; do
    if [ -f "$dir$f" ]; then mkdir -p "dist/$id" && cp "$dir$f" "dist/$id/$f"; fi
  done
  for task in "$dir"worker/*.js; do
    [ -f "$task" ] || continue
    "${BUN[@]}" build "$task" --target=browser --format=esm --outfile="dist/$id/worker/$(basename "$task")"
  done
done

test -s dist/datastream_viewer.html || { echo "bun produced no dist/datastream_viewer.html" >&2; exit 1; }
echo "Built dist/datastream_viewer.html + dist/workers/parse.worker.js + dist/{dem,sim}.worker.js + dist/fieldtask.js + dist/mc_route_bg.wasm + dist/<plugin>/"
