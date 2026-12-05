/**
 * The LENGTH rule of the text gate: a path longer than the platform can open is refused by its text, before
 * any walk or filesystem call (root-gate.js :: passesRootGate, project-root-allowlist.js :: passesPathTextRule).
 * The bounds are the platforms' own:
 * - Windows: 32,767 UTF-16 units for a whole path (the extended-length limit Node's fs uses), 255 per name (NTFS).
 * - Linux: PATH_MAX 4096 bytes; 255 per name.
 * - macOS and the other POSIX systems: PATH_MAX 1024 bytes; 255 per name.
 * A path at a bound passes; one unit over it is refused. A whole path is counted in UTF-8 bytes on POSIX (the
 * kernel's PATH_MAX) and in UTF-16 units on Windows (a JS string's length); a name is counted in UTF-16 units on
 * every platform (the most any file system allows: HFS+, NTFS, ntfs3). Nothing usable is refused: the operating
 * system would refuse such a path itself.
 * Leaf module: no require.
 */
'use strict';

const NAME_MAX = 255;

/**
 * The bounds for `platform`.
 * @param {string} [platform]
 * @returns {{path: number, name: number, unit: 'utf16'|'bytes'}}
 */
function limitsFor(platform = process.platform) {
  if (platform === 'win32') { return { path: 32767, name: NAME_MAX, unit: 'utf16' }; }
  if (platform === 'linux') { return { path: 4096, name: NAME_MAX, unit: 'bytes' }; }
  return { path: 1024, name: NAME_MAX, unit: 'bytes' };
}

/**
 * Is `p` longer than `platform` can open, as a whole or in one name? Pure and linear; false for a non-string
 * (the gate's other rules judge that).
 * @param {unknown} p
 * @param {string} [platform]
 * @returns {boolean}
 */
function pathTextTooLong(p, platform = process.platform) {
  if (typeof p !== 'string') { return false; }
  const lim = limitsFor(platform);
  // A UTF-8 byte count is never below the UTF-16 unit count, so a string over the bound in units is over it in bytes.
  if (p.length > lim.path) { return true; }
  const size = lim.unit === 'utf16' ? (s) => s.length : (s) => Buffer.byteLength(s, 'utf8');
  if (size(p) > lim.path) { return true; }
  // A NAME is counted in UTF-16 units everywhere: HFS+, NTFS and Linux's ntfs3 allow 255 of them, which can be more than
  // 255 UTF-8 bytes; a file system with a byte limit refuses a longer name itself, so nothing usable is refused here.
  return p.split(platform === 'win32' ? /[\\/]/ : /\//).some((name) => name.length > lim.name);
}

module.exports = { limitsFor, pathTextTooLong, NAME_MAX };
