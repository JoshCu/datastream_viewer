// ====================================================================
// MapLibre takes one missing-image resolver per map
// (`setMissingStyleImageResolver`), so the modules that draw their icons on
// demand (the gage triangle, annotation markers) register here and the map
// asks each in turn. A resolver adds the image if the id is one of its own
// and ignores it otherwise. A leaf: imports nothing.
// ====================================================================

const resolvers = [];

export const addImageResolver = (fn) => resolvers.push(fn);

export function resolveImage(id) {
  for (const fn of resolvers) fn(id);
}
