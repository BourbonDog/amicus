/**
 * @module council/tree-git-version
 * #307 step 3a: the lazy-fetch guard. GIT_NO_LAZY_FETCH (tree-git.js :: gitEnv) is honoured only from
 * git 2.45; on an older git a partial clone can still fetch a missing object on demand, which runs the
 * repository's own core.sshCommand, remote.<name>.uploadpack or credential.helper. So on a git older than
 * 2.45 a repository whose effective configuration (any scope) declares a promisor remote (hasPromisor) is refused as a
 * tree source (both git sources);
 * on 2.45 or later nothing extra is read.
 */
'use strict';

const { runGit } = require('./tree-git');
const { treeOldGitPartialClone } = require('./tree-text');

/** The first git version that honours GIT_NO_LAZY_FETCH. */
const MIN_MAJOR = 2;
const MIN_MINOR = 45;

let cachedVersion = null; // the real `git --version`, read once per process (never cached when a test seam is in use)

/**
 * `git version 2.44.0.windows.1` and `git version 2.39.5 (Apple Git-154)` both give `{major, minor}`.
 * @param {string} text
 * @returns {{major: number, minor: number}|null} null when the text has no `git version X.Y`
 */
function parseGitVersion(text) {
  const m = /^git version (\d+)\.(\d+)/.exec(String(text || '').trim());
  return m ? { major: Number(m[1]), minor: Number(m[2]) } : null;
}

/** Is the version older than 2.45? An unparseable one counts as old. */
function isOld(version) {
  if (!version) { return true; }
  return version.major < MIN_MAJOR || (version.major === MIN_MAJOR && version.minor < MIN_MINOR);
}

/**
 * Read `git --version` once per process. Tests inject `deps.gitVersion` (the text) or a `spawnSync` /
 * `commandFor` seam; either one bypasses the cache.
 * @returns {{major: number, minor: number}|null}
 */
function readVersion(root, deps) {
  if (typeof deps.gitVersion === 'string') { return parseGitVersion(deps.gitVersion); }
  const seam = Boolean(deps.spawnSync || deps.commandFor);
  if (!seam && cachedVersion) { return cachedVersion.value; }
  const r = runGit(root, ['--version'], deps);
  const value = r.ok ? parseGitVersion(r.stdout.toString('utf8')) : null;
  if (!seam) { cachedVersion = { value }; }
  return value;
}

const PROMISOR_KEYS = '^(extensions\\.partialclone|remote\\..*\\.promisor)$';

/**
 * Does the configuration git will use for this repository declare a promisor remote (`extensions.partialClone` set to a
 * non-empty value, a remote's name, so `false` counts too (4.19.0 release round 1 C1), or a `remote.<name>.promisor`
 * that is true)? Council round 3 A1: the
 * EFFECTIVE value is read (no `--local`, which does not follow `include.path` / `includeIf`). Council round 4 C1/D3
 * (ruling, reverses round 3's scope filter): a marker in ANY scope counts (local, worktree, global, system, command, an
 * included file), because git can use a globally configured promisor remote for this repository; fail closed (the
 * refusal names --tree-from). A config read that fails for a reason other than "nothing matched" (exit 1) counts as a
 * marker: fail closed.
 * Named mutants: PROMISORVALUEBLIND (make `set` below return true for any value), INCLUDEDPROMISORMISSED (put `--local`
 * back into the read below: a marker in an included file is then missed), GLOBALPROMISORSKIPPED (read with
 * `--show-scope` on git 2.26 or later and skip the entries whose scope is `global` or `system`, as round 3 did),
 * PARTIALCLONEFALSEWORD (read extensions.partialClone through `set` again: a remote named `false` then passes),
 * PARTIALCLONETRIMMED (trim that value before the empty test: a quoted blank name then passes).
 * @param {string} root @param {object} deps
 * @returns {boolean}
 */
function hasPromisor(root, deps) {
  const set = (value) => !/^(false|no|off|0)?$/i.test(String(value).trim()); // git's false spellings, and an empty value
  const r = runGit(root, ['config', '-z', '--get-regexp', PROMISOR_KEYS], deps);
  if (!r.ok) { return r.status !== 1; }
  const tokens = r.stdout.toString('utf8').split('\0');
  if (tokens[tokens.length - 1] === '') { tokens.pop(); }
  for (const entry of tokens) {
    const nl = entry.indexOf('\n');
    if (nl < 0) { return true; } // a bare key (no value) means true
    const value = entry.slice(nl + 1);
    // 4.19.0 release round 1 C1: extensions.partialClone names a remote (git lower-cases the key it prints), so any
    // non-empty name counts, `false` included; only remote.<name>.promisor is a yes/no value. The value is not trimmed
    // (fix round B1): git has already trimmed an unquoted value, and a quoted blank (" ") is a name git would fetch from.
    const partialClone = entry.slice(0, nl).toLowerCase() === 'extensions.partialclone';
    if (partialClone ? value !== '' : set(value)) { return true; }
  }
  return false;
}

/**
 * The refusal sentence (with `Error: `) when this git is older than 2.45 and the repository is a
 * partial clone; null otherwise. Nothing after the version read happens on git 2.45 or later.
 * @param {string} root the repository top
 * @param {object} [deps] as runGit, plus `gitVersion` (tests: the `git --version` text)
 * @returns {string|null}
 */
function oldGitPartialCloneRefusal(root, deps = {}) {
  const version = readVersion(root, deps);
  if (!isOld(version)) { return null; }
  return hasPromisor(root, deps) ?`Error: ${treeOldGitPartialClone()}` : null;
}

module.exports = { oldGitPartialCloneRefusal, parseGitVersion };
