/**
 * @module utils/doctor-engine-prepare-check
 * The `engine-prepared` doctor row ("Engine prepared"), split out of src/cli-handlers-doctor.js to keep that
 * file under the 300-line gate (mirrors doctor-engine-check.js).
 *
 * It reports whether every engine config folder holds the plugin package the engine would otherwise install
 * on its first request (engine-prepare.js :: prepareEngine, BACKLOG B-CL-32). `--fix` prepares it now, past
 * the 24 h failure back-off (`force`), with the notices of engine-prepare-lines.js :: LINES on stderr as
 * `Notice: <line>` (stdout stays the report or the JSON). AMICUS_ENGINE_PREPARE=0 is checked first, before
 * any folder is read, in the doctor's env and in the real process.env alike (preparationOff).
 *
 * A folder is prepared by the one readiness rule (B-ENG-10 (a)) that engine-prepare.js :: prepareEngine uses: it
 * passes engine-prepare-marker.js :: isFolderComplete (the engine's own skip test, and no unfinished-preparation
 * marker). A marked folder the row names reads `(an earlier preparation stopped before it finished)`
 * (engine-prepare-marker.js :: isUnfinished), unless a live process holds its lock (below).
 *
 * A folder that is not prepared and that amicus cannot write (engine-prepare-folder.js :: isFolderWritable)
 * is skipped, as prepareEngine and the engine skip it: the row names it as skipped and never warns for it,
 * and neither `--fix` nor `amicus init` (cli-handlers-init.js, through preparedMessage) calls it prepared.
 * Plain doctor is read-only: it decides writability with engine-prepare-folder.js ::
 * isFolderWritableWithoutCreating, so a missing folder is never made (it counts as unprepared and writable). A
 * folder that looks prepared while a live process holds its preparation lock (K1: another amicus is still installing
 * into it; engine-prepare-lock.js :: isLockLive, read-only) counts as not prepared, and the row says so.
 */
'use strict';

const ROW = { id: 'engine-prepared', name: 'Engine prepared' };
const FIX_HINT = 'Run `amicus doctor --fix` to prepare it now.';

function mods(d) {
  const prep = require('./engine-prepare');
  const folder = require('./engine-prepare-folder');
  const marker = require('./engine-prepare-marker');
  return {
    // Off when the env given OR the real process.env says AMICUS_ENGINE_PREPARE=0: a caller's own env (the
    // doctor's test deps pass `env: {}`) never turns preparation back on where the process turned it off, as
    // tests/setup/global-setup.js does for every unit run. `d.preparationDisabled` replaces the whole decision.
    disabled: d.preparationDisabled || ((env) => prep.preparationDisabled(env) || prep.preparationDisabled(process.env)),
    // K2: --fix prepares through the one guarded entry, so a doctor killed while npm runs stops npm first.
    prepareEngine: d.prepareEngine || ((o) => require('./engine-prepare-cli').prepareGuarded(o)),
    engineFolders: d.engineFolders || folder.engineFolders,
    isPrepared: (f) => (d.isFolderPrepared || marker.isFolderComplete)(f, { fs: d.fs }), // B-ENG-10 (a): the marker too
    isUnfinished: (f) => (d.isUnfinished || marker.isUnfinished)(f, { fs: d.fs }), // read-only
    isWritable: (f) => (d.isFolderWritable || folder.isFolderWritable)(f, { fs: d.fs }), // after a preparation (--fix, init)
    mayWrite: (f) => (d.isFolderWritable || folder.isFolderWritableWithoutCreating)(f, { fs: d.fs }), // plain doctor: read-only
    isLockLive: (f) => (d.isLockLive || require('./engine-prepare-lock').isLockLive)(f, { fs: d.fs }), // K1: read-only
    readFailure: d.readFailureRecord || prep.readFailureRecord,
    writeStderr: d.writeStderr || ((text) => process.stderr.write(text)),
  };
}

/**
 * Each folder as prepareEngine sees it: prepared; skipped (not prepared, and amicus cannot write it,
 * probed only for a folder that is not prepared); or unprepared (not prepared and writable: the only kind
 * that warns). `writable` is m.isWritable after a preparation, m.mayWrite on plain doctor's read-only path; plain
 * doctor's `prepared` also asks that no live process holds the folder's lock (K1).
 */
function sortFolders(folders, m, writable = m.isWritable, prepared = m.isPrepared) {
  const s = { prepared: [], skipped: [], unprepared: [] };
  for (const f of folders) {
    if (prepared(f)) { s.prepared.push(f); } else if (writable(f)) { s.unprepared.push(f); } else { s.skipped.push(f); }
  }
  return s;
}

const skippedText = (skipped) => `skipped: amicus cannot write ${skipped.join(', ')} (the engine skips ${skipped.length > 1 ? 'them' : 'it'} too)`;

/** The ok message when no writable folder is left unprepared. */
function readyText(s) {
  const parts = [];
  if (s.prepared.length) { parts.push(`plugin package present in ${s.prepared.join(', ')}`); }
  if (s.skipped.length) { parts.push(skippedText(s.skipped)); }
  return parts.join('; ') || 'no engine folder to prepare';
}

function messageFor(r, m) {
  const s = sortFolders((r && r.folders) || [], m);
  if (r.state === 'prepared') {
    const took = `prepared in ${Math.max(1, Math.round(r.ms / 1000))} s`;
    return s.skipped.length ? `${took}; ${skippedText(s.skipped)}` : took;
  }
  return s.skipped.length ? readyText(s) : 'already prepared';
}

/**
 * The words for a preparation that ended 'ready' or 'prepared', shared by `doctor --fix` and `amicus init`'s
 * engine step so the two never disagree: a skipped folder is named as skipped, never as prepared. Reads only
 * the folders prepareEngine returned (`r.folders`).
 * @param {{state: string, ms?: number, folders?: string[]}} r prepareEngine's result
 * @param {{isFolderPrepared?: Function, isFolderWritable?: Function}} [d] injectable folder checks
 * @returns {string} 'already prepared' | 'prepared in <N> s', each with the skipped folders when there are any
 */
function preparedMessage(r, d = {}) { return messageFor(r, mods(d)); }

/**
 * Is preparation turned off for these deps: `d.env` (else process.env) or the real process.env says
 * AMICUS_ENGINE_PREPARE=0, or the injected `d.preparationDisabled` says so. The doctor row and `amicus init`'s
 * engine step decide with it, before any folder is read.
 * @param {{env?: object, preparationDisabled?: (env: object) => boolean}} [d]
 * @returns {boolean}
 */
function preparationOff(d = {}) { return mods(d).disabled(d.env || process.env); }

/**
 * @param {{env?: object, fix?: boolean, preparationDisabled?: (env: object) => boolean, prepareEngine?: Function,
 *   engineFolders?: Function, isFolderPrepared?: Function, isFolderWritable?: Function, isLockLive?: Function,
 *   isUnfinished?: Function, readFailureRecord?: Function, writeStderr?: (text: string) => void, fs?: object}} d doctor
 *   deps (every function injectable; `fs` is the folder checks'). isFolderPrepared defaults to
 *   engine-prepare-marker.js :: isFolderComplete, isUnfinished to engine-prepare-marker.js :: isUnfinished.
 * @returns {Promise<{id: string, name: string, status: 'ok'|'warn', message: string, hint: string|null, fixed?: boolean}>}
 */
async function evaluateEnginePrepared(d) {
  const env = d.env || process.env;
  const m = mods(d);
  if (m.disabled(env)) {
    return { ...ROW, status: 'ok', message: 'preparation turned off (AMICUS_ENGINE_PREPARE=0)', hint: null };
  }
  if (d.fix) { return fixIt(m, env); }
  const s = sortFolders(m.engineFolders({ env }), m, m.mayWrite, (f) => m.isPrepared(f) && !m.isLockLive(f));
  if (s.unprepared.length === 0) {
    return { ...ROW, status: 'ok', message: readyText(s), hint: null };
  }
  const rec = m.readFailure();
  const failed = rec ? `; last attempt failed ${rec.when}: ${rec.cause}` : '';
  const first = s.unprepared[0];
  const why = m.isLockLive(first) ? ' (another amicus is preparing it now)'
    : m.isUnfinished(first) ? ' (an earlier preparation stopped before it finished)' : '';
  return { ...ROW, status: 'warn', message: `not prepared: ${first}${why}${failed}`, hint: FIX_HINT };
}

/** `--fix`'s notice sink: `Notice: <line>` on stderr, each line once; a dead stderr never stops the repair. */
function noticeSink(m) {
  const seen = new Set();
  return (line) => {
    if (seen.has(line)) { return; }
    seen.add(line);
    try { m.writeStderr(`Notice: ${line}\n`); } catch { /* the row still reports the result */ }
  };
}

async function fixIt(m, env) {
  const r = await m.prepareEngine({ force: true, env, notify: noticeSink(m) });
  if (r && (r.state === 'ready' || r.state === 'prepared')) {
    return { ...ROW, status: 'ok', message: messageFor(r, m), hint: null, fixed: r.state === 'prepared' };
  }
  const cause = (r && r.cause) || 'unknown cause';
  return { ...ROW, status: 'warn', message: `could not prepare: ${cause}`, hint: FIX_HINT };
}

module.exports = { evaluateEnginePrepared, preparedMessage, preparationOff };
