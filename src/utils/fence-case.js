/**
 * The darwin letter-case rule for where the resolver starts a walk (utils/fence-resolver.js :: resolvePhysical,
 * `start`). An absolute path whose leading components spell the TRUSTED folder `base` with only its ASCII letters in
 * another case lies inside `base` when the probe PROVES that those lookups ignore case: `base`, and `base` with every
 * ASCII letter's case swapped, must be one entry (lstat: the same device and a non-zero inode, both numbers). Only
 * what the probe swapped may differ: every other character (a non-ASCII letter included) must match exactly, and a
 * `base` with no ASCII letter is never folded. The probe asks about `base` only: a path an agent or a file picked is
 * never looked at here. The walk then starts from `base` and judges the rest under the spellings `base`'s folders
 * list (contract point 6). Linux never folds (`/p/Proj` and `/p/proj` are two folders), and win32 needs no help
 * (path.win32.relative ignores case). No whole-string case mapping (toLowerCase and the like) is used.
 * Leaf module: no load-time requires.
 */
'use strict';

const ASCII_LETTER = /[A-Za-z]/g;
const swapAscii = (s) => s.replace(ASCII_LETTER, (ch) => String.fromCharCode(ch.charCodeAt(0) ^ 0x20));
const foldAscii = (s) => s.replace(/[A-Z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x20));

/**
 * `abs` relative to `base` (POSIX separators, as fence-resolver's `within` returns it) when its leading components
 * spell `base` with only ASCII letters in another case, on a volume the probe proved ignores that case; else null.
 * Never throws.
 * @param {string} platform
 * @param {string} base the trusted folder, resolved
 * @param {string} abs an absolute, resolved path
 * @param {(p: string) => object} lstat the resolver's lstat (remembered for the reader call)
 * @returns {string|null}
 */
function foldedWithin(platform, base, abs, lstat) {
  if (platform !== 'darwin') { return null; }
  const swapped = swapAscii(base);
  if (swapped === base) { return null; } // no ASCII letter in it: nothing can be proved, so nothing is folded
  const bs = base.split('/').filter(Boolean); const as = abs.split('/').filter(Boolean);
  if (as.length < bs.length || !bs.every((c, i) => foldAscii(c) === foldAscii(as[i]))) { return null; }
  try {
    const a = lstat(base); const b = lstat(swapped);
    const same = !!a && !!b && typeof a.ino === 'number' && typeof a.dev === 'number' && a.ino !== 0
      && a.ino === b.ino && a.dev === b.dev;
    return same ? as.slice(bs.length).join('/') : null;
  } catch { return null; } // the swapped spelling is not there: the volume tells case apart
}

module.exports = { foldedWithin };
