/**
 * @module cli-council-run-tree
 * `--tree`, `--tree-ref <ref>` and `--tree-from <dir>` for `council run` (#307, step 3a): refuse bad
 * combinations before anything is written, build the snapshot the seats read, name it in one notice, and
 * hand `runCouncil` the result as the option `tree` (the engine ignores it until its own door lands).
 * The sentences live in `council/tree-text.js`, shared with the engine door.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { ERROR_CODES } = require('./utils/error-doc');
const { isLocal } = require('./council/seat-tools');
const { collapseExcerpt } = require('./utils/text-sanitize');
const text = require('./council/tree-text');
const dflt = require('./council/tree-default-text');
const { skipRecord, errorTypeAndCode } = require('./council/tree-outcome');
const { negatedFlag, TRUE_WORD, FALSE_WORD } = require('./cli-negated-flag');

const refuse = (message, hint) => ({ error: { code: ERROR_CODES.BAD_ARGS, message: `Error: ${message}`, ...(hint ? { hint } : {}) } });

/**
 * A `--tree-ref` / `--tree-from` value: a bare flag (`true`), an empty string, a repeated flag (array)
 * or anything that is not text is a refusal (parseArgs hands values over as strings; a number is never expected).
 * @returns {string|null}
 */
function valueOf(raw) {
  return typeof raw === 'string' && raw !== '' ? raw : null;
}

/**
 * What the `--tree` flag asks. parseArgs keeps an inline `--tree=<v>` verbatim and every repeat in an array
 * (`tree` is in INLINE_VALUE_BOOLEANS), and records a bare flag followed by a boolean-looking word in
 * `__spacedValues`. Bare or a true word is the working tree; a false word is no tree; anything else is refused.
 * @param {object} args
 * @returns {{on: boolean, refusal?: string}}
 */
function treeFlag(args) {
  if (args.tree === undefined || args.tree === null) { return { on: false }; }
  const s = args.__spacedValues;
  if (s && typeof s.has === 'function' && s.has('tree')) { return { on: false, refusal: text.TREE_SPACED_VALUE }; }
  const kinds = [].concat(args.tree).map((v) => {
    if (v === true || (typeof v === 'string' && TRUE_WORD.test(v))) { return 'on'; }
    if (v === false || (typeof v === 'string' && FALSE_WORD.test(v))) { return 'off'; }
    return 'bad';
  });
  if (kinds.includes('bad')) { return { on: false, refusal: text.TREE_BAD_VALUE }; }
  if (kinds.includes('on') && kinds.includes('off')) { return { on: false, refusal: text.TREE_CONFLICT }; }
  return { on: kinds[0] === 'on', off: kinds[0] === 'off' };
}

/**
 * The typed seats that match TOOL_SEAT_CAUTION, as typed: the alias itself or the model id it resolves to.
 * @param {Array<string|undefined|null>} seats bench and critic
 * @returns {string[]}
 */
function cautionedSeats(seats) {
  const config = require('./utils/config');
  return [...new Set(seats.filter((s) => typeof s === 'string' && s !== ''))].filter((s) => {
    const ids = [s];
    const r = config.tryResolveModel(s);
    if (typeof r.model === 'string') { ids.push(r.model); }
    return ids.some((id) => text.TOOL_SEAT_CAUTION.some((re) => re.test(id)));
  });
}

/**
 * The result of a run that gets no snapshot: `around` prints the notices (stderr) and runs `fn`. `skipped` is the
 * recorded reason of a default copy that was skipped (tree-outcome.js), null for a run that never asked for one.
 * @param {string[]} notices
 * @param {{reason: string}|null} [skipped]
 */
function noTreeResult(notices, skipped = null) {
  return {
    error: null, tree: null, skipped,
    around: async (fn) => { for (const n of notices) { process.stderr.write(`${n}\n`); } return fn(); },
  };
}

/**
 * The paths of this run's own records, which no tree snapshot may hold (council/tree-exclude.js): the
 * --claude-review file, the run folder (--out-dir, else council-<runId>) and the --coverage file. The briefing
 * file is NOT one: its text is in every seat's prompt, and it may be the very material under review.
 * @returns {Array<{flag: string, path: string}>}
 */
function ownRecordPaths(args, project, runId) {
  const str = (v) => (typeof v === 'string' && v !== '' ? v : null);
  const runDir = str(args['out-dir']) ? path.resolve(project, args['out-dir']) : path.resolve(project, `council-${runId}`);
  const own = [['--claude-review', str(args['claude-review'])], ['--coverage', str(args.coverage)]].filter(([, v]) => v).map(([flag, v]) => ({ flag, path: path.resolve(v) }));
  return [...own, { flag: str(args['out-dir']) ? '--out-dir' : 'the run folder', path: runDir }];
}

/** The flag of an own-record path that equals or contains the source root (the copy would be empty), or null. */
function collidingFlag(own, root, deps) {
  if (!root) { return null; }
  const { makeExcluder, physical } = require('./council/tree-exclude');
  const rootPhys = physical(root);
  const hit = own.find((o) => makeExcluder([o.path], deps)(rootPhys));
  return hit ? hit.flag : null;
}

/**
 * The home folder, or null when none is known: os.homedir() throws in a container with no HOME and no passwd
 * entry, and an empty answer names no folder. Never a crash; council round 4 A4: unknown skips the DEFAULT copy
 * (it cannot be ruled out that the repository holds the home folder), a typed tree flag is unaffected.
 * @param {{homedir?: function}} deps @returns {string|null}
 */
function knownHome(deps) {
  try { const h = (deps.homedir || require('os').homedir)(); return typeof h === 'string' && h !== '' ? h : null; } catch { return null; }
}

/** True when `top` is `home` or a folder above it (physical paths; case-insensitive on Windows); false for no home. */
function coversHome(top, home) {
  if (!home) { return false; }
  const { physical } = require('./council/tree-exclude');
  const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const t = fold(physical(top)); const h = fold(physical(home));
  return h === t || h.startsWith(t.endsWith(path.sep) ? t : t + path.sep);
}

/**
 * The temp root the copy would be made in (tree-snapshot.js :: createSnapshotDir), checked for a `.git` at or above it.
 * @param {{tmpRoot?: string}} deps @returns {{reason: string, hint: string}|null}
 */
function gitAboveTempRoot(deps) {
  const ga = require('./council/tree-git-above');
  const above = ga.gitAncestorCheck(deps.tmpRoot || require('os').tmpdir());
  return above ? { reason: ga.gitAboveReason(above.dir, above.unsure), hint: ga.GIT_ABOVE_HINT } : null;
}

/**
 * @param {{args: object, project: string, intent?: string, toolIds?: string[], agentOverride?: string, runId: string}} ctx
 * @param {object} [deps] tests only, passed to buildTreeSnapshot
 * @returns {Promise<{error: {code: string, message: string, hint?: string}}
 *   | {error: null, tree: null, around: function}
 *   | {error: null, tree: object, around: function}>}
 *   `around(fn)` runs `fn` and releases the snapshot on every exit path; with no snapshot it prints its notices (stderr)
 *   first, with one it sets `tree.announce`, which the engine door calls once it accepts the copy (council round 2 A2/C3).
 */
async function decideTree({ args, project, intent, toolIds, agentOverride, runId, bench, critic }, deps = {}) {
  const asked = treeFlag(args);
  if (asked.refusal) { return refuse(asked.refusal); }
  const has = (k) => args[k] !== undefined && args[k] !== null && args[k] !== false;
  const named = [...(asked.on ? ['tree'] : []), ...['tree-ref', 'tree-from'].filter(has)];
  const noTreeFlag = negatedFlag(args, 'no-tree', text.NO_TREE_SENTENCES);
  // Named mutant "NOTREEUNPARSED": delete the next line; reddens tests/cli-council-run-judges.test.js "--no-tree=false: BAD_ARGS, exact sentence, runCouncil never called" and "a false word on a negated flag is refused and runCouncil never runs".
  if (noTreeFlag.refusal) { return refuse(noTreeFlag.refusal); }
  const noTree = noTreeFlag.on || asked.off;
  if (noTree && named.length) { return refuse(text.TREE_NO_TREE_CONTRADICTS(named.map((k) => `--${k}`).join(', '))); }
  if (asked.on && Array.isArray(args._) && args._.length > 2) { return refuse(text.TREE_STRAY_WORD(args._[2])); }
  const local = (toolIds || []).filter((id) => isLocal([id]));
  let defaulted = false;
  let defaultTop = '';
  if (!named.length) {
    // No tree flag: the default is the working tree for a review run in a git repository (#307 owner ruling).
    if (noTree || intent === 'task') { return noTreeResult([]); }
    // Council round 4 D4: seats with local tools on the live project get no copy, as before; inside a git repository that
    // is said once. (A review run with --agent is refused before this; a task run returned above.)
    // Named mutant LOCALTOOLSSILENT: return noTreeResult([]) here with no notice.
    if (local.length) {
      const what = `--tools ${local.join(',')}`;
      const inRepo = require('./council/tree-git').gitTopLevel(project, deps).ok;
      // Named mutant LOCALSKIPOUTSIDEREPO: pass skipRecord(...) whatever inRepo says (a skip nobody was told of is recorded).
      return noTreeResult(inRepo ? [dflt.localToolsSkipped(what)] : [], inRepo ? skipRecord(dflt.localToolsReason(what)) : null);
    }
    const top = require('./council/tree-git').gitTopLevel(project, deps);
    // I2: "not a git repository" only when git said so; no git, a shim, dubious ownership or a timeout is named.
    if (!top.ok) { return noTreeResult([top.notRepo ? text.TREE_NOT_A_REPO : dflt.treeDefaultSkipped(top.reason)], skipRecord(top.notRepo ? text.NOT_A_REPO_REASON : top.reason)); }
    // A repository that holds the home folder (a dotfiles repository) would send personal files to every provider.
    // Named mutants: HOMEREPODEFAULT (replace the coversHome condition with `false`); UNKNOWNHOMECOPIES (delete the
    // unknown-home line, so an unknown home is "not the home folder" again, failing open).
    const home = knownHome(deps);
    if (!home) { return noTreeResult([dflt.treeDefaultSkipped(dflt.UNKNOWN_HOME_REASON)], skipRecord(dflt.UNKNOWN_HOME_REASON)); }
    if (coversHome(top.root, home)) { return noTreeResult([dflt.treeDefaultSkipped(dflt.HOME_REASON)], skipRecord(dflt.HOME_REASON)); }
    defaultTop = top.root;
    named.push('tree');
    defaulted = true;
  }
  if (named.length > 1) { return refuse(text.TREE_ONE_SOURCE, `you gave ${named.map((k) => `--${k}`).join(' and ')}`); }
  const flag = `--${named[0]}`;
  let value = null;
  if (named[0] !== 'tree') {
    value = valueOf(args[named[0]]);
    if (value === null) { return refuse(`${flag} requires a value`); }
    if (value.startsWith('-')) { return refuse(`${flag} cannot start with '-': got '${text.typedText(value)}'`); }
  }
  if (agentOverride) { return refuse(text.TREE_WITH_AGENT); }
  if (local.length) { return refuse(text.TREE_WITH_LOCAL_TOOL(local)); }
  if (intent === 'task') { return refuse(text.TREE_NEEDS_REVIEW); }

  const own = ownRecordPaths(args, project, runId);
  const opts = { runId, project, exclude: own.map((o) => o.path), ...(defaulted ? { defaulted: true } : {}) }; // review Minor 1: the record-above remedy
  if (args['tree-roots'] !== undefined && args['tree-roots'] !== null) { opts.noHardLinks = true; } // wave 3 W1: an MCP-started run
  // Owner ruling 2026-12-07: the untyped default copies tracked files only; a typed --tree adds the untracked ones git does not ignore.
  if (named[0] === 'tree') { Object.assign(opts, { source: 'working-tree', scope: defaulted ? 'tracked' : 'all' }); }
  if (named[0] === 'tree-ref') { Object.assign(opts, { source: 'ref', ref: value }); }
  if (named[0] === 'tree-from') {
    const dir = path.resolve(project, value);
    let isDir = false;
    try { isDir = fs.statSync(dir).isDirectory(); } catch { isDir = false; }
    if (!isDir) { return refuse(`--tree-from '${text.typedText(value)}' is not a folder that can be read`); }
    Object.assign(opts, { source: 'folder', fromDir: dir });
  }
  let root = opts.fromDir || null;
  let topFailure = null;
  if (!root) { // council round 4 B2/D7: the default's top is reused, and the builder is handed it (one rev-parse, not three)
    const top = defaultTop ? { ok: true, root: defaultTop } : require('./council/tree-git').gitTopLevel(project, deps);
    root = top.ok ? top.root : null;
    topFailure = top.ok ? null : top;
    if (root) { opts.top = root; }
  }
  // The internal --tree-roots (MCP child): a copy only from inside the folders the caller reads. Named mutant
  // ROOTSNOTCHECKED: skip this call (tests/cli-council-run-tree-default.test.js reddens).
  const roots = require('./council/tree-roots');
  const verdict = roots.rootsVerdict(args['tree-roots'], root, topFailure, { ref: named[0] === 'tree-ref', project, deps });
  if (verdict && verdict.bad) { return refuse(verdict.bad); }
  if (verdict && verdict.unknown) { // roots given, no known top: nothing is built (fail closed)
    const why = verdict.unknown.reason;
    return defaulted ? noTreeResult([dflt.treeDefaultSkipped(why)], skipRecord(why)) : refuse(verdict.unknown.message.replace(/^Error: /, ''));
  }
  // The recorded reason carries the remedy (final wave F6: an MCP caller reads run.json, never this notice). Named mutant
  // REMEDYUNRECORDED: record skipRecord(verdict.outside) alone.
  if (verdict && defaulted) { return noTreeResult([dflt.treeDefaultSkipped(verdict.outside, roots.OUTSIDE_ROOTS_REMEDY)], skipRecord(`${verdict.outside}; ${roots.OUTSIDE_ROOTS_REMEDY}`)); }
  if (verdict) { return refuse(`the copy of the repository was refused: ${verdict.outside}; ${roots.OUTSIDE_ROOTS_REMEDY}`); }
  const clash = collidingFlag(own, root, deps);
  if (clash) {
    if (defaulted) { return noTreeResult([dflt.treeDefaultSkipped(dflt.collision(clash))], skipRecord(dflt.collision(clash))); }
    return refuse(dflt.collisionRefusal(clash, flag));
  }
  // C1 (measured): a copy under a `.git` would not confine the seats; checked on the temp root BEFORE any copy is made.
  const gitAbove = gitAboveTempRoot(deps);
  if (gitAbove) {
    if (defaulted) { return noTreeResult([dflt.treeDefaultSkipped(gitAbove.reason, gitAbove.hint)], skipRecord(gitAbove.reason)); }
    return refuse(gitAbove.reason, gitAbove.hint);
  }
  const cautioned = cautionedSeats([...(bench || []), critic]);
  let built;
  try { built = await (deps.buildTreeSnapshot || require('./council/tree-snapshot').buildTreeSnapshot)(opts, deps); } catch (err) {
    built = { ok: false, code: ERROR_CODES.BAD_ARGS, message: `Error: the copy failed (${errorTypeAndCode(err)})` };
  }
  if (!built.ok) {
    // A default nobody typed never refuses a run that worked before: it goes ahead without a tree and says so.
    // Named mutant DEFAULTFAILREFUSES: replace the next line's condition with `false` and keep the refusal below.
    if (defaulted) { return noTreeResult([dflt.treeDefaultSkipped(built.message, built.remedy)], skipRecord(built.message)); }
    // The message embeds the typed ref, git's own text or the folder path: one line, no escape sequences. The flag is
    // matched whole (`--tree` is not in `--tree-from`). Named mutant "FLAGINSIDEWORD": test `msg.includes(flag)` instead; reddens tests/cli-council-run-tree-records.test.js "a typed --tree refused for old git names --tree, though its advice says --tree-from".
    const msg = collapseExcerpt(built.message, 600);
    return { error: { code: built.code, message: new RegExp(`${flag}(?![-A-Za-z])`).test(msg) ? msg : `${msg} (from ${flag})` } };
  }
  const { tree } = built;
  // C4: the engine door must know a default from a typed tree (a default it refuses falls back). Not in run.json.
  if (defaulted) { tree.defaulted = true; }
  if (tree.files === 0) { // never announce an empty copy as readable
    tree.release();
    // Named mutant EMPTYCOPYSILENT: delete the two lines below (an empty copy is then announced).
    if (defaulted) { return noTreeResult([dflt.treeDefaultSkipped(dflt.EMPTY_REASON)], skipRecord(dflt.EMPTY_REASON)); }
    return refuse(dflt.emptyRefusal(flag));
  }
  return {
    error: null,
    tree,
    skipped: null,
    // The release is the snapshot's whole lifetime: nothing may sit between the build and this try (a throw from
    // stderr or from the run must not leave the copy behind). Council round 2 A2/C3: the copy's notices are printed by
    // the engine door (tree-fallback.js) once it has ACCEPTED the tree, never before: a default it drops prints only
    // the skipped notice, a typed tree it refuses only the refusal. Named mutant ANNOUNCEBEFOREDOOR: call
    // `tree.announce()` right after it is set below.
    around: async (fn) => {
      try {
        let said = false;
        tree.announce = () => {
          if (said) { return; }
          said = true;
          const notices = [...(defaulted ? [dflt.treeDefaultOn(defaultTop, tree.files)] : []), text.treeNotice(tree, value), ...(cautioned.length ? [text.toolSeatCaution(cautioned)] : [])];
          for (const n of notices) { process.stderr.write(`${n}\n`); }
        };
        return await fn();
      } finally { tree.release(); }
    },
  };
}

/**
 * decideTree, which never throws (council round 1 D1 on PR 326): an unexpected filesystem or git error in the tree step
 * skips an untyped default and refuses a typed tree, both with a recorded reason. Named mutant TREESTEPTHROWS: return
 * `decideTree(ctx, deps)` alone (the error then leaves the CLI with no record).
 */
async function checkCouncilRunTree(ctx, deps = {}) {
  try { return await decideTree(ctx, deps); } catch (err) {
    const why = require('./council/tree-outcome').checkFailedReason(err);
    const args = (ctx && ctx.args) || {};
    const typed = treeFlag(args).on || ['tree-ref', 'tree-from'].some((k) => args[k] !== undefined && args[k] !== null && args[k] !== false);
    return typed ? refuse(`the copy of the repository was refused: ${why}`) : noTreeResult([dflt.treeDefaultSkipped(why)], skipRecord(why));
  }
}

module.exports = { checkCouncilRunTree, treeFlag };
