/**
 * @module council/tree-git-version
 * #307 step 3a: the lazy-fetch guard. GIT_NO_LAZY_FETCH (tree-git.js :: gitEnv) is honoured only from
 * git 2.45; on an older git a partial clone can still fetch a missing object on demand, which runs the
 * repository's own core.sshCommand, remote.<name>.uploadpack or credential.helper. So on a git older than
 * 2.45 a repository that declares a promisor remote is refused as a tree source (both git sources);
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

/**
 * Does the repository's own config declare a promisor remote (`extensions.partialClone` set to a non-empty value that
 * is not a false word, or a `remote.<name>.promisor` that is true)? Only the repository's config is read (`--local`,
 * council round 2 C4): a marker in the global or system config is not this repository's partial clone. A config read
 * that fails for a reason other than "not set" (exit 1) counts as a marker: fail closed.
 * Named mutant PROMISORVALUEBLIND: make `set` below return true for any value.
 */
function hasPromisor(root, deps) {
  const set = (value) => !/^(false|no|off|0)?$/i.test(String(value).trim()); // git's false spellings, and an empty value
  const ext = runGit(root, ['config', '--local', '--get', 'extensions.partialClone'], deps);
  if (!ext.ok && ext.status !== 1) { return true; }
  if (ext.ok && set(ext.stdout.toString('utf8'))) { return true; }
  const rem = runGit(root, ['config', '--local', '--get-regexp', '^remote\\..*\\.promisor$'], deps);
  if (!rem.ok) { return rem.status !== 1; }
  return rem.stdout.toString('utf8').split(/\r?\n/).filter(Boolean).some((line) => {
    const space = line.search(/\s/);
    if (space < 0) { return true; } // a bare key (no value) means true
    return set(line.slice(space));
  });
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
  return hasPromisor(root, deps) ? `Error: ${treeOldGitPartialClone()}` : null;
}

module.exports = { oldGitPartialCloneRefusal, parseGitVersion };
