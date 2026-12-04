// ====================================================================
// Name matching for search (pure; usable on the main thread and in workers).
//
// Names are normalized to uppercase words with the usual gage-name
// abbreviations expanded (nameWords), and compared with spaces ignored
// (compact), so "Tombigbee R." and "tom bigbee river" are the same name.
// matchScore() ranks a name against a query, with a trigram fallback for
// typos. USGS sites and river groups and hydrologic units rank through it
// alike. A leaf: imports nothing.
// ====================================================================

// Gage-name abbreviations, expanded so "TOMBIGBEE R" and "Tombigbee
// River" read the same.
const ABBREV = {
  R: "RIVER", RV: "RIVER", RIV: "RIVER",
  CR: "CREEK", CK: "CREEK", CRK: "CREEK", C: "CREEK",
  BR: "BRANCH", BRN: "BRANCH", BK: "BROOK",
  NB: "NORTH BRANCH", SB: "SOUTH BRANCH", EB: "EAST BRANCH", WB: "WEST BRANCH", MB: "MIDDLE BRANCH",
  FK: "FORK", TR: "TRIBUTARY", TRIB: "TRIBUTARY",
  LK: "LAKE", RES: "RESERVOIR", RESV: "RESERVOIR",
  BYU: "BAYOU", CNL: "CANAL", SL: "SLOUGH", SLO: "SLOUGH",
  DIV: "DIVERSION", DR: "DRAIN", BRK: "BROOK",
  N: "NORTH", S: "SOUTH", E: "EAST", W: "WEST",
  NO: "NORTH", SO: "SOUTH", M: "MIDDLE", MID: "MIDDLE",
  NF: "NORTH FORK", SF: "SOUTH FORK", EF: "EAST FORK", WF: "WEST FORK", MF: "MIDDLE FORK",
  L: "LITTLE", LTL: "LITTLE", LIT: "LITTLE",
  ST: "SAINT", STE: "SAINTE", FT: "FORT", MT: "MOUNT", MTN: "MOUNTAIN",
  SPG: "SPRING", SPGS: "SPRINGS", HBR: "HARBOR", PT: "POINT",
};

// Uppercase words with abbreviations expanded: "Tombigbee R. nr Coffeeville"
// -> ["TOMBIGBEE", "RIVER", "NR", "COFFEEVILLE"]. "@" is kept as a word.
export function nameWords(text) {
  const words = String(text || "")
    .toUpperCase()
    .replace(/@/g, " AT ")
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
  return words.flatMap((w) => (ABBREV[w] ? ABBREV[w].split(" ") : [w]));
}

// Letters and digits only: "TOM BIGBEE" and "TOMBIGBEE" compare equal.
export function compact(words) {
  return words.join("");
}

// Share of the query's trigrams found in `text`: catches typos the
// substring tests miss ("TOMBIGBE", "TOMBIGBY").
function trigramScore(q, text) {
  if (q.length < 4) return 0;
  let hits = 0;
  const n = q.length - 2;
  for (let i = 0; i < n; i++) if (text.includes(q.slice(i, i + 3))) hits++;
  return hits / n;
}

// How well normalized query words match a name (0 = not at all). Spaces are
// ignored for the main test, so "TOM BIGBEE" finds "TOMBIGBEE RIVER". Without
// `fuzzy` the typo test, by far the slowest part, is skipped.
export function matchScore(qWords, qCompact, words, compactName, fuzzy = true) {
  const at = compactName.indexOf(qCompact);
  if (at === 0) return 4;
  if (at > 0) return 3;
  // Every query word starts a name word; better when the first leads.
  if (qWords.every((q) => words.some((w) => w.startsWith(q)))) {
    return words[0].startsWith(qWords[0]) ? 2.5 : 2;
  }
  if (!fuzzy) return 0;
  const tri = trigramScore(qCompact, compactName);
  return tri >= 0.7 ? tri : 0;
}
