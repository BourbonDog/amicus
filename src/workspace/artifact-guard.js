/**
 * Council Workspace — artifact read guard (v4.4 §4.5 workspace:read-artifact).
 *
 * Two independent fences:
 *  1. The name must be on the manifest-derived allowlist (fixed names +
 *     review-/judge- files for run.json bench seats via v4.0's sanitizeName,
 *     which strips every path separator) — traversal is unrepresentable.
 *  2. The realpath of the resolved file must stay inside the realpath of the
 *     run dir — a symlinked artifact cannot leak files from outside.
 * >200 KB truncates with a flag (spec §4.5). report.html is deliberately NOT
 * readable here — it opens externally via workspace:open-report.
 */
'use strict';

const { readRunFile } = require('../utils/run-file-read'); // the run folder's reads (utils/run-file-read.js)
const path = require('path');
const { readPointer } = require('./run-scan');
const { isRealpathContained, fenceRunDir } = require('../utils/path-fence');
// v4.8 PR5a: name derivation moved to ./artifact-names (the 300-line gate). The two
// constants and artifactAllowlist are re-exported below unchanged, so every existing
// caller and test keeps importing them from here.
// `isSeatTable` joins them (fix-wave, council A1/B1): run-detail.js has to answer "is
// this run in seat space?" with THE predicate artifactAllowlist gates on, not a second
// spelling of it, and this module is already its import surface.
const { artifactAllowlist, isSeatTable, FIXED_ARTIFACTS, DEBATE_ARTIFACTS } = require('./artifact-names');

const MAX_ARTIFACT_BYTES = 200 * 1024;

// isRealpathContained itself now lives in ../utils/path-fence.js (the shared "fence 2"
// primitive: a realpath-based containment test that defeats symlink escapes AND
// tampered/stale pointers). Re-exported below for backward compatibility — callers
// outside this module (electron/ipc-workspace.js's workspace:open-report, this
// file's own tests, and as of the third council-review pass src/workspace/run-detail.js
// and src/workspace/run-scan.js) all reuse the exact same check rather than
// re-implementing it. It could not stay defined here: run-scan.js needs it too, and
// this file already requires run-scan.js for readPointer, so a shared leaf module
// (no workspace/* deps of its own) is what keeps that from becoming a require cycle.

/**
 * Trim a buffer to at most `max` bytes without splitting a multi-byte UTF-8 character.
 * A plain `buf.subarray(0, max)` can land mid-sequence — the tail bytes then decode as
 * U+FFFD replacement characters, which can even push the encoded string back over `max`.
 * Walks back over trailing continuation bytes (10xxxxxx) until it finds a clean boundary,
 * dropping the whole partial character rather than emitting mojibake.
 */
function truncateUtf8(buf, max) {
  let end = max;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) { end -= 1; }
  return buf.subarray(0, end);
}


/**
 * @param {string} project
 * @param {string} runId
 * @param {string} name artifact filename (must be allowlisted)
 * @param {object} [deps] TEST-ONLY dependency injection: {fs} with realpathSync, lstatSync,
 *   readlinkSync and readdirSync together (utils/fence-resolver.js :: resolveFenceFs). Never populate this
 *   from renderer/caller-supplied input in production — an attacker-controlled realpathSync
 *   would silently erase fence 2 (the realpath containment check below).
 * @returns {{text: string, truncated?: true} | {error: string}}
 */
function readRunArtifact(project, runId, name, deps = {}) {
  require('../utils/fence-resolver').resolveFenceFs(deps); // one filesystem, all or nothing: a partial injection throws
  const ptr = readPointer(project, runId);
  if (ptr.error) { return { error: ptr.error }; }

  // One door from the pointer's runDir to the filesystem (path-fence.js :: fenceRunDir): its TEXT is
  // judged first, then both sides are resolved. The error strings are the ones this function had.
  const fence = fenceRunDir(project, ptr.runDir, deps.fs ? { fs: deps.fs } : {});
  if (fence.reason === 'unreadable') { return { error: 'run dir unreadable' }; }

  // ⚠️ COUNCIL REVIEW R2 (A1) / ROUND 4 ORDERING FIX (third live paid council, blocker):
  // this outer fence — "runDir ITSELF (straight from the pointer file's JSON, validated
  // only for truthiness by src/council/run-state.js's readPointer) stays inside project" —
  // must run BEFORE any read reaches the filesystem. It used to run AFTER an unconditional
  // read+JSON.parse of run.json from ptr.runDir: the fence still refused to hand back
  // artifact bytes, so nothing ever leaked, but a tampered/stale pointer could still force
  // this process to read-and-parse attacker-influenced JSON at an arbitrary path before any
  // containment check ran — a parser surface with no corresponding gate. Mirrors
  // src/workspace/run-detail.js's getRunDetail, which already resolves+fences BEFORE
  // reading anything (round 3); this function was the one place in the workspace surface
  // that got the ordering wrong. Also mirrors electron/ipc-workspace.js's
  // workspace:open-report fence (first council review, finding C1): same isRealpathContained
  // helper, same check, same error wording — now correctly ordered on the channel that
  // actually serves artifact bytes (workspace:read-artifact and workspace:fold's
  // chair-output.md read both funnel through this function).
  if (fence.reason === 'dir-unreadable') { return { error: 'project unreadable' }; }
  if (fence.link) { return { error: require('../utils/path-fence').runDirLinkText(fence.link) }; }
  if (!fence.ok) {
    return { error: 'run directory escapes project' };
  }
  const realDir = fence.realTarget;

  let run;
  try { run = JSON.parse(readRunFile(path.join(realDir, 'run.json'))); } // a link or hard link at the file is not read
  // Generic message (round 4): a readFileSync failure's err.message embeds the full
  // resolved path it tried to open — interpolating it here would hand the renderer an
  // internal filesystem path (in the pre-fence-ordering bug, potentially one entirely
  // outside the project) via the IPC response.
  catch { return { error: 'run.json unreadable' }; }

  if (!artifactAllowlist(run).includes(name)) { return { error: `artifact not allowed: ${name}` }; }

  // The artifact is resolved below the PHYSICAL run dir (utils/fence-resolver.js :: resolveBelow): a link
  // there is never followed, and Node's realpath never touches a run's own files.
  // ⚠️ v4.4.1 RN-10: a failure that is not ENOENT (EACCES, EPERM, EIO, ELOOP) is its own answer, never
  // "not written yet": workspace:fold reads chair-output.md through this function, and a permission error
  // there once produced a silent CHAIRLESS fold. ⚠️ Keep the sanitization: only the bare symbolic errno
  // (root-gate.js :: errorCode, whitelisted) rides out, never an err.message, which embeds the path.
  const g = require('../utils/fence-resolver').resolveBelow(realDir, name, deps.fs ? { fs: deps.fs } : {}, project);
  if (!g.ok && g.reason === 'unreadable') { return { error: `artifact unreadable (${g.code === 'UNKNOWN' ? 'unknown' : g.code}): ${name}` }; }
  if (!g.ok) { return { error: 'artifact escapes run directory' }; }
  if (!g.exists) { return { error: `not written yet: ${name}` }; }
  const realTarget = g.physical;

  let buf;
  try { buf = readRunFile(realTarget, null); }
  catch (e) { return { error: e && e.linkRefused ? `artifact not read: it is a link, a hard link or not a regular file: ${name}` : 'artifact unreadable' }; }
  if (buf.length > MAX_ARTIFACT_BYTES) {
    return { text: truncateUtf8(buf, MAX_ARTIFACT_BYTES).toString('utf-8'), truncated: true };
  }
  return { text: buf.toString('utf-8') };
}

module.exports = {
  artifactAllowlist, isSeatTable, readRunArtifact, isRealpathContained,
  FIXED_ARTIFACTS, DEBATE_ARTIFACTS, MAX_ARTIFACT_BYTES,
};
