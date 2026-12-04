/**
 * The checks behind the user-level process record (utils/process-record.js): the record folder and a
 * record file are judged before anything in them is believed, and a process's start identity is read
 * where the platform gives one from a file (Linux: /proc/<pid>/stat). Every check fails closed: what
 * cannot be judged is a refusal, and a refusal means no signal. No program is started here.
 * Leaf module: fs, path.
 */
'use strict';

const fsDefault = require('fs');

/** Refusal reasons, fixed text (a result may print them; they never carry a value from a file). */
const REASONS = Object.freeze({
  unreadable: 'the record folder could not be read',
  notFolder: 'the record folder is not a folder',
  link: 'a record path is a link',
  owner: 'a record path belongs to another user',
  mode: 'a record path can be changed by other users',
  malformed: 'a record is malformed',
});

/** @returns {{fs: object, platform: string, getuid: (Function|null)}} the injected seams, defaulted */
function seams(deps = {}) {
  const getuid = deps.getuid !== undefined ? deps.getuid : (typeof process.getuid === 'function' ? process.getuid : null);
  // The open flags come from Node's own table (fs/promises' `constants`), never from an injected or replaced fs.
  const constants = deps.constants || require('fs/promises').constants;
  return { fs: deps.fs || fsDefault, platform: deps.platform || process.platform, getuid, constants };
}

/**
 * Owner and mode of a record path on POSIX: owned by this user, no access for group or others.
 * Windows has neither field in a useful form; there only the link checks stand.
 * @returns {string|null} a REASONS key, or null when the path passes
 */
function ownerModeReason(st, s) {
  if (s.platform === 'win32' || typeof s.getuid !== 'function') { return null; }
  if (st.uid !== s.getuid()) { return 'owner'; }
  if ((st.mode & 0o077) !== 0) { return 'mode'; }
  return null;
}

/**
 * Judge the record folder. `missing` when it does not exist (no record was ever written: not a refusal).
 * @param {string} dir
 * @param {object} [deps] tests only: {fs, platform, getuid}
 * @returns {{ok: true}|{missing: true}|{reason: string}} `reason`: a REASONS key
 */
function judgeFolder(dir, deps) {
  const s = seams(deps);
  let st;
  try { st = s.fs.lstatSync(dir); } catch (err) {
    return err && err.code === 'ENOENT' ? { missing: true } : { reason: 'unreadable' };
  }
  if (!st || typeof st.isSymbolicLink !== 'function') { return { reason: 'unreadable' }; }
  if (st.isSymbolicLink()) { return { reason: 'link' }; }
  if (!st.isDirectory()) { return { reason: 'notFolder' }; }
  const r = ownerModeReason(st, s);
  return r ? { reason: r } : { ok: true };
}

/**
 * Read one record file, refusing a link, a non-regular file, a file with another name on disk, and on
 * POSIX a file owned by another user or open to group/others.
 * @param {string} file
 * @param {object} [deps] tests only: {fs, platform, getuid, constants}
 * @returns {{record: object}|{missing: true}|{reason: string}}
 */
function readRecordFile(file, deps) {
  const s = seams(deps);
  let st;
  try { st = s.fs.lstatSync(file); } catch (err) {
    return err && err.code === 'ENOENT' ? { missing: true } : { reason: 'unreadable' };
  }
  if (!st || typeof st.isSymbolicLink !== 'function') { return { reason: 'unreadable' }; }
  if (st.isSymbolicLink()) { return { reason: 'link' }; }
  if (!st.isFile() || st.nlink > 1) { return { reason: 'link' }; }
  const r = ownerModeReason(st, s);
  if (r) { return { reason: r }; }
  // Read through one handle, opened without following a link where the platform can, and only when that
  // handle is the very file judged above (same device and inode): a swap in between is refused.
  const c = s.constants;
  const flags = c.O_RDONLY | (s.platform !== 'win32' && typeof c.O_NOFOLLOW === 'number' ? c.O_NOFOLLOW : 0);
  let fd;
  try { fd = s.fs.openSync(file, flags); } catch (err) {
    if (err && err.code === 'ENOENT') { return { missing: true }; }
    return { reason: err && err.code === 'ELOOP' ? 'link' : 'unreadable' };
  }
  let text;
  try {
    const fst = s.fs.fstatSync(fd);
    if (!fst.isFile() || fst.nlink > 1 || fst.ino !== st.ino || fst.dev !== st.dev) { return { reason: 'link' }; }
    text = s.fs.readFileSync(fd, 'utf-8');
  } catch { return { reason: 'unreadable' }; } finally { try { s.fs.closeSync(fd); } catch { /* closed */ } }
  try {
    const record = JSON.parse(text);
    return record && typeof record === 'object' && !Array.isArray(record) ? { record } : { reason: 'malformed' };
  } catch { return { reason: 'malformed' }; }
}

/**
 * A process's start identity, read from a file where the platform keeps one: Linux /proc/<pid>/stat field
 * 22 (start time in clock ticks after boot). macOS and Windows keep none that Node can read without
 * starting a program, so this is null there (the record then holds no identity).
 * @param {number} pid
 * @param {object} [deps] tests only: {fs, platform}
 * @returns {string|null}
 */
function readStartIdentity(pid, deps) {
  const s = seams(deps);
  if (s.platform !== 'linux' || !Number.isSafeInteger(pid) || pid < 1) { return null; }
  try {
    const stat = s.fs.readFileSync(`/proc/${pid}/stat`, 'utf-8');
    const after = stat.slice(stat.lastIndexOf(')') + 1).trim().split(/\s+/); // fields 3.. (the name may hold spaces)
    const start = after[19]; // field 22
    return /^\d+$/.test(start || '') ? `proc:${start}` : null;
  } catch { return null; }
}

/**
 * This boot's identity where the platform keeps one in a file: Linux /proc/sys/kernel/random/boot_id, a
 * random id the kernel draws at each boot (unchanged by sleep, clock steps or a VM pause). Null elsewhere.
 * @param {object} [deps] tests only: {fs, platform}
 * @returns {string|null}
 */
function readBootId(deps) {
  const s = seams(deps);
  if (s.platform !== 'linux') { return null; }
  try {
    const id = s.fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf-8').trim();
    return /^[0-9a-f-]{32,40}$/i.test(id) ? id : null;
  } catch { return null; }
}

module.exports = { REASONS, judgeFolder, readRecordFile, readStartIdentity, readBootId };
