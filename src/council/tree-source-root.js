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
 *    Council round 3 A3: a record folder of ANY name counts too: every physical ancestor of the root, up to the
 *    filesystem root, that directly holds a `run.json` / `verdict.json` which tree-records.js judges an amicus record
 *    (or cannot judge: a link, unreadable, too big; fail closed) refuses it (`ancestorRecordReason`). Bounded: two
 *    lstats per ancestor, a read only of a candidate that exists. An ancestor that cannot be checked (an lstat error
 *    other than "absent"; a name-shaped folder that cannot be listed) refuses with a sentence saying exactly that,
 *    never claiming a record. The root's own run.json / verdict.json keep the root rule (tree-records.js, rule 3), and
 *    record folders BELOW the root are the copy rules' business: a project holding its own record folders is unaffected.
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
  try { names = fs.readdirSync(abs); } catch (err) { return { cannot: (err && err.code) || 'error' }; } // round 3 A3: never "no record"
  const read = tr.diskReader((rel) => path.join(abs, rel));
  return names.some((n) => {
    const lower = n.toLowerCase();
    if (tr.isCandidateName(lower)) { return tr.decideContent(lower, read(n)) !== 'other'; }
    return runFolder ? tr.isWriterFile(lower) : tr.REVIEW_FILE.test(lower);
  });
}

/**
 * Council round 3 A3: does the folder `dir` directly hold an amicus run.json / verdict.json (tree-records.js's rule;
 * undecidable counts)? `{name, undecidable}` when it does, `{cannot}` (an error code) when it cannot be checked, null when not.
 * A folder named run.json is no candidate (as in the copy rules).
 * Council round 4 C3, a stated limit: the names are probed exactly as written, with no listing of the ancestor (that
 * would need read permission on every folder above the source and list each one). On a case-insensitive filesystem the
 * probe finds `Run.json` too; on a case-sensitive one a marker spelled in another case above the source is not found.
 */
function recordIn(dir) {
  const tr = require('./tree-records');
  for (const name of ['run.json', 'verdict.json']) {
    const abs = path.join(dir, name);
    let st;
    try { st = fs.lstatSync(abs); } catch (err) {
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) { continue; }
      return { cannot: (err && err.code) || 'error' };
    }
    if (st.isDirectory()) { continue; }
    const d = tr.decideContent(name, tr.diskReader(() => abs)(name));
    if (d !== 'other') { return { name, undecidable: d === 'undecidable' }; }
  }
  return null;
}

/**
 * Council round 3 A3: the refusal for a root below a record folder of any name, or one that cannot be checked; null
 * otherwise. Walks the physical ancestors of `phys` (not `phys` itself) up to the filesystem root.
 * Review Minors 1-2: the record file (its folder and name) leads the sentence, so the skipped notice's 400-character cut
 * never takes it; the remedy fits who chose the source: a typed one may pick another folder, a default (nobody chose
 * it) gets `remedy` for the notice's tail instead (move or delete that file).
 * Named mutant SOURCEINSIDECUSTOMRECORD: make this return null at once.
 * @param {string} phys the root's physical path @param {boolean} defaulted the untyped default copy
 * @returns {{sentence: string, remedy?: string}|null}
 */
function ancestorRecordReason(phys, defaulted) {
  const { typedText } = require('./tree-text');
  for (let dir = path.dirname(phys), prev = phys; dir !== prev; prev = dir, dir = path.dirname(dir)) {
    const found = recordIn(dir);
    if (found && found.cannot) {
      const head = `amicus cannot check whether ${typedText(dir)}, a folder above the source folder ${typedText(phys)}, holds an amicus record (${found.cannot}), so it will not copy from below it`;
      return defaulted ? { sentence: head, remedy: 'make that folder readable' } : { sentence: `${head}; choose a source folder elsewhere` };
    }
    if (found) {
      const what = found.undecidable ? 'cannot be read, which counts as an amicus record' : 'is an amicus record';
      // The name first, then its folder with a cap of its own (typedText's would cut a long one), then the source.
      const folder = require('../utils/text-sanitize').collapseExcerpt(dir, 600);
      const head = `the ${found.name} in ${folder} ${what}, so that folder is an amicus record folder, which amicus leaves out of every copy, and the source folder ${typedText(phys)} lies inside it`;
      return defaulted ? { sentence: head, remedy: `move or delete that ${found.name}` }
        : { sentence: `${head}, so it will not copy from inside it; choose a source folder outside it, or move that file away` };
    }
  }
  return null;
}

/**
 * Why `root` may not be a tree source, as a plain sentence (no `Error: `), or null.
 * Named mutant ROOTINSIDEPROTECTED: make this return null at once.
 * @param {string} root the source root (a --tree-from folder, or the repository top)
 * @param {{defaulted?: boolean}} [o] the untyped default copy (its record-above sentence carries a `remedy` instead)
 * @returns {string|null}
 */
function protectedRootReason(root, o = {}) {
  const r = protectedRootRefusal(root, o);
  return r ? r.sentence : null;
}

/** As protectedRootReason, with the default's `remedy` (for treeDefaultSkipped) when there is one. @returns {{sentence: string, remedy?: string}|null} */
function protectedRootRefusal(root, o = {}) {
  const phys = physicalOf(root);
  const parts = phys.split(/[\\/]+/);
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i].toLowerCase();
    const prev = i > 0 ? parts[i - 1].toLowerCase() : '';
    let rule = null;
    if (WHOLE.has(seg)) { rule = seg; } else if (prev === '.config' && seg === 'gcloud') { rule = '.config/gcloud'; } else if (prev === '.claude' && seg === 'amicus_sessions') { rule = '.claude/amicus_sessions'; } else {
      const run = RUN_FOLDER.test(seg);
      const manual = require('./tree-records').MANUAL_FOLDER.test(seg);
      const held = (run || manual) ? holdsRecord(parts.slice(0, i + 1).join(path.sep) || path.sep, run) : false;
      if (held && held.cannot) {
        const { typedText } = require('./tree-text');
        return { sentence: `amicus cannot check whether ${typedText(parts.slice(0, i + 1).join(path.sep))}, a council-named folder at or above the source folder ${typedText(phys)}, holds a council record (${held.cannot}), so it will not copy from inside it; choose a source folder elsewhere` };
      }
      if (held) { rule = 'a council record folder'; }
    }
    if (rule) {
      const at = parts.slice(0, i + 1).join(path.sep);
      const { typedText } = require('./tree-text');
      return { sentence: `the source folder ${typedText(phys)} is or lies inside ${typedText(at)} (${rule}), a folder amicus leaves out of every copy, so it will not copy from inside it; choose a source folder outside it` };
    }
  }
  return ancestorRecordReason(phys, o.defaulted === true); // council round 3 A3: a record folder of any name above the root
}

module.exports = { protectedRootReason, protectedRootRefusal, rootNameOf };
