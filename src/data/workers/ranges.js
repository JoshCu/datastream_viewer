// ====================================================================
// Byte-range access to remote and local files (worker-side, pure).
//
// rangeFetcher() turns a source into `(start, end) => ArrayBuffer`: a
// { url } is fetched with HTTP Range requests (anything but a 206 is an
// error, retried only for dropped connections), a { file } (a dropped File)
// is read with Blob.slice, so local files take the same path as remote ones.
//
// groupRows() / planRuns() merge scattered fixed-size rows into few
// requests, choosing the merge gap by a cost model. The main thread runs
// planRuns() too, to estimate a load before starting it. Used by the forcing
// reads and the NWM channel output reads.
// ====================================================================
import { RANGE_REQUEST_COST_BYTES } from "../../config.js";

// Big runs are split so one variable block doesn't arrive as a single huge
// response: more parallelism over HTTP/2, and less held in flight.
const MAX_REQUEST_BYTES = 8 * 1024 * 1024;
const RETRIES = 3;

export function rangeFetcher(source) {
  if (source.file) {
    return (start, end) => source.file.slice(start, end + 1).arrayBuffer();
  }
  return async (start, end) => {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(source.url, { headers: { Range: `bytes=${start}-${end}` } });
        if (res.status !== 206) {
          throw new Error(`expected HTTP 206 for a range request, got ${res.status}`);
        }
        return await res.arrayBuffer();
      } catch (err) {
        // A non-206 won't get better with retrying; a dropped connection might.
        if (attempt >= RETRIES - 1 || /expected HTTP 206/.test(err.message)) throw err;
        await new Promise((r) => setTimeout(r, 250 * 2 ** attempt));
      }
    }
  };
}

// Group sorted rows into runs [first, last]; rows separated by less than
// maxGapBytes are merged so a few unneeded bytes replace a round trip.
export function groupRows(rows, rowBytes, maxGapBytes) {
  const runs = [];
  let start = rows[0];
  let prev = rows[0];
  const maxRun = Math.max(1, Math.floor(MAX_REQUEST_BYTES / rowBytes));
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if ((r - prev - 1) * rowBytes <= maxGapBytes && r - start < maxRun) {
      prev = r;
    } else {
      runs.push([start, prev]);
      start = prev = r;
    }
  }
  runs.push([start, prev]);
  return runs;
}

// Row order in these files has little to do with geography, so the rows of
// one viewport are scattered: a small merge gap means thousands of requests,
// a large one hundreds of MB of unwanted rows, and the balance shifts with
// the view and the forecast length. So the gap is chosen per request, as the
// candidate minimising requests × RANGE_REQUEST_COST_BYTES + bytes.
const GAP_CANDIDATES = [0, 4, 16, 64, 256, 1024].map((kb) => kb * 1024);

export function planRuns(rows, rowBytes) {
  let best = null;
  for (const gap of GAP_CANDIDATES) {
    const runs = groupRows(rows, rowBytes, gap);
    let bytes = 0;
    for (const [r0, r1] of runs) bytes += (r1 - r0 + 1) * rowBytes;
    const cost = runs.length * RANGE_REQUEST_COST_BYTES + bytes;
    if (!best || cost < best.cost) best = { runs, bytes, cost };
  }
  return best;
}
