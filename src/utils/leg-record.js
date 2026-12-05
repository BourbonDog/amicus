/**
 * A wave leg's own record (metadata.json), read for an abort that acts on the leg: `amicus abort <wave>`
 * (cli-abort-wave.js) and MCP `amicus_abort` on a wave (mcp-server.js). A record the session reader refuses
 * (utils/run-file-read.js: a link, a hard link, not a regular file), one that cannot be read, and one that is
 * not a JSON object are answered with `why`, a fixed sentence naming the reason class only (an error code at
 * most, never the file's text or an error message), so the caller counts and names the leg it did not abort.
 * A record that is not there is `missing`: no leg session to act on, as before.
 */
'use strict';

const path = require('path');

const REFUSED = {
  link: 'it is a link',
  'hard-link': 'it shares its contents with another name on disk (a hard link)',
  'not-file': 'it is not a regular file',
};
const NOT_ABORTED = 'so the leg was not aborted.';

/**
 * @param {string} legDir the leg's session dir, as the door returned it
 * @returns {{meta: object} | {missing: true} | {why: string}}
 */
function readLegRecord(legDir) {
  let text;
  try { text = require('./run-file-read').readSessionFile(path.join(legDir, 'metadata.json')); } catch (err) {
    if (err && err.linkRefused) { return { why: `its record (metadata.json) was not read because ${REFUSED[err.reason] || REFUSED['not-file']}, ${NOT_ABORTED}` }; }
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) { return { missing: true }; }
    if (err && err.inconsistent) { return { why: `its record (metadata.json) kept changing while it was read, ${NOT_ABORTED}` }; }
    const code = err && typeof err.code === 'string' && /^E[A-Z0-9]{1,15}$/.test(err.code) ? ` (${err.code})` : '';
    return { why: `its record (metadata.json) could not be read${code}, ${NOT_ABORTED}` };
  }
  let meta;
  try { meta = JSON.parse(text); } catch { return { why: `its record (metadata.json) is not valid JSON, ${NOT_ABORTED}` }; }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) { return { why: `its record (metadata.json) is not a JSON object, ${NOT_ABORTED}` }; }
  return { meta };
}

module.exports = { readLegRecord };
