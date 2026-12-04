// ====================================================================
// Files dropped on the window (ctx.files in plugins/host.js): each file goes
// to the highest-priority acceptor whose `match` takes it.
//
//   acceptFiles({ match: (file) => bool, priority: 10, onDrop(files) {} })
//
// The window listens in the capture phase, so an acceptor's files reach it
// even when dropped on a panel's own drop zone (a .gpkg on the run upload
// zone). When every dropped file was claimed the drop stops there;
// otherwise it carries on to the zone, which takes what it's for. A drop
// outside any zone with nothing claimed is ignored, with a console note,
// rather than letting the browser navigate away to the file.
// ====================================================================

const acceptors = [];

export function acceptFiles({ match, priority = 0, onDrop }) {
  const a = { match, priority, onDrop };
  acceptors.push(a);
  acceptors.sort((x, y) => y.priority - x.priority);
  return () => {
    const i = acceptors.indexOf(a);
    if (i >= 0) acceptors.splice(i, 1);
  };
}

// The acceptor for each file: Map(acceptor -> files).
function route(files) {
  const out = new Map();
  for (const f of files) {
    const a = acceptors.find((x) => {
      try {
        return x.match(f);
      } catch {
        return false;
      }
    });
    if (!a) continue;
    if (!out.has(a)) out.set(a, []);
    out.get(a).push(f);
  }
  return out;
}

const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
const inZone = (el) => !!el?.closest?.(".upload-zone, [data-drop-zone]");

export function setupFileDrops() {
  let depth = 0; // dragenter/leave fire per element crossed
  window.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    depth++;
    document.body.classList.add("file-dragover");
  });
  window.addEventListener("dragleave", (e) => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) document.body.classList.remove("file-dragover");
  });
  // dragover has to be cancelled everywhere for drop to fire; names aren't
  // readable until the drop itself.
  window.addEventListener("dragover", (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  window.addEventListener(
    "drop",
    (e) => {
      depth = 0;
      document.body.classList.remove("file-dragover");
      if (!hasFiles(e)) return;
      const files = [...e.dataTransfer.files];
      const routed = route(files);
      const claimed = [...routed.values()].reduce((n, fs) => n + fs.length, 0);
      if (claimed === files.length) {
        e.preventDefault();
        e.stopPropagation();
      } else if (!inZone(e.target) && files.length) {
        const names = files.filter((f) => ![...routed.values()].some((fs) => fs.includes(f))).map((f) => f.name);
        console.info(`Nothing takes ${names.join(", ")} here; drop it on a panel's drop zone.`);
      }
      for (const [a, fs] of routed) a.onDrop(fs);
    },
    true,
  );
  // A drop nobody handled must not navigate away to the file.
  window.addEventListener("drop", (e) => e.preventDefault());
}
