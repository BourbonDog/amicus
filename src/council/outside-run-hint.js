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
 * that meets a fenced-out pointer use the sentences below; none of them words it by hand.
 *
 * TRUST (review C1). A pointer file is attacker-writable: anyone who can write the project tree
 * can plant one, and a freshly cloned hostile repo is enough. The hint is a COMMAND the user (or an
 * agent reading `--json` error.hint) may run, and sanitizing terminal escapes does not make a path
 * safe inside a shell command (`"`, `$( )`, backticks, `;` survive). So:
 * - the run id is never taken from a pointer's contents: callers pass the id the user typed, or a
 *   pointer's FILENAME id, and it is used only if it matches the task-id grammar
 *   (utils/validators.js :: validateTaskId);
 * - the directory is printed, and the command form offered, only when isSafeDisplayDir accepts
 *   it. Otherwise the fallback sentence names no directory and no id it cannot vouch for, and
 *   echoes no byte of the pointer, sanitized or not.
 *
 * The directory is never stat'ed, read or written here (the out-dir need not even exist):
 * isSafeDisplayDir is pure string work and isPathInside is lexical (on darwin it stats the PROJECT
 * to learn whether its volume folds case, never the run dir). outsideRunHintForId also reads the
 * launch project's own pointer file, and nothing else.
 *
 * The start Notice (outsideRunNotice) prints the run folder's PHYSICAL path, which a link in the
 * project can make any text, so it follows the same rule: the command is printed only when
 * isSafeDisplayDir accepts the folder and the id matches the task-id grammar; otherwise the Notice
 * prints no command at all. workspaceWatchCommand does the same with a placeholder.
 */

const { isPathInside } = require('../project-root-allowlist');
const { safeFragment } = require('../utils/text-sanitize');
const { validateTaskId } = require('../utils/validators');

/** The longest directory that is ever printed (and the Notice's quoting cap). */
const MAX_DIR_CHARS = 400;

const ALSO = '(the same --cwd works for abort, list and watch; over MCP pass it as "project")';

/**
 * True only for an absolute LOCAL path made of characters that mean nothing to a shell, so the
 * hint can print it inside double quotes verbatim. The rules:
 * - a string of 1..MAX_DIR_CHARS characters (longer is refused, never cut: a cut path is a wrong
 *   command);
 * - a Windows drive path (`X:\` or `X:/`) or a POSIX path starting with exactly one `/`. UNC and
 *   device forms (`\\host\share`, `//host/share`, `\\?\`, `\\.\`), drive-relative `C:foo` and
 *   relative paths are refused;
 * - after the drive prefix, only ASCII letters, digits and `_ - . / \` (so the colon appears only
 *   as the drive separator in position 2);
 * - no `..` segment and no doubled separator (no empty segment);
 * - no trailing separator of either kind (re-review N1: inside double quotes a trailing `\` escapes
 *   the closing quote in bash and becomes a literal `"` in cmd/MSVC argv). That refuses every root
 *   too (`C:\`, `C:/`, `/`), which is never a plausible --out-dir.
 * Why that set is inert, checked against each shell's metacharacters:
 * - bash: none of `$` `` ` `` `"` `!` (history) appears, so nothing expands inside double quotes.
 *   A backslash there is literal except before `$` `` ` `` `"` `\` newline: no doubled separator
 *   rules out `\\` and no trailing separator rules out `\"`, so a Windows path reads back unchanged.
 * - PowerShell: `$` and `` ` `` are its only double-quote specials, and neither appears.
 * - cmd.exe: `%` and `!` (delayed expansion) expand inside quotes and `"` ends them; none appears.
 *   `& | < > ^ ( )` are inert inside quotes and are refused anyway.
 * Unquoted it would NOT be portable (bash reads `\` as an escape), so the hint keeps the quotes.
 * @param {unknown} dir
 * @returns {boolean}
 */
function isSafeDisplayDir(dir) {
  if (typeof dir !== 'string' || !dir || dir.length > MAX_DIR_CHARS) { return false; }
  if (/[\\/]$/.test(dir)) { return false; }
  let rest;
  if (/^[A-Za-z]:[\\/]/.test(dir)) { rest = dir.slice(2); }
  else if (/^\/(?![\\/])/.test(dir)) { rest = dir; }
  else { return false; }
  if (!/^[A-Za-z0-9_.\-/\\]+$/.test(rest)) { return false; }
  if (/[\\/]{2}/.test(rest)) { return false; }
  return !rest.split(/[\\/]/).some((seg) => seg === '..');
}

/** The caller's id without `council-`, or null unless it matches the task-id grammar. */
function trustedRunId(runId) {
  if (typeof runId !== 'string') { return null; }
  const id = runId.replace(/^council-/, '');
  return validateTaskId(id).valid ? id : null;
}

/**
 * The CLI's start Notice for a run whose directory is outside the project
 * (cli-council-run-tools.js :: checkCouncilRunTools prints it before the run starts). Both values
 * are the user's own (their --run-id, already validated, and their --out-dir).
 * @param {string} runId
 * @param {string} runDir
 * @returns {string}
 */
function outsideRunNotice(runId, runDir) {
  const id = trustedRunId(runId);
  if (!id || !isSafeDisplayDir(runDir)) { // no command at all: nothing in it could be vouched for
    return "Notice: this run's directory is outside the project, so the launch directory cannot find it, and its folder "
      + 'cannot be shown safely; address it with the --out-dir you launched it with: --cwd <your --out-dir> '
      + '(the same --cwd works for status, abort, list and watch; over MCP pass it as "project")';
  }
  return "Notice: this run's directory is outside the project, so the launch directory cannot find it; "
    + `address it from there: amicus status ${id} --cwd "${runDir}" ${ALSO}`;
}

/**
 * The fallback for a pointer whose directory (or id) cannot be vouched for: it names the run only
 * by a trusted id, and the directory only by a placeholder.
 * @param {string|null} id a trusted id, or null
 * @returns {string}
 */
function unsafeLocationHint(id) {
  const who = id ? `council run ${id}` : 'a council run';
  return `${who} was launched here, but its directory is outside this project and the location its `
    + 'pointer records cannot be shown safely; address it with the --out-dir you launched it with: '
    + '--cwd <your --out-dir> (the same --cwd works for status, abort, list and watch; over MCP pass it as "project")';
}

/**
 * The hint a reader adds to its "not found" when the launch directory's pointer names a run
 * directory outside the project. Null when there is no pointer, its runDir is not a non-empty
 * string, or the runDir is lexically inside the project (an unreadable in-tree dir is a different
 * problem, and this sentence would be false for it).
 * @param {string} project the directory the caller asked from
 * @param {unknown} runId a TRUSTED-SIDE id: the one the user typed, or the pointer's filename id;
 *   never the pointer's `runId` field
 * @param {{runDir?: unknown}|null} ptr the pointer the caller already read
 * @returns {string|null}
 */
function outsideRunHint(project, runId, ptr) {
  if (!ptr || typeof ptr.runDir !== 'string' || !ptr.runDir) { return null; }
  if (typeof project !== 'string' || !project || isPathInside(ptr.runDir, project)) { return null; }
  const id = trustedRunId(runId);
  if (!id || !isSafeDisplayDir(ptr.runDir)) { return unsafeLocationHint(id); }
  return 'council run ' + id + ' was launched here, but its directory is outside this project; '
    + `address it from there: amicus status ${id} --cwd "${ptr.runDir}" ${ALSO}`;
}

/**
 * outsideRunHint as a spread for a row object: `{hint, runDir}` for an outside run, where runDir is
 * the path when isSafeDisplayDir accepts it and null otherwise (it overrides a row's raw runDir, so
 * a planted string never rides along); `{}` for any other row, which keeps exactly its keys.
 * @param {string} project
 * @param {unknown} runId a trusted-side id (see outsideRunHint)
 * @param {{runDir?: unknown}|null} ptr
 * @returns {{hint: string, runDir: string|null}|{}}
 */
function outsideRunHintField(project, runId, ptr) {
  const hint = outsideRunHint(project, runId, ptr);
  return hint ? { hint, runDir: isSafeDisplayDir(ptr.runDir) ? ptr.runDir : null } : {};
}

/**
 * outsideRunHint for a caller that has only the id the user typed: reads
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

/**
 * The command the CLI's Workspace notice offers (cli-handlers-council-run.js): `amicus watch <id>
 * --ui`, plus the `--cwd` that finds the run when its directory is outside the project (the launch
 * directory cannot). The directory is the user's own --out-dir; it is quoted only when
 * isSafeDisplayDir vouches for it, else the placeholder `<your --out-dir>` stands in.
 * @param {string} project
 * @param {string} runId
 * @param {string|null} runDir
 * @returns {string}
 */
function workspaceWatchCommand(project, runId, runDir) {
  const base = `amicus watch ${safeFragment(String(runId).replace(/^council-/, ''))} --ui`;
  if (typeof runDir !== 'string' || !runDir || typeof project !== 'string' || !project || isPathInside(runDir, project)) { return base; }
  return `${base} --cwd ${isSafeDisplayDir(runDir) ? `"${runDir}"` : '<your --out-dir>'}`;
}

module.exports = {
  outsideRunNotice, outsideRunHint, outsideRunHintField, outsideRunHintForId, isSafeDisplayDir, MAX_DIR_CHARS,
  workspaceWatchCommand,
};
