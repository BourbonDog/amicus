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

const refuse = (message, hint) => ({ error: { code: ERROR_CODES.BAD_ARGS, message: `Error: ${message}`, ...(hint ? { hint } : {}) } });

/**
 * A `--tree-ref` / `--tree-from` value: a bare flag (`true`), an empty string, a repeated flag (array)
 * or anything that is not text is a refusal (parseArgs hands values over as strings; a number is never expected).
 * @returns {string|null}
 */
function valueOf(raw) {
  return typeof raw === 'string' && raw !== '' ? raw : null;
}

const TRUE_WORD = /^(true|1|yes|on|y)$/i;
const FALSE_WORD = /^(false|0|no|off|n)$/i;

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
  return { on: kinds[0] === 'on' };
}

/**
 * @param {{args: object, project: string, intent?: string, toolIds?: string[], agentOverride?: string, runId: string}} ctx
 * @param {object} [deps] tests only, passed to buildTreeSnapshot
 * @returns {Promise<{error: {code: string, message: string, hint?: string}}
 *   | {error: null, tree: null, around: function}
 *   | {error: null, tree: object, around: function}>}
 *   `around(fn)` prints the notice (stderr), runs `fn` and releases the snapshot on every exit path.
 */
async function checkCouncilRunTree({ args, project, intent, toolIds, agentOverride, runId }, deps = {}) {
  const around = async (fn) => fn();
  const asked = treeFlag(args);
  if (asked.refusal) { return refuse(asked.refusal); }
  const has = (k) => args[k] !== undefined && args[k] !== null && args[k] !== false;
  const named = [...(asked.on ? ['tree'] : []), ...['tree-ref', 'tree-from'].filter(has)];
  if (!named.length) { return { error: null, tree: null, around }; }
  if (named.length > 1) { return refuse(text.TREE_ONE_SOURCE, `you gave ${named.map((k) => `--${k}`).join(' and ')}`); }
  const flag = `--${named[0]}`;
  let value = null;
  if (named[0] !== 'tree') {
    value = valueOf(args[named[0]]);
    if (value === null) { return refuse(`${flag} requires a value`); }
    if (value.startsWith('-')) { return refuse(`${flag} cannot start with '-': got '${text.typedText(value)}'`); }
  }
  if (agentOverride) { return refuse(text.TREE_WITH_AGENT); }
  const local = (toolIds || []).filter((id) => isLocal([id]));
  if (local.length) { return refuse(text.TREE_WITH_LOCAL_TOOL(local)); }
  if (intent === 'task') { return refuse(text.TREE_NEEDS_REVIEW); }

  const opts = { runId, project };
  if (named[0] === 'tree') { opts.source = 'working-tree'; }
  if (named[0] === 'tree-ref') { Object.assign(opts, { source: 'ref', ref: value }); }
  if (named[0] === 'tree-from') {
    const dir = path.resolve(project, value);
    let isDir = false;
    try { isDir = fs.statSync(dir).isDirectory(); } catch { isDir = false; }
    if (!isDir) { return refuse(`--tree-from '${text.typedText(value)}' is not a folder that can be read`); }
    Object.assign(opts, { source: 'folder', fromDir: dir });
  }
  const built = await (deps.buildTreeSnapshot || require('./council/tree-snapshot').buildTreeSnapshot)(opts, deps);
  if (!built.ok) {
    // The message embeds the typed ref, git's own text or the folder path: one line, no escape sequences.
    const msg = collapseExcerpt(built.message, 600);
    return { error: { code: built.code, message: msg.includes(flag) ? msg : `${msg} (from ${flag})` } };
  }
  const { tree } = built;
  return {
    error: null,
    tree,
    // The release is the snapshot's whole lifetime: nothing may sit between the build and this try, so the
    // notice is written inside it (a throw from stderr or from the run must not leave the copy behind).
    around: async (fn) => {
      try {
        for (const n of [text.treeNotice(tree, value)]) { process.stderr.write(`${n}
`); }
        return await fn();
      } finally { tree.release(); }
    },
  };
}

module.exports = { checkCouncilRunTree };
