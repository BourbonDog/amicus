// src/council/coverage-tree.js
'use strict';

/**
 * @module council/coverage-tree
 * #307 step 3a (Task 6): the `tree` member of a coverage record, what a tree run's seats could read.
 * The record itself is built by seat-dir.js :: treeRecord (path-free); this module validates one read
 * back from disk and words it for the coverage line.
 */

const { collapseExcerpt } = require('../utils/text-sanitize');

const SOURCES = ['working-tree', 'ref', 'folder'];
const MAX_REF_CHARS = 200;
const isCount = (n) => Number.isSafeInteger(n) && n >= 0;

/**
 * A clean copy of a coverage record's `tree`, or null when it is not one (the caller drops it and
 * keeps the rest of the record).
 * @param {*} t @returns {?{source: string, ref?: string, commit?: string, files: number, bytes: number, scope?: string, missing?: number, notRegular?: number}}
 */
function sanitizeTree(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) { return null; }
  if (!SOURCES.includes(t.source) || !isCount(t.files) || !isCount(t.bytes)) { return null; }
  const out = { source: t.source };
  if (t.ref !== undefined) {
    if (typeof t.ref !== 'string') { return null; }
    const ref = collapseExcerpt(t.ref, Number.MAX_SAFE_INTEGER);
    if (!ref || ref.length > MAX_REF_CHARS) { return null; }
    out.ref = ref;
  }
  if (t.commit !== undefined) {
    // m4: a SHA-256 repository's commit id is 64 hex (tree-git.js :: resolveRef accepts it). Named mutant SHA1ONLY: drop `([0-9a-f]{24})?`.
    if (typeof t.commit !== 'string' || !/^[0-9a-f]{40}([0-9a-f]{24})?$/i.test(t.commit)) { return null; }
    out.commit = t.commit;
  }
  if (t.missing !== undefined && (!isCount(t.missing) || t.missing === 0)) { return null; }
  if (t.scope !== undefined && !(t.source === 'working-tree' && (t.scope === 'tracked' || t.scope === 'all'))) { return null; }
  // Council round 1 D4 on PR 326: kept on a read-back, like `missing`. Named mutants: NOTREGULARDROPPED (leave it out of the
  // return), NOTREGULARUNCHECKED (delete the next line: a bad count is then kept).
  if (t.notRegular !== undefined && (!isCount(t.notRegular) || t.notRegular === 0)) { return null; }
  return { ...out, files: t.files, bytes: t.bytes, ...(t.scope !== undefined ? { scope: t.scope } : {}), ...(t.missing !== undefined ? { missing: t.missing } : {}),
    ...(t.notRegular !== undefined ? { notRegular: t.notRegular } : {}) };
}

/** `working tree` (with its scope when recorded), `ref <ref>` or `prepared folder`. */
function treeSourceLabel(t) {
  if (t.source === 'ref') { return `ref ${t.ref === undefined ? '' : t.ref}`.trim(); }
  if (t.source === 'folder') { return 'prepared folder'; }
  if (t.scope === 'tracked') { return 'working tree, tracked files only'; }
  return t.scope === 'all' ? 'working tree, untracked files included' : 'working tree';
}

/**
 * The seats clause of the coverage line for a tree record. `tools`: the seats' tools as the record lists them
 * (glob, grep, read plus any remote tool the run opted in), already joined (m8).
 * @param {object} t a sanitized tree @param {(n: number) => string} num @param {string} tools @returns {string}
 */
function treeSeatsClause(t, num, tools) {
  const missing = t.missing ? `, ${num(t.missing)} missing from the clone` : ''; // C2
  return `seats could read a copy of the repository (${treeSourceLabel(t)}, ${num(t.files)} ${t.files === 1 ? 'file' : 'files'}, ${num(t.bytes)} ${t.bytes === 1 ? 'byte' : 'bytes'}${missing}) with ${tools}`;
}

/** The clause when a record says a tree was read but its details did not validate: still a copy, never the live folder. */
const treeUnavailableClause = (tools) => `seats could read a copy of the repository (details unavailable) with ${tools}`;

module.exports = { sanitizeTree, treeSeatsClause, treeUnavailableClause };
