// ====================================================================
// A new DEM worker (dem.worker.js). Everything that starts one comes through
// here: the single-file build resolves import.meta.url to the html file, so
// the URL has to be one that holds from both there and this folder (see
// build.sh). Kept apart from source.js so terrain.js can import it without
// a cycle.
// ====================================================================
export function newDemWorker() {
  return new Worker(new URL("./dem.worker.js", import.meta.url), { type: "module" });
}
