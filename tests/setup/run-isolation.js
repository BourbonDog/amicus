'use strict';
/**
 * What a whole jest run needs to be isolated from its surroundings, used by tests/setup/global-setup.js,
 * tests/setup/global-teardown.js and tests/setup/hermetic-config-dir.js. Guarded by
 * tests/test-run-isolation.test.js.
 *
 * - git's own variables. A pre-push hook in a linked worktree runs `npm test` with an absolute GIT_DIR
 *   (and GIT_CONFIG_PARAMETERS when the push used `git -c`). Any suite that runs git with the default
 *   environment then acts on THAT repository: on 2026-12-11 the suites set core.bare = true in the real
 *   repository, added an include.path to a temp file and created a tag 1234. The global setup removes every
 *   GIT_ variable from the parent jest process before a worker starts, so no worker, test file or child
 *   process inherits one. CI runners have none of them, so this also makes local runs match CI.
 * - The hermetic config folder. Each run gets its own folder under os.tmpdir() (one w<N> per worker inside
 *   it), so full suites in two checkouts at once no longer empty each other's folders (BACKLOG B-CI-19).
 *   The teardown removes it; a run that was killed leaves it behind, and a later run's setup prunes such
 *   folders after a day.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const RUN_DIR_ENV = 'AMICUS_HERMETIC_RUN_DIR';
const RUN_PREFIX = 'amicus-hermetic-run-';
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

/** Delete every GIT_ variable (any case) from env, in place; returns the names removed. */
function scrubGitEnv(env) {
  const removed = Object.keys(env).filter((k) => k.toUpperCase().startsWith('GIT_'));
  for (const k of removed) { delete env[k]; }
  return removed;
}

/** A new, empty folder for one run's hermetic config folders. */
function createRunScratch({ root = os.tmpdir() } = {}) {
  return fs.mkdtempSync(path.join(root, RUN_PREFIX));
}

/** Remove run folders not touched for a day (runs that were killed before their teardown). */
function pruneStaleRunScratch({ root = os.tmpdir(), now = Date.now(), staleAfterMs = STALE_AFTER_MS } = {}) {
  let names;
  try { names = fs.readdirSync(root); } catch { return; }
  for (const name of names) {
    if (!name.startsWith(RUN_PREFIX)) { continue; }
    const dir = path.join(root, name);
    try {
      if (now - fs.statSync(dir).mtimeMs > staleAfterMs) { fs.rmSync(dir, { recursive: true, force: true }); }
    } catch { /* gone already, or still locked: a later run tries again */ }
  }
}

/**
 * Remove one run's folder; a missing or unset one is fine. Returns null, or the error's code when the folder
 * could not be removed (a file a child still holds open on Windows): the teardown reports it instead of failing
 * a run whose tests all passed, and a later run's setup prunes the folder after a day.
 */
function removeRunScratch(dir, { fs: fsImpl = fs } = {}) {
  if (!dir) { return null; }
  try {
    fsImpl.rmSync(dir, { recursive: true, force: true });
    return null;
  } catch (err) {
    return (err && err.code) || 'ERROR';
  }
}

module.exports = { RUN_DIR_ENV, RUN_PREFIX, scrubGitEnv, createRunScratch, pruneStaleRunScratch, removeRunScratch };
