/**
 * @module council/tree-source-root
 * #307 step 3a, council round 2 B1: the withheld rules (tree-withheld.js) judge paths relative to the source root, so
 * they never see a protected folder at or above that root. Two pieces close that, judged on the root's PHYSICAL path
 * (fs.realpathSync.native; names compared case-insensitively, like the rules themselves):
 *
 * 1. `protectedRootReason(root)`: a source root that IS, or lies inside, a folder the rules leave out whole is refused:
 *    a `.ssh`, `.gnupg`, `.git` or `.opencode` segment; `.config/gcloud`; `.claude/amicus_sessions`; or a council record
 *    folder (a `council-<8 hex>` folder holding a council writer's file or an amicus record, or a `...-council[-N]`
 *    folder holding a `review-*.md`: the name-shaped record folders of tree-records.js, judged by what they hold).
 *    Other ancestors are not read: a run.json in your home folder does not refuse every copy below it.
 * 2. `rootNameOf(root)`: the lower-case name of the root's physical folder, handed to withheldReason as `rootName`, so
 *    the rules that depend on a parent segment (`.aws/credentials`, `.kube/config`, `.docker/config.json`,
 *    `.claude/settings.local.json`, `.config/gcloud/`, `.claude/amicus_sessions/`) match when that parent is the root
 *    (`--tree-from ~/.aws` still withholds `credentials`).
 * An ordinary folder whose ancestors hold none of these is unaffected.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { RUN_FOLDER } = require('./tree-withheld');

const WHOLE = new Set(['.ssh', '.gnupg', '.git', '.opencode']);

/** The physical path of `root` (its given spelling, resolved, when it cannot be resolved). @returns {string} */
function physicalOf(root) {
  try { return fs.realpathSync.native(root); } catch { return path.resolve(root); }
}

/** The lower-case name of the root's physical folder. @param {string} root @returns {string} */
function rootNameOf(root) { return path.basename(physicalOf(root)).toLowerCase(); }

/**
 * True when the folder `abs` (named like a council record folder) directly holds a record: a council writer's file, a
 * run.json / verdict.json that parses as an amicus record (or cannot be judged: fail closed), or, for a
 * `...-council[-N]` folder, a `review-*.md`.
 */
function holdsRecord(abs, runFolder) {
  const tr = require('./tree-records');
  let names;
  try { names = fs.readdirSync(abs); } catch { return false; }
  const read = tr.diskReader((rel) => path.join(abs, rel));
  return names.some((n) => {
    const lower = n.toLowerCase();
    if (tr.isCandidateName(lower)) { return tr.decideContent(lower, read(n)) !== 'other'; }
    return runFolder ? tr.isWriterFile(lower) : tr.REVIEW_FILE.test(lower);
  });
}

/**
 * Why `root` may not be a tree source, as a plain sentence (no `Error: `), or null.
 * Named mutant ROOTINSIDEPROTECTED: make this return null at once.
 * @param {string} root the source root (a --tree-from folder, or the repository top)
 * @returns {string|null}
 */
function protectedRootReason(root) {
  const phys = physicalOf(root);
  const parts = phys.split(/[\\/]+/);
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i].toLowerCase();
    const prev = i > 0 ? parts[i - 1].toLowerCase() : '';
    let rule = null;
    if (WHOLE.has(seg)) { rule = seg; } else if (prev === '.config' && seg === 'gcloud') { rule = '.config/gcloud'; } else if (prev === '.claude' && seg === 'amicus_sessions') { rule = '.claude/amicus_sessions'; } else {
      const run = RUN_FOLDER.test(seg);
      const manual = require('./tree-records').MANUAL_FOLDER.test(seg);
      if ((run || manual) && holdsRecord(parts.slice(0, i + 1).join(path.sep) || path.sep, run)) { rule = 'a council record folder'; }
    }
    if (rule) {
      const at = parts.slice(0, i + 1).join(path.sep);
      const { typedText } = require('./tree-text');
      return `the source folder ${typedText(phys)} is or lies inside ${typedText(at)} (${rule}), a folder amicus leaves out of every copy, so it will not copy from inside it; choose a source folder outside it`;
    }
  }
  return null;
}

module.exports = { protectedRootReason, rootNameOf };
