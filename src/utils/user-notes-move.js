'use strict';

/**
 * @module utils/user-notes-move
 * The installed MODEL-NOTES.md used to hold shipped notes and the user's own in one file (issue 380). Before an
 * install replaces it, a file amicus did not ship is copied to the config folder, so nothing the user wrote is lost.
 * Runs inside npm's postinstall: repo files and Node built-ins only.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { userNotesPath } = require('./user-notes-path');
const { writeFileAtomic } = require('./atomic-write');

/** First line of a shipped page: the marker and the SHA-256 of the whole page (LF endings, those 64 digits left out). */
const MARKER = /^<!-- amicus-shipped-notes sha256=([0-9a-f]{64}):/;

/** SHA-256 (LF line endings) of every MODEL-NOTES.md released without the marker, by first tag. Frozen. */
const RELEASED = new Set([
  '26e6301507457e570905ed4edb991ea8433bab720e5e0c01c3c135bc4a8bd0e3', // v1.0.0
  'c843c5243a7613daeb572e1b01b12a7721dc44835a737960aefb2365609ed4d7', // v1.2.0
  '3d51119b8047ce3ca641a70b503a05e5c0426b2486d15216cd1685977f34d84a', // v1.4.0
  'e72fe37de690f61d1bc10a54f9a022ec2b2aab749a1980e1f10fbd46bf065c0e', // v1.8.1
  '278418a01a00a3f832334a00b1db5c6805de8c0111c3761f290dd87f82fe5c57', // v2.0.0
  '5f530d07c1baa373e04957f98d91b9d888faa1c77724925ac9c455079edf6293', // v2.2.0
  '36fad9a3b2e24c39df018b25a741919a2c2bc0ffd89fe7a1431592d8682cd5a3', // v4.1.0
  '25cffc8978ae76831d6ae0671d7b0e9d821ffdfa0a7250531587b82ee8f2d952', // v4.4.0
  '025c027960ec94e3b46d760d4a1b4b4c77b0f56b5c31a44613819734e138b904', // v4.6.1
  'd24136001d81fc0e976e99391704b52f02fedb8a70f925e4202fa7017f4ccf7c', // v4.7.0
  '9210a755e5175e41160b600c547e54133db9bf1e2f05bcf22b5907e75d1cd5c5', // v4.9.0
  '3e0df2b97ddeb4445def82a04db9ef32f64b5bf4452d3edc0e4b9a98900293cc', // v4.12.0
  '001727dde83df8b694d24042f922ad920236ffbac666c01858d0f16c22533308', // v4.13.0
  '4012c6f2f2fad1c9da9a8dbb3b4ae3100101afc0708b9b96faec9003e4e6e0e6', // v4.14.1
  '7dea8c5741ac837495d4c5c425eb961abc983086535bf3d851b04f0087d074ab', // v4.14.2
  '4c152338f10c09161f9d96b3ead436d0df4226f6ffbcc920db03f108ff3f5674', // v4.16.1
  'babfc968e65bb88f2cc97f4e45e5e61f353cfe067483deaa9b23a7f857cfd28c', // v4.17.0
  '48847631723d55aeae11e13ecca661ddb4f5479375fa28acda65402ae4dc1573', // v4.18.0
  'fbcdd73fb44531c6cfb400def28f156f761d6d5dddf45610d5d058e8eb029b82', // v4.19.0
  'db5595d7e3b418a3f77271e5e5959e81ef32396bf3d84522f429b10beb63063a', // v4.22.0
]);

const sha256 = (latin1) => crypto.createHash('sha256').update(latin1, 'latin1').digest('hex');

function isShipped(bytes) {
  // latin1 maps every byte to one character, so removing \r changes nothing else.
  // Named mutant "NOTESCRLF": drop the replace; reddens "a released file with Windows line endings is shipped".
  const lf = bytes.toString('latin1').replace(/\r/g, '');
  // Named mutant "NOTESBOM": drop this replace; reddens tests/user-notes-move.test.js "a marked page (with a byte-order mark) is shipped".
  // Named mutant "NOTESBOMRELEASED": hash `lf` in the last line; reddens the same file's "a released file with a byte-order mark is shipped".
  const text = lf.replace(/^\xEF\xBB\xBF/, '');
  const marked = MARKER.exec(text);
  // A marker whose fingerprint does not match is a page someone edited.
  // Named mutant "NOTESHASH": return true for any marker; reddens "a lesson added to the installed page is in the config folder after the next install".
  // Named mutant "NOTESLINE1": fingerprint only what follows line 1, here and in the test's MARKED; reddens "a marked page with a note at the end of line 1 is the user's".
  if (marked) { return sha256(text.replace(marked[1], '')) === marked[1]; }
  return RELEASED.has(sha256(text));
}

/** True when `candidate` is the file at `installedPath` under another name (never true for a link pointing at it). */
function isSameFile(candidate, installedPath) {
  const a = fs.statSync(candidate, { bigint: true });
  const b = fs.lstatSync(installedPath, { bigint: true });
  return a.ino === b.ino && a.dev === b.dev;
}

/** Create `file` with these bytes, never over an existing one; a write that fails leaves nothing behind. */
function createFile(file, bytes) {
  // Named mutant "NOTESCLOBBER": open with 'w'; reddens "both files survive when the user file already exists and differs".
  // Named mutant "NOTESREADABLE": drop the mode; reddens "the copy is readable by the user only".
  const fd = fs.openSync(file, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd); // the old file is replaced next: the copy must be on disk first
    fs.closeSync(fd);
  } catch (err) {
    // Named mutant "NOTESMASK": no try around the unlink; reddens "a cleanup that fails does not hide the real error".
    try { fs.closeSync(fd); } catch { /* already closed */ }
    // Named mutant "NOTESPARTIAL": drop the unlink; reddens "a write that fails part way leaves nothing behind".
    try { fs.unlinkSync(file); } catch { /* the first error is the one to report */ }
    throw err;
  }
}

/** @returns {string} the file in the config folder that now holds exactly these bytes */
function saveCopy(bytes, installedPath) {
  // npm runs postinstall inside the package folder, which the next upgrade deletes: a relative folder would go there.
  const first = userNotesPath();
  // getConfigDir() resolves a relative AMICUS_CONFIG_DIR, so the variable is checked too.
  // Named mutant "NOTESRELATIVE": drop the variable half; reddens "a config folder given as a relative path gives failed and writes nothing".
  // Named mutant "NOTESRELHOME": drop the path half; reddens "a relative home folder gives failed and writes nothing".
  const override = process.env.AMICUS_CONFIG_DIR;
  if ((override && !path.isAbsolute(override)) || !path.isAbsolute(first)) {
    throw new Error('the config folder for your notes must be an absolute path: check AMICUS_CONFIG_DIR, or HOME (USERPROFILE on Windows)');
  }
  // Named mutant "NOTESMODE": drop the mode; reddens "the config folder is made private to the user".
  fs.mkdirSync(path.dirname(first), { recursive: true, mode: 0o700 });
  for (let n = 1; ; n++) {
    const to = n === 1 ? first : path.join(path.dirname(first), `model-notes-${n}.md`);
    try {
      createFile(to, bytes);
      return to;
    } catch (err) {
      if (err.code !== 'EEXIST') { throw err; }
    }
    // Named mutant "NOTESDUPE": never return here; reddens "the same old file seen twice does not make a second copy".
    // Named mutant "NOTESSAMEFILE": drop isSameFile; reddens "a user file that is the old file itself is not counted as a copy".
    if (fs.readFileSync(to).equals(bytes) && !isSameFile(to, installedPath)) { return to; }
  }
}

/**
 * Make sure what is at `installedPath` may be replaced.
 * @param {string} installedPath
 * @returns {{status: 'none'|'shipped'|'moved'|'failed', to?: string, error?: Error}}
 */
function keepUserNotes(installedPath) {
  let bytes;
  try {
    bytes = fs.readFileSync(installedPath);
  } catch (error) {
    // Only a missing file may read as 'none'. Named mutant "NOTESREADERR": always 'none'; reddens "an old file that cannot be read gives failed".
    return error.code === 'ENOENT' ? { status: 'none' } : { status: 'failed', error };
  }
  // Named mutant "NOTESEMPTY": drop this line; reddens "an old file that is only whitespace has nothing to keep".
  if (!bytes.toString('utf8').trim()) { return { status: 'none' }; }
  if (isShipped(bytes)) { return { status: 'shipped' }; }
  try {
    return { status: 'moved', to: saveCopy(bytes, installedPath) };
  } catch (error) {
    // Named mutant "NOTESLOST": return 'shipped'; reddens "a config "folder" that is a regular file gives failed and leaves the old file alone".
    return { status: 'failed', error };
  }
}

/**
 * Install the shipped notes page, keeping the user's notes first.
 * @param {string} source
 * @param {string} installedPath
 * @throws {Error} when the old file could not be kept (it is left untouched) or the copy failed
 */
function installNotesPage(source, installedPath) {
  const page = fs.readFileSync(source); // read first: with no new page, nothing is touched
  const kept = keepUserNotes(installedPath);
  // Named mutant "NOTESFAILCOPY": drop the throw; reddens "on failed the old file stays, the warning names it and the file counts as failed".
  if (kept.status === 'failed') { throw new Error(`${installedPath} was left as it was: ${kept.error.message}`); }
  if (kept.status === 'moved') { console.log(`[amicus] Your model notes are now in ${kept.to}. Upgrades never change that file.`); }
  // Atomic: a failed write leaves the old page, and the rename replaces a link instead of writing through it.
  // Named mutant "NOTESTHROUGH": use fs.writeFileSync; reddens "a second name for the same file (hard link) is not written through".
  writeFileAtomic(installedPath, page);
}

module.exports = { keepUserNotes, installNotesPage };
