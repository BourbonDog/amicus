// src/council/outside-run-hint.js
'use strict';

/**
 * @module council/outside-run-hint
 * #281: the ONE home of the sentence that says where a council run can be addressed when its run
 * directory is OUTSIDE the project it was launched from. That is the placement a run whose seats
 * carry a local tool must use (run-seat-tools.js :: preflightSeatTools). Every reader of the launch
 * directory's pointer refuses such a run on purpose (mcp-council-awareness.js :: readFencedPointer,
 * cli-handlers-watch.js :: resolveWatchTarget, and the Workspace's run-scan and run-detail), so the
 * run also keeps a pointer in its own directory (run-state.js :: initCouncilRun) and
 * `--cwd <runDir>` reaches it through the same fence. The CLI start Notice and every "not found"
 * that meets a fenced-out pointer use the sentence below; none of them words it by hand.
 *
 * The directory is a string out of a pointer file that anyone who can write the project tree can
 * plant, so it is (a) never stat'ed, read or written here (the out-dir need not even exist), and
 * (b) quoted only through the house sanitizer (utils/text-sanitize.js :: collapseExcerpt): ANSI and
 * bidi controls dropped, other control bytes collapsed to spaces, one line, capped. Markdown and
 * quotes are NOT stripped: the CLI prints to a terminal and the Workspace sets textContent, where
 * both are inert.
 *
 * outsideRunHint, outsideRunHintField and outsideRunNotice touch no file: isPathInside is lexical
 * (on darwin it stats the PROJECT to learn whether its volume folds case, never the run dir).
 * outsideRunHintForId also reads the launch project's own pointer file, and nothing else.
 */

const { isPathInside } = require('../project-root-allowlist');
const { collapseExcerpt, safeFragment } = require('../utils/text-sanitize');

/** The quoted directory's cap: room for a long Windows path, not for a payload. */
const MAX_DIR_CHARS = 400;

/** `amicus status <id> --cwd "<dir>" (…)`: the address, both values sanitized. */
function addressClause(runId, runDir) {
  const id = safeFragment(String(runId).replace(/^council-/, ''));
  const dir = collapseExcerpt(runDir, MAX_DIR_CHARS);
  return `amicus status ${id} --cwd "${dir}" (the same --cwd works for abort, list and watch; over MCP pass it as "project")`;
}

/**
 * The CLI's start Notice for a run whose directory is outside the project
 * (cli-council-run-tools.js :: checkCouncilRunTools prints it before the run starts).
 * @param {string} runId
 * @param {string} runDir
 * @returns {string}
 */
function outsideRunNotice(runId, runDir) {
  return `Notice: this run's directory is outside the project, so the launch directory cannot find it; address it from there: ${addressClause(runId, runDir)}`;
}

/**
 * The hint a reader adds to its "not found" when the launch directory's pointer names a run
 * directory outside the project. Null when there is no pointer, its runDir is not a non-empty
 * string, or the runDir is lexically inside the project (an unreadable in-tree dir is a different
 * problem, and this sentence would be false for it).
 * @param {string} project the directory the caller asked from
 * @param {string} runId the id the caller asked for (with or without `council-`)
 * @param {{runDir?: unknown}|null} ptr the pointer the caller already read
 * @returns {string|null}
 */
function outsideRunHint(project, runId, ptr) {
  if (!ptr || typeof ptr.runDir !== 'string' || !ptr.runDir) { return null; }
  if (typeof project !== 'string' || !project || isPathInside(ptr.runDir, project)) { return null; }
  const id = safeFragment(String(runId).replace(/^council-/, ''));
  return `council run ${id} was launched here, but its directory is outside this project; address it from there: ${addressClause(runId, ptr.runDir)}`;
}

/**
 * outsideRunHint as a spread for a row object: `{hint}` for an outside run, `{}` otherwise, so a
 * row that has no hint keeps exactly the keys it had.
 * @param {string} project
 * @param {string} runId
 * @param {{runDir?: unknown}|null} ptr
 * @returns {{hint: string}|{}}
 */
function outsideRunHintField(project, runId, ptr) {
  const hint = outsideRunHint(project, runId, ptr);
  return hint ? { hint } : {};
}

/**
 * outsideRunHint for a caller that has only the id: reads
 * `<project>/.claude/amicus_sessions/council-<id>.json` (run-state.js :: readPointer) and nothing
 * else. Null on any failure.
 * @param {string} project
 * @param {string} runId
 * @returns {string|null}
 */
function outsideRunHintForId(project, runId) {
  let ptr = null;
  try { ptr = require('./run-state').readPointer(project, runId); } catch { return null; }
  return outsideRunHint(project, runId, ptr);
}

module.exports = { outsideRunNotice, outsideRunHint, outsideRunHintField, outsideRunHintForId, MAX_DIR_CHARS };
