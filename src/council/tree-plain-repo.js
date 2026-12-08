/**
 * @module council/tree-plain-repo
 * #307 step 3b, wave 2 (owner ruling "B", 2026-12-08). Over MCP (`--tree-roots` given) a `--tree-ref` copy reads git
 * OBJECTS, and git can be told in many ways to read them from another folder. A list of such redirections to refuse
 * was defeated twice, so this is an allowlist of one shape: an ordinary repository, whose `.git` is a real folder at
 * its top with no shared, redirected or linked git data. Everything is asked from `root`, the top folder the snapshot
 * builder runs git from, never from the project. Any git failure, any answer that cannot be parsed and any filesystem
 * error refuses (fail closed). The default copy and `--tree` read files from disk under the top folder and are not
 * checked here. Known limit: a writer who changes the repository between this check and the copy is not caught.
 *
 * Links were measured on Windows (Node 24, NTFS): a directory junction reports `isSymbolicLink() === true` through
 * both `Dirent` and `lstatSync`, and neither `isDirectory()` nor `isFile()`. A POSIX symlink reports the same.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { physical } = require('./tree-exclude');

/** The reason clause of the one refusal, for every cause: its remedy is true in each case, and it names no path. */
const PLAIN_REPO_REASON = 'over MCP a git ref can be read only from an ordinary repository, one whose .git is a real folder at its top '
  + 'with no shared, redirected or linked git data; give tree: "working" or omit treeRef to review the files on disk, or run the review from the CLI';

const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const same = (a, b) => fold(physical(a)) === fold(physical(b));
const atOrBelow = (p, top) => {
  const a = fold(physical(p)); const t = fold(physical(top));
  return a === t || a.startsWith(t.endsWith(path.sep) ? t : t + path.sep);
};

/** git's one-line answer, run from `root`, or null (a failure, no answer, or more than one line). */
function answer(root, args, deps) {
  const r = require('./tree-git').runGit(root, args, deps);
  if (!r.ok) { return null; }
  const s = r.stdout.toString('utf8').replace(/\r?\n$/, '');
  return s === '' || /[\r\n]/.test(s) ? null : s;
}

/** lstat-is-a-link; `optional`: a missing entry is not a link. Any other error throws (the caller refuses). */
function linkAt(p, optional) {
  try { return fs.lstatSync(p).isSymbolicLink(); } catch (err) {
    if (optional && err && err.code === 'ENOENT') { return false; }
    throw err;
  }
}

/** An entry of `dir` that is a link, or that is neither a plain file nor a folder (lstat decides when a Dirent cannot). */
function linkedEntry(dir, entries) {
  return entries.some((e) => {
    if (e.isSymbolicLink()) { return true; }
    if (e.isFile() || e.isDirectory()) { return false; }
    const st = fs.lstatSync(path.join(dir, e.name));
    return st.isSymbolicLink() || (!st.isFile() && !st.isDirectory());
  });
}

/** Condition 6: no link inside the object store, and the objects folder physically at or below the git folder. */
function linkInStore(gitdir) {
  const objects = path.join(gitdir, 'objects');
  // Wave 3 W5: the reference store is left out of this guard on purpose. A redirected or linked ref store (`.git/reftable`,
  // `refs/heads`, `extensions.refStorage` given as a URI) can only supply commit ids, and an id that is not in this
  // repository's own object store does not resolve (executed by the adversarial review). A link at `refs` or `packed-refs`
  // itself is still refused by the lines below.
  // Named mutant OBJECTSLINKED: make the next line `if (false) {` (a refs folder that is a link to another repository's then copies).
  if (['objects', 'refs', 'HEAD'].some((n) => linkAt(path.join(gitdir, n), false))
    || [path.join('objects', 'pack'), path.join('objects', 'info'), 'config', 'packed-refs'].some((n) => linkAt(path.join(gitdir, n), true))) { return true; }
  const top = fs.readdirSync(objects, { withFileTypes: true });
  // Named mutant OBJECTSENTRYLINKED: delete the next line (a link directly inside objects, `zz` or `ab`, then copies).
  if (linkedEntry(objects, top)) { return true; }
  const pack = path.join(objects, 'pack');
  let packEntries = [];
  try { packEntries = fs.readdirSync(pack, { withFileTypes: true }); } catch (err) { if (!err || err.code !== 'ENOENT') { throw err; } }
  // Named mutant PACKENTRYLINKED: delete the next line (a link directly inside objects/pack then copies).
  if (linkedEntry(pack, packEntries)) { return true; }
  // Named mutant LOOSELINKED: make the next line `const loose = [];` (a link in a loose-object folder then copies).
  const loose = top.filter((e) => e.isDirectory() && /^[0-9a-f]{2}$/i.test(e.name));
  if (loose.some((e) => { const d = path.join(objects, e.name); return linkedEntry(d, fs.readdirSync(d, { withFileTypes: true })); })) { return true; }
  // Not isolated by a test: `.git` is a real folder named by git and `objects` is not a link (both checked above), so
  // `objects` can resolve elsewhere only through a mount (a bind mount, a mounted volume folder), which needs privilege.
  return !atOrBelow(objects, gitdir);
}

/**
 * Is the repository at `root` an ordinary one a ref may be read from over MCP? Condition 1 (`root` inside the roots)
 * is checked by the caller (tree-roots.js). The others, all asked from `root`:
 * 2. `<root>/.git` is a real folder (lstat: not a file, not a link of any kind);
 * 3. `git rev-parse --absolute-git-dir` and `--git-common-dir` (a relative answer resolved against `root`) both name
 *    physically `<root>/.git`, and `--show-toplevel` names physically `root`;
 * 4. the effective `core.worktree` (included config files count) is unset: git exits 1 and prints nothing on stdout;
 * 5. no `<gitdir>/commondir` and no `<gitdir>/objects/info/alternates` (lstat: any entry there refuses);
 * 6. no link inside the object store (linkInStore).
 * Git runs through tree-git.js :: runGit (its stripped environment and its `deps` seam).
 * @param {string} root the repository top the copy is made from @param {object} [deps] as runGit
 * @returns {string|null} PLAIN_REPO_REASON, or null when the repository is plain
 */
function plainRepoRefusal(root, deps = {}) {
  try {
    const gitdir = path.join(root, '.git');
    const st = fs.lstatSync(gitdir);
    // Named mutant GITFOLDERNOTREAL: delete the next line (a .git that is a link to another repository's .git then copies).
    if (st.isSymbolicLink() || !st.isDirectory()) { return PLAIN_REPO_REASON; }
    const dir = answer(root, ['rev-parse', '--absolute-git-dir'], deps);
    // Named mutant GITDIRELSEWHERE: make the next condition `!dir` (a git folder git names elsewhere then copies).
    if (!dir || !same(dir, gitdir)) { return PLAIN_REPO_REASON; }
    const common = answer(root, ['rev-parse', '--git-common-dir'], deps);
    // Named mutant COMMONDIRELSEWHERE: make the next condition `!common` (a common folder git names elsewhere then copies).
    if (!common || !same(path.resolve(root, common), gitdir)) { return PLAIN_REPO_REASON; }
    const top = answer(root, ['rev-parse', '--show-toplevel'], deps);
    // Named mutant TOPLEVELELSEWHERE: make the next condition `!top` (a top git names elsewhere then copies).
    if (!top || !same(top, root)) { return PLAIN_REPO_REASON; }
    const wt = require('./tree-git').runGit(root, ['config', '--get', 'core.worktree'], deps);
    // Named mutant WORKTREESET: make the next condition `!wt.ok && (...)` around the last three tests (a core.worktree set
    // in the config then copies). Wave 3 W4: "unset" is an exit 1 with nothing on stdout, whatever stderr holds; any other
    // status, a spawn failure or a timeout (no status) refuses.
    if (wt.ok || wt.kind !== 'failed' || wt.status !== 1 || !wt.noStdout) { return PLAIN_REPO_REASON; }
    // Named mutant COMMONDIRFILE: make the next line `if (false) {` (a .git folder holding a commondir file then copies).
    if (exists(path.join(gitdir, 'commondir'))) { return PLAIN_REPO_REASON; }
    // Named mutant ALTERNATESPRESENT: make the next line `if (false) {` (an objects/info/alternates file then copies).
    if (exists(path.join(gitdir, 'objects', 'info', 'alternates'))) { return PLAIN_REPO_REASON; }
    return linkInStore(gitdir) ? PLAIN_REPO_REASON : null;
  } catch { return PLAIN_REPO_REASON; }
}

/** lstat existence: true for any entry (a file, a folder, a link, even a broken one); ENOENT is false; any other error throws. */
function exists(p) {
  try { fs.lstatSync(p); return true; } catch (err) {
    if (err && err.code === 'ENOENT') { return false; }
    throw err;
  }
}

module.exports = { plainRepoRefusal, PLAIN_REPO_REASON };
