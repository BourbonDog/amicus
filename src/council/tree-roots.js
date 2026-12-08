/**
 * @module council/tree-roots
 * #307 step 3b: the internal `--tree-roots <JSON array of absolute paths>` flag of `council run`. Over MCP an agent
 * picks the project folder, and the repository's top folder can lie above the folders the MCP server may read from;
 * with this flag the copy is made only for a repository whose top folder is at or below one of those folders.
 * A plain CLI run never passes it (no flag = no limit). Folders are compared physically (links resolved).
 * A ref copy reads git objects, which git can be told to read from another folder: with this flag it is made only from
 * an ordinary repository (wave 2, owner ruling "B"; council/tree-plain-repo.js).
 */
'use strict';

const path = require('path');
const { physical } = require('./tree-exclude');
const { typedText } = require('./tree-text');

const BAD = { ok: false, message: '--tree-roots must be a JSON array of absolute folder paths' };

/**
 * @param {unknown} raw the flag as parsed (undefined/null: not given)
 * @returns {{ok: true, roots: string[]|null}|{ok: false, message: string}} `roots: null` means no limit; `[]` allows nothing
 */
function parseTreeRoots(raw) {
  if (raw === undefined || raw === null) { return { ok: true, roots: null }; }
  if (typeof raw !== 'string') { return BAD; }
  let list;
  try { list = JSON.parse(raw); } catch { return BAD; }
  if (!Array.isArray(list) || !list.every((p) => typeof p === 'string' && p !== '' && path.isAbsolute(p))) { return BAD; }
  return { ok: true, roots: list };
}

const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

/**
 * @param {string} top the folder the copy would be made from
 * @param {string[]} roots absolute folders
 * @returns {boolean} true unless the physical `top` equals or lies below the physical form of one root
 */
function outsideRoots(top, roots) {
  const t = fold(physical(top));
  // Named mutant ROOTSFAILOPEN: return false when `roots` is empty (an empty list would then allow every folder).
  // Named mutants: ROOTSEQUALOUT (drop `t === p ||`: the top equal to a root is outside); ROOTSBOUNDARY (use `p` for the
  // separator-bounded prefix, i.e. `t.startsWith(p)`: `a-two` is then inside `a`).
  return !roots.some((r) => {
    const p = fold(physical(r));
    return t === p || t.startsWith(p.endsWith(path.sep) ? p : p + path.sep);
  });
}

/** @param {string} top @returns {string} */
const OUTSIDE_ROOTS_REASON = (top) => `the repository's top folder (${typedText(top)}) is not inside a folder amicus reads over MCP`;
const OUTSIDE_ROOTS_REMEDY = 'open that folder in the MCP client or add it to AMICUS_PROJECT_ROOTS';

/**
 * The check as cli-council-run-tree.js uses it.
 * @param {unknown} raw the `--tree-roots` value @param {string|null} root the folder the copy would be made from
 * @param {{reason: string, message: string}} unknown why the top is unknown, when `root` is null
 * @param {{ref?: boolean, project?: string, deps?: object}} [src] a ref copy (`ref: true`) is also checked to be an ordinary
 *   repository, asked from `root` (never from `project`, which only the named mutant below uses)
 * @returns {null|{bad: string}|{outside: string}|{unknown: object}} null: go on; unknown: roots given but no top (fail closed); bad: the flag is malformed
 *   or a ref copy's repository is not an ordinary one (refuse, this message); outside: the reason `root` is not inside the roots
 */
function rootsVerdict(raw, root, unknown, src = {}) {
  const parsed = parseTreeRoots(raw);
  if (!parsed.ok) { return { bad: parsed.message }; }
  if (!parsed.roots) { return null; }
  // Named mutant ROOTSNULLROOTOPEN: make the next line `if (!root) { return null; }` (a limit with no known top then fails open).
  if (!root) { return { unknown }; }
  if (outsideRoots(root, parsed.roots)) { return { outside: OUTSIDE_ROOTS_REASON(root) }; }
  // A ref is always typed: a repository that is not an ordinary one refuses the run (wave 2). Named mutant ASKFROMPROJECT:
  // pass `src.project || root` instead of `root` (git is then asked from the project, not from the top it reads).
  const why = src.ref ? require('./tree-plain-repo').plainRepoRefusal(root, src.deps) : null;
  if (why) { return { bad: `the copy of the repository was refused: ${why}` }; }
  return null;
}

module.exports = { parseTreeRoots, outsideRoots, rootsVerdict, OUTSIDE_ROOTS_REASON, OUTSIDE_ROOTS_REMEDY };
