#!/usr/bin/env node
// Checks the import rules (CLAUDE.md, docs/plugins.md). Run with:
//   node scripts/check-imports.js
// Prints each broken rule and exits 1 if there are any.
//
//   - Leaves import nothing: state.js, config.js, ui/settings.js, ui/dom.js,
//     ui/timeline.js, map/claims.js.
//   - The core doesn't import a plugin: nothing outside src/plugins/<id>/
//     imports into one, except plugins/index.js, which lists the manifests.
//   - A plugin doesn't import another plugin.
//   - Worker-side modules (data/workers/**, the DEM worker's, a plugin's
//     worker/** and sim.worker.js), and everything they import, stay in
//     config.js, data/workers/, the DEM worker's modules, vendor/ and their
//     own plugin's folder: no DOM, no map, no state.js.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const root = resolve(dirname(new URL(import.meta.url).pathname), "..");
const src = join(root, "src");
const rel = (f) => relative(src, f);

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "vendor") walk(p);
    } else if (name.endsWith(".js")) files.push(p);
  }
})(src);

// Relative specifiers of static imports, re-exports and import("…").
function importsOf(file) {
  const text = readFileSync(file, "utf8");
  const out = [];
  for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)["'](\.{1,2}\/[^"']+)["']/gm)) {
    out.push(resolve(dirname(file), m[1]));
  }
  return out;
}

const LEAVES = ["state.js", "config.js", "ui/settings.js", "ui/dom.js", "ui/timeline.js", "map/claims.js"];
const DEM_WORKER = ["dem/dem.worker.js", "dem/mosaic.js", "dem/tileio.js", "dem/route.js", "dem/deltas.js", "dem/footprints.js"];
const pluginOf = (r) => r.match(/^plugins\/([^/]+)\//)?.[1] ?? null;
const isWorkerRoot = (r) =>
  r.startsWith("data/workers/") ||
  DEM_WORKER.includes(r) ||
  /^plugins\/[^/]+\/worker\//.test(r) ||
  r === "plugins/sim/sim.worker.js";
const workerMayImport = (r, plugin) =>
  r === "config.js" ||
  r.startsWith("data/workers/") ||
  r.startsWith("vendor/") ||
  DEM_WORKER.includes(r) ||
  (plugin && pluginOf(r) === plugin);

const errors = [];
for (const file of files) {
  const from = rel(file);
  const fromPlugin = pluginOf(from);
  for (const target of importsOf(file)) {
    const to = rel(target);
    const toPlugin = pluginOf(to);
    if (LEAVES.includes(from)) errors.push(`${from} is a leaf but imports ${to}`);
    if (toPlugin && !fromPlugin && from !== "plugins/index.js") {
      errors.push(`core ${from} imports plugin ${to}`);
    }
    if (toPlugin && fromPlugin && toPlugin !== fromPlugin) {
      errors.push(`plugin ${fromPlugin} imports plugin ${toPlugin}: ${from} → ${to}`);
    }
  }
}

// Worker-side: walk each root's imports transitively.
for (const file of files.filter((f) => isWorkerRoot(rel(f)))) {
  const start = rel(file);
  const plugin = pluginOf(start);
  const seen = new Set([file]);
  const queue = [file];
  while (queue.length) {
    const f = queue.shift();
    for (const target of importsOf(f)) {
      const to = rel(target);
      if (!workerMayImport(to, plugin)) {
        errors.push(`worker-side ${start} reaches ${to} (via ${rel(f)})`);
        continue;
      }
      if (!seen.has(target) && target.endsWith(".js") && !to.startsWith("vendor/")) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
}

const unique = [...new Set(errors)];
for (const e of unique) console.log(e);
console.log(unique.length ? `${unique.length} import rule(s) broken` : `Imports OK (${files.length} modules)`);
process.exit(unique.length ? 1 : 0);
