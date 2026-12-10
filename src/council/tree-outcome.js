/**
 * @module council/tree-outcome
 * #307 step 3b: what the CLI child records in run.json about the repository copy a review run did not get (a skipped
 * default copy, a refused typed one), and how a reader names a run's copy from that record. The MCP server starts the
 * CLI with stdout discarded and stderr in a log, so run.json is the one place an MCP caller can learn either fact.
 * The copy's own path is never recorded.
 */
'use strict';

const { collapseExcerpt } = require('../utils/text-sanitize');

/**
 * Replace every mention of the copy's own folder (`<temp root>/amicus-tree-<id>/...`; the name is tree-snapshot.js ::
 * PREFIX) with words. The rule (council round 1 A4 on PR 326):
 * 1. A path: the folder name right after a `/` or `\`. Replaced from the start of the run before the name that holds no
 *    whitespace, quote, parenthesis, bracket or angle bracket, through the end of the path. The path ends before a quote,
 *    a closing parenthesis, bracket or angle bracket, a comma or semicolon followed by a space or the end, a line break,
 *    or the end of the string. A space does not end it, so a file name holding a space goes whole. A space BEFORE the
 *    name does end the part before it: the start of the temp root may stay, and it is not the copy.
 * 2. Any other word holding the name (prose, no separator before it): that word alone, up to whitespace, a quote, a
 *    backtick, a parenthesis, a bracket or an angle bracket (so `[name]` keeps both brackets; 4.19.0 release round 2 B1).
 * The temp root and a repository folder alone may be named. Named mutants: COPYPATHRECORDED (return `s` unchanged);
 * PATHENDSATSPACE (end rule 1's path at whitespace, as before this rule: a file name fragment then survives);
 * TAILEATSBRACKET (drop the backtick and the brackets from rule 2's tail class: a closing one is eaten).
 * @param {string} s @returns {string}
 */
function withoutCopyFolder(s) {
  const name = require('./tree-snapshot').PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lead = '[^\\s"\'`()<>\\[\\]]*';
  const pathEnd = '[^\\r\\n]*?(?=["\'`)\\]>]|[,;](?:\\s|$)|[\\r\\n]|$)';
  return s.replace(new RegExp(`${lead}[\\\\/]${name}${pathEnd}`, 'g'), "the copy's folder")
    .replace(new RegExp(`${lead}${name}[^\\s"'\`()<>\\[\\]]*`, 'g'), "the copy's folder");
}

/**
 * An unexpected error named by its type and code (`Error, code EACCES`, `TypeError`), never its message: a message can
 * hold a path in the repository, and the reason it goes into reaches run.json and the MCP status (#307 follow-ups).
 * A name or code that does not look like one is not said; a primitive is named by its type. Never throws: it runs inside
 * catches that must not (a throwing `name` or `code` getter, or a revoked Proxy, gives `unknown error`).
 * @param {unknown} err @returns {string}
 */
function errorTypeAndCode(err) {
  if (err === null || err === undefined) { return 'unknown error'; }
  if (typeof err !== 'object' && typeof err !== 'function') { return `a thrown ${typeof err}`; }
  let name; let code;
  // Named mutant "NAMERTHROWS": drop this try (read err.name and err.code bare); reddens tests/council/tree-outcome.test.js "errorTypeAndCode never throws: a throwing getter or a revoked Proxy is an unknown error".
  try { name = err.name; code = err.code; } catch { return 'unknown error'; }
  // Named mutant "MESSAGESAID": `const type = String(err.message)`; reddens tests/council/tree-outcome.test.js "checkFailedReason names the error's type and code, never its message".
  const type = typeof name === 'string' && /^[A-Z][A-Za-z0-9]{0,39}$/.test(name) ? name : 'unnamed error';
  // Named mutant "ANYCODE": drop the pattern test (any `code` text is then said); reddens tests/council/tree-outcome.test.js "checkFailedReason names the error's type and code, never its message".
  const said = typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,39}$/.test(code) ? code : null;
  return said ? `${type}, code ${said}` : type;
}

/**
 * Why the tree step stopped on an unexpected throw (council round 1 D1 on PR 326): the error's type and code, never
 * its message (a message can hold a path in the repository, which would reach run.json and the MCP status). The
 * callers record it through skipRecord or recordTreeRefusal, which drop the copy's folder.
 * @param {unknown} err @returns {string}
 */
function checkFailedReason(err) {
  return `the check before the copy failed (${errorTypeAndCode(err)})`;
}

/** @param {string} reason a skip reason, as the notice names it @returns {{reason: string}} one line, <= 400 characters, no `Error: ` lead, no copy folder */
function skipRecord(reason) {
  return { reason: collapseExcerpt(withoutCopyFolder(String(reason).replace(/^Error:\s*/, '')), 400) };
}

/**
 * Write a refused tree into the MCP handler's live pre-seed (same runId, status running, no pid), so `run.json` ends
 * as an error run instead of staying `running` for a child that has exited. Any other record is left alone.
 * Named mutants: REFUSALANYRUN (drop the runId comparison), REFUSALOVERLIVE (drop the pid condition).
 * @param {string} runDir @param {string} runId @param {{code: string, message: string}} error
 * @returns {boolean} whether it wrote; never throws
 */
function recordTreeRefusal(runDir, runId, error) {
  try {
    const rs = require('./run-state');
    const rec = rs.readRun(runDir);
    if (!rec || rec.runId !== runId || rec.status !== 'running' || rec.pid) { return false; }
    // `tree: true` marks the error as the tree step's, the one kind the MCP status rewords (council round 1 D3 on PR 326).
    // Named mutant TREEERRORUNMARKED: drop `tree: true`.
    rs.checkpoint(runDir, { status: 'error', exitCode: 1, error: { code: error.code, message: collapseExcerpt(withoutCopyFolder(String(error.message)), 600), tree: true }, completedAt: new Date().toISOString() });
    return true;
  } catch { return false; }
}

/**
 * What run.json says about the run's repository copy. Order: a recorded skip, a recorded copy, a run whose seats are
 * decided (or that is no longer running) and has neither (none), else not yet decided (pending).
 * @param {object} run @returns {{state: string}}
 */
function treeStatusOf(run) {
  const r = run || {};
  if (r.treeSkipped && typeof r.treeSkipped.reason === 'string') { return { state: 'skipped', reason: r.treeSkipped.reason }; }
  const t = r.tree;
  // A recorded copy always names its source (seat-dir.js :: treeRecord). Named mutant COPIEDWITHOUTSOURCE: drop the
  // `typeof t.source` test (any object at `tree` then reads as copied, with no counts).
  if (t && typeof t === 'object' && typeof t.source === 'string') {
    const skip = r.treeJudgesSkipped && typeof r.treeJudgesSkipped.reason === 'string' ? r.treeJudgesSkipped.reason : null;
    return { state: 'copied', source: t.source, files: t.files, bytes: t.bytes, ...(t.scope ? { scope: t.scope } : {}), ...(t.ref ? { ref: t.ref } : {}),
      ...(Number.isSafeInteger(t.notRegular) && t.notRegular > 0 ? { notRegular: t.notRegular } : {}), // D4; named mutant NOTREGULARUNSAID: drop this line
      // #307 step 4: each key reports its own fact. Both are recorded when a judge wave read the copy and the copy was
      // lost later (judge-tree.js :: judgesReadNow), and then both are true. Named mutant "SKIPHIDESJUDGES": the skip
      // hides `judges` (`...(skip !== null ? { judgesSkipped: skip } : r.treeJudges === true ? { judges: true } : {})`); reddens tests/mcp-council-judges.test.js "both recorded: judges: true and judgesSkipped, both reported".
      ...(r.treeJudges === true ? { judges: true } : {}), ...(skip !== null ? { judgesSkipped: skip } : {}) };
  }
  if (Array.isArray(r.seats) || r.status !== 'running') { return { state: 'none' }; }
  return { state: 'pending' };
}

module.exports = { skipRecord, recordTreeRefusal, treeStatusOf, checkFailedReason, errorTypeAndCode };
