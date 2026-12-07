/**
 * @module council/tree-sweep
 * #307 step 3a, council round 1 (A4, C1, D3): the owner marker beside each snapshot folder, and the sweep of
 * leftovers a hard kill left behind (no exit hook ran).
 *
 * Layout: the seat's folder is `<temp root>/amicus-tree-XXXXXX` (unchanged); its marker is the sibling FILE
 * `<temp root>/amicus-tree-XXXXXX.owner.json`, outside the folder the seat may read, holding `{pid, started}`.
 * The sweep removes a folder only when ALL hold: its name is the one mkdtemp gives (`amicus-tree-` and six
 * letters or digits); its marker exists and parses; the owner pid is not alive (`process.kill(pid, 0)`; EPERM
 * counts as alive); and the marker's start time is over 24 hours old. A folder with no marker is never touched:
 * it is someone else's, or a copy in the instant between its creation and its marker.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SWEEP_AGE_MS = 24 * 60 * 60 * 1000;
const MARKER_SUFFIX = '.owner.json';
/** The names createSnapshotDir makes: mkdtemp's prefix plus its six random characters. */
const TREE_NAME = /^amicus-tree-[A-Za-z0-9]{6}$/;

/** Remove a path, best effort, synchronously (safe inside an 'exit' handler). */
function removeQuietly(p) {
  try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
}

/** The marker path of a snapshot folder. @param {string} dir @returns {string} */
const markerOf = (dir) => `${dir}${MARKER_SUFFIX}`;

/**
 * Write the owner marker of a new snapshot folder ('wx': never over an existing entry, a link included).
 * @param {string} dir @param {{pid?: number, started?: number}} [owner] tests only
 * @throws when the marker cannot be written (the caller removes the folder)
 */
function writeMarker(dir, owner = {}) {
  const body = JSON.stringify({ pid: owner.pid || process.pid, started: owner.started === undefined ? Date.now() : owner.started });
  const fd = fs.openSync(markerOf(dir), 'wx', 0o600);
  try { fs.writeSync(fd, body); } finally { fs.closeSync(fd); }
}

/** `{pid, started}` from a marker, or null when it is missing, a link, too big or does not parse to that shape. */
function readMarker(file) {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > 4096) { return null; }
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!m || !Number.isSafeInteger(m.pid) || m.pid <= 0 || !Number.isFinite(m.started)) { return null; }
    return { pid: m.pid, started: m.started };
  } catch { return null; }
}

/** True unless the system says no such process: EPERM (it exists, owned by someone else) counts as alive. */
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return !(err && err.code === 'ESRCH'); }
}

/**
 * Remove abandoned snapshot folders (and their markers) in `root`; never throws.
 * @param {string} root the physical temp root
 * @param {number} now
 * @param {{pidAlive?: function(number): boolean}} [deps] tests only
 */
function sweepOld(root, now, deps = {}) {
  const alive = deps.pidAlive || pidAlive;
  let names = [];
  try { names = fs.readdirSync(root); } catch { return; }
  for (const name of names) {
    if (!TREE_NAME.test(name)) { continue; }
    const full = path.join(root, name);
    try {
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink() || !st.isDirectory()) { continue; }
    } catch { continue; } // gone already
    const marker = readMarker(markerOf(full));
    // Named mutant SWEEPSUNMARKED: read a missing marker as an old, dead owner (`|| { pid: 2147483646, started: 0 }` above) and drop the next line.
    if (!marker) { continue; }
    // Named mutant SWEEPSLIVE: drop the `alive(marker.pid) ||` below.
    if (alive(marker.pid) || now - marker.started <= SWEEP_AGE_MS) { continue; }
    removeQuietly(full);
    removeQuietly(markerOf(full));
  }
}

module.exports = { sweepOld, writeMarker, readMarker, markerOf, removeQuietly, pidAlive, MARKER_SUFFIX, SWEEP_AGE_MS, TREE_NAME };
