/**
 * @module council/tree-roots
 * #307 step 3b: the internal `--tree-roots <JSON array of absolute paths>` flag of `council run`. Over MCP an agent
 * picks the project folder, and the repository's top folder can lie above the folders the MCP server may read from;
 * with this flag the copy is made only for a repository whose top folder is at or below one of those folders.
 * A plain CLI run never passes it (no flag = no limit). Folders are compared physically (links resolved).
 * For a ref copy the git data counts too (final wave F1): a ref is read from the folder git keeps its objects in, which a
 * `.git` pointer file, a linked worktree or an alternates file can place outside the roots while the top folder is inside.
 */
'use strict';

const fs = require('fs');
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
/** The refusal (no `Error: ` lead) for a ref copy whose git data is not inside the roots. It names no path of that data. */
const GIT_DATA_OUTSIDE = "the copy of the repository was refused: this folder's git data is not inside a folder amicus reads over MCP "
  + "(a linked worktree, a .git pointer file or a shared object store); use the working tree, or open the main repository's folder "
  + 'in the MCP client or add it to AMICUS_PROJECT_ROOTS';

/**
 * Is the git data a ref copy of `project` would read from outside `roots`? It is inside only when the git folder
 * (`--absolute-git-dir`) and the common folder (`--git-common-dir`, a relative answer resolved against `project`) both lie
 * at or below a root and the common folder holds no `objects/info/alternates` file (objects read from another store; the
 * file is never parsed). Any git failure, an answer that is not two lines, or an unreadable alternates path is outside
 * (fail closed). Git runs through tree-git.js :: runGit (its stripped environment and its `deps` seam).
 * @param {string} project @param {string[]} roots @param {object} [deps] as runGit @returns {boolean}
 */
function gitDataOutside(project, roots, deps = {}) {
  const r = require('./tree-git').runGit(project, ['rev-parse', '--absolute-git-dir', '--git-common-dir'], deps);
  const lines = r.ok ? r.stdout.toString('utf8').replace(/\r?\n$/, '').split(/\r?\n/) : [];
  if (lines.length !== 2 || lines.some((l) => l === '')) { return true; }
  const common = path.resolve(project, lines[1]);
  // Named mutant GITDIROUTSIDE: delete the next line (a .git pointer to a git folder outside the roots then copies).
  if (outsideRoots(lines[0], roots)) { return true; }
  // Named mutant COMMONDIROUTSIDE: delete the next line (a worktree whose common folder is outside the roots then copies).
  if (outsideRoots(common, roots)) { return true; }
  // Named mutant ALTERNATESALLOWED: make the next line `return false;` (an alternates file then copies).
  try { fs.lstatSync(path.join(common, 'objects', 'info', 'alternates')); return true; } catch (err) { return !(err && err.code === 'ENOENT'); }
}

/**
 * The check as cli-council-run-tree.js uses it.
 * @param {unknown} raw the `--tree-roots` value @param {string|null} root the folder the copy would be made from
 * @param {{reason: string, message: string}} unknown why the top is unknown, when `root` is null
 * @param {{ref?: boolean, project?: string, deps?: object}} [src] a ref copy (`ref: true`) also has its git data checked, from `project`
 * @returns {null|{bad: string}|{outside: string}|{unknown: object}} null: go on; unknown: roots given but no top (fail closed); bad: the flag is malformed
 *   or the git data of a ref copy is outside the roots (refuse, this message); outside: the reason `root` is not inside the roots
 */
function rootsVerdict(raw, root, unknown, src = {}) {
  const parsed = parseTreeRoots(raw);
  if (!parsed.ok) { return { bad: parsed.message }; }
  if (!parsed.roots) { return null; }
  // Named mutant ROOTSNULLROOTOPEN: make the next line `if (!root) { return null; }` (a limit with no known top then fails open).
  if (!root) { return { unknown }; }
  if (outsideRoots(root, parsed.roots)) { return { outside: OUTSIDE_ROOTS_REASON(root) }; }
  // A ref is always typed: its git data outside the roots refuses the run (final wave F1). Named mutant GITDATAUNCHECKED: drop this line.
  if (src.ref && gitDataOutside(src.project || root, parsed.roots, src.deps)) { return { bad: GIT_DATA_OUTSIDE }; }
  return null;
}

module.exports = { parseTreeRoots, outsideRoots, rootsVerdict, gitDataOutside, OUTSIDE_ROOTS_REASON, OUTSIDE_ROOTS_REMEDY, GIT_DATA_OUTSIDE };
