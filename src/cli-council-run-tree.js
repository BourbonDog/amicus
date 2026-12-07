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
const text = require('./council/tree-text');

const refuse = (message, hint) => ({ error: { code: ERROR_CODES.BAD_ARGS, message: `Error: ${message}`, ...(hint ? { hint } : {}) } });

/**
 * A `--tree-ref` / `--tree-from` value as parseArgs may have coerced it: a number is its text again;
 * a bare flag (`true`), an empty string or a repeated flag (array) is a refusal.
 * @returns {string|null}
 */
function valueOf(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) { return String(raw); }
  return typeof raw === 'string' && raw !== '' ? raw : null;
}

/**
 * @param {{args: object, project: string, intent?: string, toolIds?: string[], agentOverride?: string, runId: string}} ctx
 * @param {object} [deps] tests only, passed to buildTreeSnapshot
 * @returns {Promise<{error: {code: string, message: string, hint?: string}}
 *   | {error: null, tree: null, around: function}
 *   | {error: null, tree: object, notices: string[], around: function}>}
 *   `around(fn)` runs the run and releases the snapshot on every exit path.
 */
async function checkCouncilRunTree({ args, project, intent, toolIds, agentOverride, runId }, deps = {}) {
  const around = async (fn) => fn();
  const has = (k) => args[k] !== undefined && args[k] !== null && args[k] !== false;
  const named = ['tree', 'tree-ref', 'tree-from'].filter(has);
  if (!named.length) { return { error: null, tree: null, around }; }
  if (named.length > 1) { return refuse(text.TREE_ONE_SOURCE, `you gave ${named.map((k) => `--${k}`).join(' and ')}`); }
  const flag = `--${named[0]}`;
  let value = null;
  if (named[0] !== 'tree') {
    value = valueOf(args[named[0]]);
    if (value === null) { return refuse(`${flag} requires a value`); }
    if (value.startsWith('-')) { return refuse(`${flag} cannot start with '-': got '${text.typedText(value)}'`); }
  } else if (args.tree !== true) {
    return refuse('--tree takes no value; use --tree-ref <ref> or --tree-from <dir>');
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
  const built = await require('./council/tree-snapshot').buildTreeSnapshot(opts, deps);
  if (!built.ok) { return { error: { code: built.code, message: built.message.includes(flag) ? built.message : `${built.message} (from ${flag})` } }; }
  const { tree } = built;
  return {
    error: null,
    tree,
    notices: [text.treeNotice(tree, value)],
    // The release is the snapshot's whole lifetime: a throw from the run must not leave the copy behind.
    around: async (fn) => { try { return await fn(); } finally { tree.release(); } },
  };
}

module.exports = { checkCouncilRunTree };
