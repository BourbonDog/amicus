'use strict';

/**
 * A FILE symbolic link at `at` without the symlink privilege (a Windows machine without it cannot make one), so the
 * same rows run everywhere. Through jest spies on the real `fs` (the object every amicus module requires), `at`
 * answers as a link to `target` does:
 * - lstatSync(at) says a symbolic link, and its parent's listing (readdirSync with file types) lists it as one;
 * - readlinkSync(at) answers `target`;
 * - at holds a copy of `target`'s bytes, so any call that FOLLOWS it (readFileSync, statSync, an open without
 *   O_NOFOLLOW) reads what the link's target holds, exactly as a followed link would;
 * - an open WITH O_NOFOLLOW answers ELOOP, as Linux and macOS do.
 * Every open and whole-file read of `at` is recorded in `touches`: a reader that refuses the link never reaches one.
 * Install inside a test; jest.restoreAllMocks() removes the spies. Paths compare case-folded on Windows.
 * watchReads(at) is the recording half alone, for a REAL link.
 */

const fs = require('fs');
const path = require('path');

const keyOf = (p) => { const r = path.resolve(String(p)); return process.platform === 'win32' ? r.toLowerCase() : r; };

/** A copy of a stat or dirent object that answers as a symbolic link. */
function asLink(obj) {
  return Object.assign(Object.create(Object.getPrototypeOf(obj)), obj,
    { isSymbolicLink: () => true, isFile: () => false, isDirectory: () => false });
}

/**
 * Record every open and whole-file read of `at` (path arguments only, never data).
 * @param {string} at
 * @param {{onOpen?: Function}} [o] `onOpen(flags)`: may throw instead of opening (the simulation's ELOOP)
 * @returns {{touches: Array<[string, *]>}}
 */
function watchReads(at, o = {}) {
  const K = keyOf(at);
  const touches = [];
  const realOpen = fs.openSync; const realRead = fs.readFileSync;
  jest.spyOn(fs, 'openSync').mockImplementation((p, flags, ...rest) => {
    if (typeof p === 'string' && keyOf(p) === K) { touches.push(['openSync', flags]); if (o.onOpen) { o.onOpen(flags); } }
    return realOpen.call(fs, p, flags, ...rest);
  });
  jest.spyOn(fs, 'readFileSync').mockImplementation((p, ...rest) => {
    if (typeof p === 'string' && keyOf(p) === K) { touches.push(['readFileSync']); }
    return realRead.call(fs, p, ...rest);
  });
  return { touches };
}

/**
 * Make `at` answer as a file link to `target` (module doc). `at` is replaced by a copy of `target`.
 * @param {string} at
 * @param {string} target
 * @returns {{touches: Array<[string, *]>}}
 */
function simulateFileLink(at, target) {
  fs.rmSync(at, { force: true });
  fs.copyFileSync(target, at); // what following the link reads
  const K = keyOf(at); const dirK = keyOf(path.dirname(at)); const name = path.basename(at);
  const realLstat = fs.lstatSync; const realReaddir = fs.readdirSync; const realReadlink = fs.readlinkSync;
  jest.spyOn(fs, 'lstatSync').mockImplementation((p, ...rest) => {
    const st = realLstat.call(fs, p, ...rest);
    return st && typeof p === 'string' && keyOf(p) === K ? asLink(st) : st;
  });
  jest.spyOn(fs, 'readdirSync').mockImplementation((p, opts, ...rest) => {
    const out = realReaddir.call(fs, p, opts, ...rest);
    if (typeof p !== 'string' || keyOf(p) !== dirK || !opts || !opts.withFileTypes) { return out; }
    return out.map((d) => (d.name === name ? asLink(d) : d));
  });
  jest.spyOn(fs, 'readlinkSync').mockImplementation((p, ...rest) => (typeof p === 'string' && keyOf(p) === K ? target : realReadlink.call(fs, p, ...rest)));
  const NOFOLLOW = require('fs/promises').constants.O_NOFOLLOW;
  return watchReads(at, {
    onOpen: (flags) => {
      if (typeof NOFOLLOW === 'number' && typeof flags === 'number' && (flags & NOFOLLOW)) { // eslint-disable-line no-bitwise
        throw Object.assign(new Error('ELOOP: too many symbolic links encountered'), { code: 'ELOOP' });
      }
    },
  });
}

module.exports = { simulateFileLink, watchReads };
