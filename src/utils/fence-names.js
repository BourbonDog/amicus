/**
 * The resolver's NAME rules (utils/fence-resolver.js: read its contract): pure string work, no
 * filesystem call. A component of a path that comes from a file or an id is judged here before the
 * resolver looks at it, so no caller has to remember to validate an id.
 *
 * Measured on Windows 11 (2026-12-03, Node 24, NTFS, LOCAL junctions under the OS temp dir): lstat,
 * stat and a read through `name.`, `name `, `name. `, `name..` and `name:x` answer ENOENT;
 * `name::$DATA` answers EPERM; `CON`, `NUL`, `AUX`, `COM1`, `nul.txt` and `CON.` answer ENOENT. The
 * spellings that DO reach the entry are another letter case, its 8.3 short name and
 * `name::$INDEX_ALLOCATION`: lstat then reports the junction as a link. So none of these is ever a
 * plain entry name, and the resolver refuses each one (the existing ones by the listing rule in
 * fence-resolver.js, the rest here). Leaf module: `path` only.
 */
'use strict';

const path = require('path');

/** A Windows reserved device name, judged on the part before the first dot with trailing spaces removed. */
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)$/i;

/** Does `s` hold a control character (C0 or DEL)? Built from code points. */
function hasControl(s) {
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (c < 32 || c === 127) { return true; }
  }
  return false;
}

/**
 * Is the path component `c` NOT a plain entry name on `platform`? Everywhere: empty, or holding a
 * control character. On Windows also: a character Windows does not allow in a name (`:` names a
 * stream), a trailing dot or space, or a reserved device name; and, for a component that does not
 * exist yet (`missing`), the 8.3 short-name shape `~<digit>` (an existing component is held to its
 * parent's listing instead).
 * @param {unknown} c
 * @param {string} platform
 * @param {boolean} missing
 * @returns {boolean}
 */
function refusedName(c, platform, missing) {
  if (typeof c !== 'string' || !c || hasControl(c)) { return true; }
  if (platform !== 'win32') { return false; }
  if (/[<>:"|?*]/.test(c) || /[. ]$/.test(c) || DEVICE.test(c.split('.')[0].replace(/ +$/, ''))) { return true; }
  return missing && /~[0-9]/.test(c);
}

/**
 * Is `rel` NOT one plain relative path (a resolveBelow or sessions-dir `rel`)? True for a non-string or
 * empty one, an absolute, rooted or drive-relative one (`C:x`), and one with an empty, `.` or `..`
 * component (a doubled or trailing separator included).
 * @param {unknown} rel
 * @param {string} platform
 * @returns {boolean}
 */
function refusedRel(rel, platform) {
  if (typeof rel !== 'string' || !rel) { return true; }
  const P = platform === 'win32' ? path.win32 : path.posix;
  if (P.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) { return true; }
  return rel.split(platform === 'win32' ? /[\\/]/ : '/').some((c) => c === '' || c === '.' || c === '..');
}

module.exports = { refusedName, refusedRel, hasControl };
