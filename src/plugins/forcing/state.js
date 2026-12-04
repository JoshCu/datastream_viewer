// ====================================================================
// The forcing plugin's state.
// ====================================================================
// Independent of state.data: a t-route run can sit
// on the flowpaths while forcings are painted on the catchments.
export const forcingState = {
  // Where rows come from: one entry per forcing file, keyed by VPU id for an
  // S3 cycle (url sources) or by a local key for dropped files. Each is
  // { key, vpu, label, source: { url } | { file }, layout, rowOf, loaded }
  // with layout/rowOf/loaded filled in once the file's layout is known.
  files: new Map(),
  sourceLabel: null, // the cycle path or the dropped file names
  run: null, // the ForcingRun (forcing/store.js) once any rows have loaded
  visible: true, // off: the panel's icon has hidden the colours
  variable: null,
  scale: "linear",
  colormap: "icefire",
  timeIndex: 0,
  busy: false,
};
