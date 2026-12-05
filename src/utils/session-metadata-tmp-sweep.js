// src/utils/session-metadata-tmp-sweep.js
'use strict';

/**
 * v4.6.3 PR3 Task 3 (D8): orphaned per-session metadata.json.*.tmp sweep for
 * `amicus doctor --fix`.
 *
 * A kill between writeFileAtomic's tmp-write and rename (any of the ~30
 * metadata.json write sites — session-manager.js, sidecar/session-finalize.js,
 * etc.) leaves a stray `.metadata.json.<pid>.<hex>.tmp` file in a session
 * directory forever (the B09 orphan class). This module lists and removes
 * them; src/cli-handlers-doctor.js composes the result into a check line.
 * Structurally mirrors utils/session-index-tmp-sweep.js (B15's sibling).
 *
 * Enumeration decision (cwd-scoped, index rejected — recorded at plan time,
 * v4.6.3 D8): this walks
 * `<process.cwd()>/.claude/amicus_sessions/` — each taskId dir plus its
 * `subagents/<id>/` children — rather than consulting sessions-index.json.
 * `amicus doctor` is a per-project surface; the index is best-effort and can
 * point at OTHER projects (issue #40's cross-project fallback exists exactly
 * because the index can be stale). Trusting it here to decide which
 * directories a --fix sweep may unlink from risks touching an unrelated
 * project on stale data — the wrong failure direction for a destructive
 * operation. Walking the cwd-scoped tree directly can only ever find/remove
 * files under the project doctor is already running against.
 *
 * Link safety (fix round 3 of the pointer fence): the sessions dir is the one
 * the resolver returns (session-manager.js :: sessionsRootIfSafe: a linked
 * `.claude` or sessions dir is followed only to a local target), and below it
 * nothing that is a link is listed, walked or unlinked: task and subagent
 * directories come from typed listings (a link is not a directory there), the
 * `subagents` dir and every file unlinked are resolved by
 * utils/fence-resolver.js :: resolveBelow, which refuses a link at any depth.
 *
 * Consequence of the SR-3 isFile() gate (listTmpIn, below): a SYMLINK whose
 * basename matches the tmp pattern is now excluded from the list entirely —
 * neither swept nor reported. Before SR-3 it was swept (unlink removes the
 * link, never the target — a safe success). Deliberate: this module's
 * never-follow policy applies to the entries it unlinks too. Note the sibling
 * session-index-tmp-sweep.js diverges here — it uses statSync, so a
 * symlink-to-a-file with the matching name IS still swept there — accepted
 * under the owner's Option B ruling (v4.7 PR7, 2026-08-08), not a gap.
 */

const fs = require('fs');
const path = require('path');
const HINTS = require('./remediation-hints');

/** Files older than this survive to the next --fix, never a live writer's ms-lived tmp. */
const AGE_THRESHOLD_MS = 60 * 1000;

/**
 * The cwd-scoped sessions root <cwd>/.claude/amicus_sessions, as the resolver reached it, or null when
 * it is refused (session-manager.js :: sessionsRootIfSafe). Reads process.cwd() directly, NOT doctor's
 * injected getCwd (cli-handlers-doctor.js's realDeps().getCwd) — the
 * listSessionMetadataTmpFiles/unlinkSessionMetadataTmp deps are wired
 * argument-free in that same realDeps(), so that seam does not reach here.
 * Thread cwd through those deps if a `doctor --cwd <dir>` mode ever lands.
 */
function sessionsRoot() {
  return require('../session-manager').sessionsRootIfSafe(process.cwd());
}

/** The real directories directly inside `dir`, from one typed listing (a link is not a directory there). */
function dirsIn(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; }
}

/** True when `basename` is an orphaned metadata tmp file (not e.g. progress.json.*.tmp). */
function isMetadataTmp(basename) {
  return basename.startsWith('.metadata.json.') && basename.endsWith('.tmp');
}

/** List metadata tmp files directly inside `dir`, named relative to `root`. */
function listTmpIn(dir, root) {
  let entries;
  try { entries = fs.readdirSync(dir); } catch { return []; }
  return entries
    .filter(isMetadataTmp)
    .map((basename) => {
      let st = null;
      try { st = fs.lstatSync(path.join(dir, basename)); } catch { /* raced away */ }
      return { name: path.relative(root, path.join(dir, basename)), mtimeMs: st && st.isFile() ? st.mtimeMs : null };
    })
    .filter((f) => f.mtimeMs !== null);
}

/**
 * List orphaned per-session metadata.json.*.tmp files under the cwd-scoped
 * sessions root, covering both `<taskId>/` and `<taskId>/subagents/<id>/`.
 * @returns {Array<{name: string, mtimeMs: number}>}
 */
function listSessionMetadataTmpFiles() {
  const { SUBAGENTS_DIR } = require('../session-manager');
  const root = sessionsRoot();
  if (!root) { return []; }
  const found = [];
  for (const taskId of dirsIn(root)) {
    found.push(...listTmpIn(path.join(root, taskId), root));
    const sub = require('./fence-resolver').resolveBelow(root, path.join(taskId, SUBAGENTS_DIR)); // no link below
    if (!sub.ok || !sub.exists) { continue; }
    for (const subId of dirsIn(sub.physical)) { found.push(...listTmpIn(path.join(sub.physical, subId), root)); }
  }
  return found;
}

/** Delete one orphaned tmp file by name (relative to the sessions root; never an absolute/caller path). */
function unlinkSessionMetadataTmp(name) {
  const root = sessionsRoot();
  // Deleted only at the physical path the resolver reached, with no link anywhere below the sessions dir.
  const r = root ? require('./fence-resolver').resolveBelow(root, name) : null;
  if (!r || !r.ok || !r.exists) { throw new Error('not a plain file below the sessions directory'); }
  fs.unlinkSync(r.physical);
}

/**
 * Compose the doctor check line for the metadata tmp-orphan sweep. Pure
 * decision logic (list/sweep side effects come in via `d`); src/cli-handlers-doctor.js
 * wraps this in guard() the same way it wires the sibling sessions-index-tmp check.
 * @param {{listSessionMetadataTmpFiles: () => Array<{name:string, mtimeMs:number}>,
 *   fix?: boolean, now: () => number, unlinkSessionMetadataTmp: (name: string) => void}} d
 * The four `message` strings below are byte-identical to the index sibling's
 * (session-index-tmp-sweep.js's evaluateSessionIndexTmpSweep, same four
 * ok/warn returns) on purpose — `id`/`name` and the `fixDetail` wording are
 * the only disambiguators between the two rows. Reword one side and the
 * pairing silently breaks: reword both, or neither.
 */
function evaluateSessionMetadataTmpSweep(d) {
  const id = 'session-metadata-tmp'; const name = 'Session metadata tmp files';
  const files = d.listSessionMetadataTmpFiles() || [];
  if (files.length === 0) {
    return { id, name, status: 'ok', message: '0 orphaned tmp files', hint: null };
  }
  if (!d.fix) {
    return { id, name, status: 'warn', message: `${files.length} orphaned tmp file(s) — run with --fix`, hint: HINTS.sweepSessionMetadataTmp };
  }
  const nowMs = d.now();
  const sweepable = files.filter((f) => (nowMs - f.mtimeMs) > AGE_THRESHOLD_MS);
  let swept = 0;
  for (const f of sweepable) {
    try { d.unlinkSessionMetadataTmp(f.name); swept += 1; } catch { /* best-effort — report what we got */ }
  }
  const remaining = files.length - swept;
  if (remaining === 0) {
    const fixFields = swept > 0 ? { fixed: true, fixDetail: `swept ${swept} orphaned session-metadata tmp file(s)` } : {};
    return { id, name, status: 'ok', message: `swept ${swept} orphaned tmp file(s)`, hint: null, ...fixFields };
  }
  return { id, name, status: 'warn', message: `swept ${swept}, ${remaining} remaining (too fresh or unremovable)`, hint: HINTS.sweepSessionMetadataTmp };
}

module.exports = {
  AGE_THRESHOLD_MS, listSessionMetadataTmpFiles, unlinkSessionMetadataTmp, evaluateSessionMetadataTmpSweep,
};
