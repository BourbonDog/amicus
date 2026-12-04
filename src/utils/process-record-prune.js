/**
 * Prune of the process record folder (utils/process-record.js). It runs on a record write at most once per
 * PRUNE_INTERVAL_MS (a stamp file in the folder) and deletes by the same rule as a lookup: a record whose
 * boot identity matches this boot and whose process is gone or no longer matches its start identity, or a
 * record over the age limit. A record from another boot or another machine is left alone until it is
 * over-age; so is a record whose process is alive and matches. A malformed record or a stale temp file is
 * deleted once its file is older than the age limit (it carries no boot identity to judge). Past
 * MAX_RECORDS kept records, one warning is logged and nothing more is deleted.
 */
'use strict';

const path = require('path');
const io = require('./process-record-io');

const MAX_RECORDS = 512;
const PRUNE_INTERVAL_MS = 10 * 60 * 1000;
const STAMP = '.pruned';
const NAME_RE = /^[0-9a-f]{40}\.json$/;

const rec = () => require('./process-record');

/** Prune when the stamp says the last prune is older than PRUNE_INTERVAL_MS. Never throws. */
function maybePrune(s, dir) {
  const stamp = path.join(dir, STAMP);
  try {
    let last = NaN;
    try { if (s.fs.lstatSync(stamp).isFile()) { last = Number(s.fs.readFileSync(stamp, 'utf-8')); } } catch { /* no stamp yet */ }
    const now = s.now();
    if (Number.isFinite(last) && now >= last && now - last < PRUNE_INTERVAL_MS) { return; }
    s.fs.writeFileSync(stamp, String(now), { mode: 0o600 });
    pruneWith(s, dir);
  } catch { /* best-effort */ }
}

/**
 * @param {object} [deps] tests only (process-record.js seams)
 * @returns {number} records deleted
 */
function pruneRecords(deps) {
  const s = rec().seams(deps);
  const dir = rec().recordsDir();
  return io.judgeFolder(dir, s.ioDeps).ok ? pruneWith(s, dir) : 0;
}

function pruneWith(s, dir) {
  const { judgeProcess, matches, DELETE_STATES, MAX_AGE_MS } = rec();
  const remove = (file) => { try { s.fs.unlinkSync(file); return true; } catch { return false; } };
  const oldFile = (file) => { try { return s.now() - s.fs.lstatSync(file).mtimeMs > MAX_AGE_MS; } catch { return false; } };
  let removed = 0; let kept = 0;
  for (const name of s.fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    if (name.endsWith('.tmp')) {
      try { if (s.now() - s.fs.lstatSync(file).mtimeMs > 60 * 60 * 1000 && remove(file)) { removed += 1; } } catch { /* gone */ }
      continue;
    }
    if (!NAME_RE.test(name)) { continue; }
    const r = io.readRecordFile(file, s.ioDeps);
    if (r.missing) { continue; }
    const record = r.record;
    if (r.reason || !matches(record, record.project, record.kind, record.id, record.slot)) {
      if (oldFile(file) && remove(file)) { removed += 1; } else { kept += 1; }
      continue;
    }
    if (DELETE_STATES.has(judgeProcess(record, s))) { if (remove(file)) { removed += 1; } } else { kept += 1; }
  }
  if (kept > MAX_RECORDS) { require('./logger').logger.warn('More process records than expected; none removed', { kept, max: MAX_RECORDS }); }
  return removed;
}

module.exports = { MAX_RECORDS, PRUNE_INTERVAL_MS, maybePrune, pruneRecords };
