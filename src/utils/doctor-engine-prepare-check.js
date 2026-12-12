/**
 * @module utils/doctor-engine-prepare-check
 * The `engine-prepared` doctor row ("Engine prepared"), split out of src/cli-handlers-doctor.js to keep that
 * file under the 300-line gate (mirrors doctor-engine-check.js).
 *
 * It reports whether every engine config folder holds the plugin package the engine would otherwise install
 * on its first request (engine-prepare.js :: prepareEngine, BACKLOG B-CL-32). `--fix` prepares it now, past
 * the 24 h failure back-off (`force`). AMICUS_ENGINE_PREPARE=0 is checked first, before any folder is read.
 */
'use strict';

const ROW = { id: 'engine-prepared', name: 'Engine prepared' };
const FIX_HINT = 'Run `amicus doctor --fix` to prepare it now.';

function mods(d) {
  const prep = require('./engine-prepare');
  const folder = require('./engine-prepare-folder');
  return {
    disabled: prep.preparationDisabled,
    prepareEngine: d.prepareEngine || prep.prepareEngine,
    engineFolders: d.engineFolders || folder.engineFolders,
    isPrepared: d.isFolderPrepared || folder.isFolderPrepared,
    readFailure: d.readFailureRecord || prep.readFailureRecord,
  };
}

/**
 * @param {{env?: object, fix?: boolean, prepareEngine?: Function, engineFolders?: Function,
 *   isFolderPrepared?: Function, readFailureRecord?: Function}} d doctor deps (all four functions injectable)
 * @returns {Promise<{id: string, name: string, status: 'ok'|'warn', message: string, hint: string|null, fixed?: boolean}>}
 */
async function evaluateEnginePrepared(d) {
  const env = d.env || process.env;
  const m = mods(d);
  if (m.disabled(env)) {
    return { ...ROW, status: 'ok', message: 'preparation turned off (AMICUS_ENGINE_PREPARE=0)', hint: null };
  }
  if (d.fix) { return fixIt(m, env); }
  const folders = m.engineFolders({ env });
  const unprepared = folders.filter((f) => !m.isPrepared(f));
  if (unprepared.length === 0) {
    return { ...ROW, status: 'ok', message: `plugin package present in ${folders.join(', ')}`, hint: null };
  }
  const rec = m.readFailure();
  const failed = rec ? `; last attempt failed ${rec.when}: ${rec.cause}` : '';
  return { ...ROW, status: 'warn', message: `not prepared: ${unprepared[0]}${failed}`, hint: FIX_HINT };
}

async function fixIt(m, env) {
  const r = await m.prepareEngine({ force: true, env });
  if (r && (r.state === 'ready' || r.state === 'prepared')) {
    const note = r.state === 'prepared' ? `prepared in ${Math.max(1, Math.round(r.ms / 1000))} s` : 'already prepared';
    return { ...ROW, status: 'ok', message: note, hint: null, fixed: r.state === 'prepared' };
  }
  const cause = (r && r.cause) || 'unknown cause';
  return { ...ROW, status: 'warn', message: `could not prepare: ${cause}`, hint: FIX_HINT };
}

module.exports = { evaluateEnginePrepared };
