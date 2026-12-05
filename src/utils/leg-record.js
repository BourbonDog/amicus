/**
 * A session's own record (metadata.json) for an abort that acts on it: a wave leg in `amicus abort <wave>`
 * (cli-abort-wave.js) and MCP `amicus_abort` on a wave (mcp-server.js), and a council run's sub-wave
 * (council/abort-council.js). A record the session reader refuses (utils/run-file-read.js :: WHY: a link, a hard
 * link, not a regular file), one that cannot be read, one that is not a JSON object, and (for a wave) one with no
 * `legs` list are answered with `problem`, a fixed phrase naming the reason class only (an error code at most, never
 * the file's text or an error message), so the caller counts and names what it did not abort. A record that is not
 * there is `missing`: nothing to act on, as before.
 */
'use strict';

const path = require('path');

/**
 * @param {string} dir the session dir, as the door returned it
 * @returns {{meta: object} | {missing: true} | {problem: string}}
 */
function readRecord(dir) {
  const rf = require('./run-file-read');
  let text;
  try { text = rf.readSessionFile(path.join(dir, 'metadata.json')); } catch (err) {
    if (err && err.linkRefused) { return { problem: `its record (metadata.json) was not read because ${rf.WHY[err.reason] || rf.WHY['not-file']}` }; }
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) { return { missing: true }; }
    if (err && err.inconsistent) { return { problem: 'its record (metadata.json) kept changing while it was read' }; }
    const code = err && typeof err.code === 'string' && /^E[A-Z0-9]{1,15}$/.test(err.code) ? ` (${err.code})` : '';
    return { problem: `its record (metadata.json) could not be read${code}` };
  }
  let meta;
  try { meta = JSON.parse(text); } catch { return { problem: 'its record (metadata.json) is not valid JSON' }; }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) { return { problem: 'its record (metadata.json) is not a JSON object' }; }
  return { meta };
}

/**
 * A wave leg's record: `why` is a whole sentence for the leg the caller skips.
 * @param {string} legDir
 * @returns {{meta: object} | {missing: true} | {why: string}}
 */
function readLegRecord(legDir) {
  const r = readRecord(legDir);
  return r.problem ? { why: `${r.problem}, so the leg was not aborted.` } : r;
}

/**
 * A council sub-wave's legs for the count: `legs` (an array; [] for a record not there yet), or `problem` when the
 * record could not be read or lists no `legs` array.
 * @param {string} waveDir
 * @returns {{legs: unknown[]} | {problem: string}}
 */
function readWaveLegs(waveDir) {
  const r = readRecord(waveDir);
  if (r.problem) { return r; }
  if (r.missing) { return { legs: [] }; }
  return Array.isArray(r.meta.legs) ? { legs: r.meta.legs } : { problem: 'its record (metadata.json) has no list of legs' };
}

module.exports = { readRecord, readLegRecord, readWaveLegs };
