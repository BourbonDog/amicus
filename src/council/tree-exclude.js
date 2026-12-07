/**
 * @module council/tree-exclude
 * #307 step 3a, fix round 1 (C1): the paths of THIS run's own records (`--claude-review` file, `--out-dir`
 * folder, `--coverage` file) that a tree snapshot leaves out wherever they lie in the source (the briefing
 * file is not one: cli-council-run-tree.js :: ownRecordPaths). Compared as physical paths (links resolved on the deepest folder that exists), case-insensitive on
 * Windows, with a separator boundary: `/a/run` covers `/a/run` and `/a/run/x`, never `/a/run-two`.
 */
'use strict';

const fs = require('fs');
const path = require('path');

/** @returns {string} the physical spelling of `p` (a missing tail is kept as typed under its deepest existing folder) */
function physical(p) {
  let head = path.resolve(p);
  const tail = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(head), ...tail.reverse()); } catch {
      const up = path.dirname(head);
      if (up === head) { return path.resolve(p); }
      tail.push(path.basename(head));
      head = up;
    }
  }
}

const fold = (p, platform) => (platform === 'win32' ? p.toLowerCase() : p);

/**
 * @param {Array<string|undefined|null|false>} paths absolute paths (anything else is skipped)
 * @param {{platform?: string}} [deps] tests only
 * @returns {function(string): boolean} true for a physical path at or under one of `paths`
 */
function makeExcluder(paths, deps = {}) {
  const platform = deps.platform || process.platform;
  const roots = (paths || []).filter((p) => typeof p === 'string' && p !== '' && path.isAbsolute(p)).map((p) => fold(physical(p), platform));
  return (abs) => {
    const a = fold(path.resolve(abs), platform);
    return roots.some((r) => a === r || a.startsWith(r.endsWith(path.sep) ? r : r + path.sep));
  };
}

module.exports = { makeExcluder, physical };
