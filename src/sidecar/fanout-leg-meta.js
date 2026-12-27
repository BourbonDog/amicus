/**
 * A fan-out leg's metadata.json writers (moved verbatim out of fanout-leg.js for the size gate;
 * fanout-leg.js re-exports both).
 */
'use strict';

const path = require('path');
const { writeFileAtomic } = require('../utils/atomic-write');

/** Read-merge-write a leg's metadata.json. Returns the merged object. */
function writeLegPatch(legDir, patch) {
  const metaPath = path.join(legDir, 'metadata.json');
  let meta = {};
  const text = require('../utils/run-file-read').readRecordForWrite(metaPath); // null: missing; a refused file throws
  try { meta = text === null ? {} : JSON.parse(text); } catch { /* corrupt: fresh */ }
  const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  // A signal/abort marker is authoritative: never demote 'aborted' back to a
  // softer terminal status (a leg finishing concurrently with Ctrl-C must not
  // win the write race and report 'complete').
  if (meta.status === 'aborted' && defined.status && defined.status !== 'aborted') {
    delete defined.status;
  }
  const merged = { ...meta, ...defined };
  writeFileAtomic(metaPath, JSON.stringify(merged, null, 2), { mode: 0o600 });
  return merged;
}

/**
 * #251 item 1 (whole-branch review F3): before a SUBSTITUTED attempt re-runs in this leg dir, drop the dead
 * attempt's per-attempt fields, so a substitute that COMPLETES is not credited with the primary's `backstop`
 * record (a "saved leg" it was not), nor with its `finish`/`ttftMs`/`variant`/`variantUnverified`/`promoted` (#257). Mirrors
 * `src/sidecar/resume.js :: updateSessionStatus`'s reopen deletes; writeLegPatch above drops only `undefined`
 * keys, so nothing else clears them here. Best-effort at BOTH ends (council #269 r1, D3): a missing,
 * unreadable OR unwritable metadata.json is left alone — this runs to tidy the NEXT attempt's document,
 * and a hygiene write that throws must not sink the substitution that is about to run.
 * @param {string} legDir
 */
function clearAttemptFields(legDir) {
  const metaPath = path.join(legDir, 'metadata.json'); let meta;
  try { meta = JSON.parse(require('../utils/run-file-read').readSessionFile(metaPath)); } catch { return; }
  for (const k of ['backstop', 'finish', 'ttftMs', 'variant', 'variantUnverified', 'promoted', 'lateError', 'sources']) { delete meta[k]; }
  try { writeFileAtomic(metaPath, JSON.stringify(meta, null, 2), { mode: 0o600 }); } catch { /* best-effort: the attempt's own patch follows */ }
}

module.exports = { writeLegPatch, clearAttemptFields };
