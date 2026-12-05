/**
 * The darwin letter-case rule for where the resolver starts a walk (utils/fence-resolver.js :: resolvePhysical,
 * `start`). An absolute path whose leading components spell the TRUSTED folder `base` in another letter case lies
 * inside `base` when the volume holding `base` ignores case (default macOS): the walk then starts from `base` and
 * judges the rest under the spellings `base`'s folders list (contract point 6). Whether the volume ignores case is
 * asked of `base` only: `base`, and `base` with every letter's case swapped, must be one entry (lstat: the same
 * device and inode, both numbers). A path an agent or a file picked is never looked at here. Linux never folds
 * (`/p/Proj` and `/p/proj` are two folders), and win32 needs no help (path.win32.relative ignores case).
 * Leaf module: no load-time requires.
 */
'use strict';

const swapCase = (s) => s.replace(/[a-z]/gi, (ch) => (ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase()));

/**
 * `abs` relative to `base` (POSIX separators, as fence-resolver's `within` returns it) when its leading components
 * spell `base` in another letter case on a volume that ignores case; else null. Never throws.
 * @param {string} platform
 * @param {string} base the trusted folder, resolved
 * @param {string} abs an absolute, resolved path
 * @param {(p: string) => object} lstat the resolver's lstat (remembered for the reader call)
 * @returns {string|null}
 */
function foldedWithin(platform, base, abs, lstat) {
  if (platform !== 'darwin') { return null; }
  const bs = base.split('/').filter(Boolean); const as = abs.split('/').filter(Boolean);
  if (as.length < bs.length || !bs.every((c, i) => c.toLowerCase() === as[i].toLowerCase())) { return null; }
  const swapped = swapCase(base);
  if (swapped === base) { return null; } // no letter in it: the spelling already decided
  try {
    const a = lstat(base); const b = lstat(swapped);
    const same = a && b && typeof a.ino === 'number' && typeof a.dev === 'number' && a.ino === b.ino && a.dev === b.dev;
    return same ? as.slice(bs.length).join('/') : null;
  } catch { return null; } // the swapped spelling is not there: the volume tells case apart
}

module.exports = { foldedWithin };
