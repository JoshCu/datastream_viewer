// ====================================================================
// Exclusive resources (ctx.claim in plugins/host.js). One owner at a time
// paints a reach network's feature-state: a loaded run claims its network
// in promote() (data/loader.js), the live sim claims "flowpaths". Claiming
// revokes the current holder first, synchronously, so whoever takes the
// network finds it handed back. Imports nothing.
//
//   const release = claim("flowpaths", "sim", { onRevoke() { stopSim(); } });
//   claimant("flowpaths") // "sim", "run" or null
// ====================================================================
const holders = new Map(); // resource -> { owner, onRevoke }

export function claim(resource, owner, { onRevoke } = {}) {
  const cur = holders.get(resource);
  if (cur) {
    holders.delete(resource);
    if (cur.owner !== owner) cur.onRevoke?.();
  }
  const h = { owner, onRevoke };
  holders.set(resource, h);
  return () => {
    if (holders.get(resource) === h) holders.delete(resource);
  };
}

export const claimant = (resource) => holders.get(resource)?.owner ?? null;
