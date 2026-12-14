/**
 * Which pending engine folders one preparation tries, and the failure record it writes (r1 D3), split out of
 * engine-prepare.js to keep that file under the 300-line gate. engine-prepare.js :: prepare and prepareFolder use it.
 *
 * - honoured, backsOff: for FAILURE_BACKOFF_MS after the failure record's `at` (by the wall clock, R13.1), a run that is
 *   not forced (doctor --fix) skips the folders the record names in `folders` (engine-prepare-record.js), matched by
 *   their lock key (engine-prepare-lock.js :: lockKey: the real path, any case on win32). Every other pending folder is
 *   still prepared. A record of a failure outside any folder (folder '': a throw) backs off every folder.
 * - plan: the order a run tries the pending folders in: first the recorded ones a live process holds (H5: waited for;
 *   engine-prepare.js :: prepareFolder skips each after the wait if it is still unprepared), then every pending folder
 *   the record does not name. The recorded folders no live process holds are not tried; `untried` says there were some.
 * - backedOff: prepareFolder's check once it holds a folder's lock: the record, read again (another amicus may have
 *   failed on this folder while this run waited), when it backs off that folder (ruling: the same rule as plan's).
 * - lockFailure: a lock that could not be taken, recorded as a failure of its folder when one is due.
 * - walk: tries the folders in that order. A stop (`stopped`: aborted, or npm stopped) ends it at once; any other
 *   failure is kept (the first one) and the next folder is tried, so one folder that fails does not stop the others.
 *   The result is that first failure, even when a stop ended the walk after it (ruling: its line is still said; it was
 *   recorded, when one was due, as it happened).
 * - recordFailure: writes this run's record. `at`, `cause` and `folder` are its first recorded failure; `folders` is
 *   every folder that failed in this run and was recorded, then every folder of each record this run honoured (it did
 *   not retry them, so they stay backed off: two folders that both fail are never retried in turn inside the back-off).
 *   Ruling: the record's `at` is this run's, so the folders it keeps from an earlier record are backed off anew.
 * The run's state lives in ctx.backoff (engine-prepare.js :: context): { first, failed, carried }.
 */
'use strict';

const { readFailureRecord, writeFailureRecord } = require('./engine-prepare-record');
const { lockHeld, lockKey } = require('./engine-prepare-lock');

/** How long a recorded failure stops runs from retrying the folders it names. */
const FAILURE_BACKOFF_MS = 86400000;

/** The failure record this run honours: none when forced; else the record, while it is under FAILURE_BACKOFF_MS old. */
function honoured(ctx) {
  const rec = ctx.force ? null : readFailureRecord({ now: ctx.wall });
  return rec && ctx.wall() - rec.at < FAILURE_BACKOFF_MS ? rec : null;
}

/** Does `rec` back off `folder`: it names that folder (by its lock key), or names no folder at all (''). */
const backsOff = (rec, folder, platform) => rec.folders.some((f) => f === '' || lockKey(f, platform) === lockKey(folder, platform));

const addTo = (list, folders) => { for (const f of folders) { if (!list.includes(f)) { list.push(f); } } };

/**
 * @param {object} ctx engine-prepare.js :: context
 * @param {string[]} pending the folders that are not prepared and that amicus can write
 * @returns {{rec: object|null, order: string[], untried: boolean}} `rec`: the record honoured, if any
 */
function plan(ctx, pending) {
  const rec = honoured(ctx);
  if (!rec) { return { rec: null, order: pending, untried: false }; }
  addTo(ctx.backoff.carried, rec.folders);
  const recorded = pending.filter((f) => backsOff(rec, f, ctx.deps.platform));
  const held = recorded.filter((f) => lockHeld(ctx.acquire, f, ctx.deps.platform));
  return { rec, order: [...held, ...pending.filter((f) => !recorded.includes(f))], untried: held.length < recorded.length };
}

/** The failure record that backs off `folder` now (honoured), or null. A record it returns is kept by recordFailure. */
function backedOff(ctx, folder) {
  const rec = honoured(ctx);
  if (!rec || !backsOff(rec, folder, ctx.deps.platform)) { return null; }
  addTo(ctx.backoff.carried, rec.folders);
  return rec;
}

/**
 * @param {string[]} order
 * @param {(folder: string) => Promise<object>} tryFolder engine-prepare.js :: prepareFolder for one folder
 * @returns {Promise<{failed: object|null, skipped: object|null, installed: number}>} `failed`: the first failure (or the
 *   stop, when nothing failed before it) with its `folder`; `skipped`: the latest record a folder was skipped for
 */
async function walk(order, tryFolder) {
  const out = { failed: null, skipped: null, installed: 0 };
  for (const folder of order) {
    const r = await tryFolder(folder);
    if (r.error && r.stopped) { return { ...out, failed: out.failed || { ...r, folder } }; }
    if (r.error) {
      out.failed = out.failed || { ...r, folder };
    } else if (r.skipped) {
      out.skipped = r.skipped;
    } else if (r.installed) {
      out.installed += 1;
    }
  }
  return out;
}

/**
 * A lock prepareFolder could not take (engine-prepare-lock.js :: takeLock's error): recorded here, unless it is a stop or
 * none is due (R2, R7.1: `noRecord`). The result always carries `noRecord`, so engine-prepare.js :: fail records nothing more.
 * @param {object} ctx
 * @param {{error: string, stopped?: true, noRecord?: true}} lock
 * @param {string} folder
 * @returns {{error: string, stopped?: true, noRecord: true}}
 */
function lockFailure(ctx, lock, folder) {
  if (!lock.stopped && !lock.noRecord) { recordFailure(ctx, lock.error, folder); }
  return { ...lock, noRecord: true };
}

/**
 * Record a failure of this run (never throws: engine-prepare-record.js :: writeFailureRecord).
 * @param {object} ctx engine-prepare.js :: context
 * @param {string} cause
 * @param {string} folder the folder that failed ('' for a failure outside any folder)
 * @param {string[]} [folders] the folders it stops (default: [folder]); the engine version unread stops every one
 */
function recordFailure(ctx, cause, folder, folders = [folder]) {
  const b = ctx.backoff;
  if (!b.first) { b.first = { at: ctx.wall(), cause, folder }; }
  addTo(b.failed, folders);
  writeFailureRecord({ ...b.first, folders: [...b.failed, ...b.carried.filter((f) => !b.failed.includes(f))] });
}

module.exports = { FAILURE_BACKOFF_MS, plan, backedOff, walk, lockFailure, recordFailure };
