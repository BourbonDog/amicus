/**
 * @module council/tree-git-version
 * #307 step 3a: the lazy-fetch guard. GIT_NO_LAZY_FETCH (tree-git.js :: gitEnv) is honoured only from
 * git 2.45; on an older git a partial clone can still fetch a missing object on demand, which runs the
 * repository's own core.sshCommand, remote.<name>.uploadpack or credential.helper. So on a git older than
 * 2.45 a repository whose effective configuration declares a promisor remote (hasPromisor) is refused as a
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

/** The first git version with `git config --show-scope`. */
const SCOPE_MAJOR = 2;
const SCOPE_MINOR = 26;
/** Config scopes that do not belong to this repository: a marker there is not its partial clone. */
const OTHER_SCOPES = new Set(['global', 'system']);
const PROMISOR_KEYS = '^(extensions\\.partialclone|remote\\..*\\.promisor)$';

/** Does this git have `git config --show-scope` (2.26 or later)? An unknown version does not. */
function knowsScope(version) {
  return Boolean(version) && (version.major > SCOPE_MAJOR || (version.major === SCOPE_MAJOR && version.minor >= SCOPE_MINOR));
}

/**
 * Does the configuration git will use for this repository declare a promisor remote (`extensions.partialClone` set to a
 * non-empty value that is not a false word, or a `remote.<name>.promisor` that is true)? Council round 3 A1: the
 * EFFECTIVE value is read (no `--local`, which does not follow `include.path` / `includeIf`), and only what applies to
 * this repository counts: with `--show-scope` (git 2.26 or later) a marker whose scope is `global` or `system` is not
 * counted; every other scope is (`local`, `worktree`, `command`, and a file included from the local config, which git
 * reports with the scope of the file that includes it). On a git with no `--show-scope` every effective marker counts
 * (fail closed: a global marker then refuses, and the refusal names --tree-from). A config read that fails for a reason
 * other than "nothing matched" (exit 1) counts as a marker: fail closed.
 * Named mutants: PROMISORVALUEBLIND (make `set` below return true for any value), INCLUDEDPROMISORMISSED (put `--local`
 * back into the read below: a marker in an included file is then missed).
 * @param {string} root @param {object} deps @param {{major: number, minor: number}|null} version
 * @returns {boolean}
 */
function hasPromisor(root, deps, version) {
  const set = (value) => !/^(false|no|off|0)?$/i.test(String(value).trim()); // git's false spellings, and an empty value
  const scoped = knowsScope(version);
  const r = runGit(root, ['config', '-z', ...(scoped ? ['--show-scope'] : []), '--get-regexp', PROMISOR_KEYS], deps);
  if (!r.ok) { return r.status !== 1; }
  const tokens = r.stdout.toString('utf8').split('\0');
  if (tokens[tokens.length - 1] === '') { tokens.pop(); }
  const step = scoped ? 2 : 1;
  if (tokens.length % step !== 0) { return true; } // output of an unexpected shape: fail closed
  for (let i = 0; i < tokens.length; i += step) {
    if (scoped && OTHER_SCOPES.has(tokens[i].trim().toLowerCase())) { continue; }
    const entry = tokens[i + step - 1];
    const nl = entry.indexOf('\n');
    if (nl < 0 || set(entry.slice(nl + 1))) { return true; } // a bare key (no value) means true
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
  return hasPromisor(root, deps, version) ? `Error: ${treeOldGitPartialClone()}` : null;
}

module.exports = { oldGitPartialCloneRefusal, parseGitVersion };
