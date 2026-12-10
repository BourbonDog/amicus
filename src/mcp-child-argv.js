// src/mcp-child-argv.js
'use strict';

/**
 * @module mcp-child-argv
 * THE one rule for the command line of every amicus child the MCP server starts:
 * `mcp-server.js :: spawnSidecarProcess` runs every spawn through `buildChildArgv`, so no
 * handler can hand a child an argv this module has not judged.
 *
 * A handler lists its child's command line as it always has: the command words, any
 * positional, then `--flag` / value pairs. The list is read by the command's table below and
 * never by its contents: a flag that takes a value owns exactly the next element, whatever that
 * element holds, and every value leaves here as ONE `--flag=value` token. `src/cli.js ::
 * parseArgs` reads `--flag=value` as that flag and that value whatever the value holds (`=`,
 * spaces, quotes, a leading `-`), while a separate value token that starts with `--` is not taken
 * as a value but parsed as an option of its own; and parseArgs does not treat `--` as the end of
 * the options, so nothing can shield a positional. A positional is therefore a task id that does
 * not start with `-`.
 *
 * Refused, for the whole command line (nothing is spawned): a command not in COMMANDS; a flag
 * not in its command's table; a valued flag with no value; a value that is not a non-empty
 * string, holds a control character, starts with `-` or fails its rule; a positional that fails
 * the task-id rule. The message names the flag and the rule, never the value.
 *
 * MCP_ARG_ROUTES records how every argument of every MCP tool (`mcp-tools.js :: getTools`)
 * travels: as one of these flags, as the positional, in a file the child reads, or only inside
 * the MCP server process. tests/mcp-child-argv-invariant.test.js enumerates the tool schemas and
 * fails on an argument with no route.
 */

const path = require('path');
const { GATEWAY_MODES } = require('./utils/model-descriptor');
const { VARIANT_LEVELS } = require('./utils/thinking-validators');
const { collapseExcerpt } = require('./utils/text-sanitize');

/**
 * C0 controls, DEL, C1 controls (U+0080-U+009F) and the line and paragraph separators (U+2028,
 * U+2029), built from code points so no raw control byte sits in this file.
 */
const cp = String.fromCharCode;
const CONTROL = new RegExp(`[${cp(0)}-${cp(0x1f)}${cp(0x7f)}-${cp(0x9f)}${cp(0x2028)}${cp(0x2029)}]`);

const rule = (says, test) => Object.freeze({ says, test });
const re = (says, pattern) => rule(says, (v) => pattern.test(v));
const oneOf = (list) => rule(`must be one of: ${list.join(', ')}`, (v) => list.includes(v));
/** A comma-joined list; `item` is each element's pattern (judgeChildArgv judges a list item by item before the join). */
const csv = (says, item) => Object.freeze({ says, test: (v) => v.split(',').every((x) => item.test(x)), item });
/** A flag that takes no value: only the handler adds it, as a bare `--flag`. */
const BOOL = Object.freeze({ bool: true });

const MODEL_RE = /^[A-Za-z0-9_/.@:][A-Za-z0-9_/.@:-]{0,199}$/; // mcp-tools.js :: safeModel
const ID = re('must be a task id (letters, digits, _ and -)', /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/);
const MODEL = re('must be a model alias or a provider/model id', MODEL_RE);
const MODELS = csv('must be a comma-separated list of model aliases or provider/model ids', MODEL_RE);
const PATH = rule('must be an absolute path', (v) => path.isAbsolute(v));
// A template or council name (filled from a pack or a saved council): its own rule refuses a leading '-'.
const REF = rule("must be a name or path of at most 500 characters, not starting with '-'", (v) => v.length <= 500 && !v.startsWith('-'));
const LENSES = csv('must be a comma-separated list of lens names', /^[^,-][^,]{0,199}$/);
const AGENT = re('must be an agent name (letters, digits, ., _ and -)', /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/);
const COWORK = re('must be a Cowork process name (letters, digits, ., _ and -)', /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
const SESSION = re('must be a session id', /^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}(\.jsonl)?$/);
const DURATION = re('must be a duration such as 30m, 2h or 1d', /^\d{1,6}[mhd]$/); // cli.js :: isValidDurationFormat
const COUNT = re('must be a whole number', /^\d{1,9}$/);
// Exactly the text String(number) writes for a positive finite number (String(1e-9) is '1e-9'): what every producer emits.
const AMOUNT = rule('must be a positive number written in its shortest form (as String(number) writes it)',
  (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 && String(n) === v; });
const SUMMARY = re('must be brief, normal or verbose', /^(brief|normal|verbose)$/i);
const TOOLS = csv('must be a comma-separated list of tool ids', /^[a-z][a-z0-9_-]{0,63}$/);
const JSON_ARRAY = rule('must be a JSON array', (v) => { try { return Array.isArray(JSON.parse(v)); } catch { return false; } });
// #307 step 3b: mcp-tools.js's treeRef pattern; the folders a copy may come from (council/tree-roots.js). Named mutant ROOTSANYJSON: JSON_ARRAY here.
const TREE_REF = re('must be a git ref (letters, digits and _ . / @ ^ ~ { } + -)', /^[A-Za-z0-9_./@^~{}+][A-Za-z0-9_./@^~{}+-]{0,199}$/);
const ROOTS = rule('must be a JSON array of absolute paths',
  (v) => { try { const a = JSON.parse(v); return Array.isArray(a) && a.every((p) => typeof p === 'string' && p !== '' && path.isAbsolute(p)); } catch { return false; } });
const CLIENT = oneOf(['code-local', 'code-web', 'cowork']); // utils/client-detect.js :: VALID_CLIENTS
const GATEWAY = oneOf(GATEWAY_MODES);
const THINKING = oneOf(VARIANT_LEVELS);
const POSITION = oneOf(['right', 'left', 'center']);
const INTENT = oneOf(['task', 'review']);

/** Per command the MCP server starts: how many positionals, and every flag it may pass. */
const COMMANDS = Object.freeze({
  start: { positionals: 0, flags: {
    'prompt-file': PATH, 'task-id': ID, client: CLIENT, model: MODEL, agent: AGENT, 'no-ui': BOOL,
    thinking: THINKING, timeout: AMOUNT, 'context-turns': COUNT, 'context-since': DURATION,
    'context-max-tokens': COUNT, 'summary-length': SUMMARY, 'no-context': BOOL, 'cowork-process': COWORK,
    'session-id': SESSION, position: POSITION, 'max-cost': AMOUNT, template: REF, tag: ID, cwd: PATH } },
  resume: { positionals: 1, flags: { client: CLIENT, cwd: PATH, 'no-ui': BOOL, agent: AGENT, timeout: AMOUNT } },
  continue: { positionals: 1, flags: {
    'prompt-file': PATH, 'task-id': ID, client: CLIENT, cwd: PATH, model: MODEL, gateway: GATEWAY,
    'no-ui': BOOL, agent: AGENT, timeout: AMOUNT, 'context-turns': COUNT, 'context-max-tokens': COUNT } },
  fanout: { positionals: 0, flags: {
    models: MODELS, 'prompt-file': PATH, 'wave-id': ID, json: BOOL, client: CLIENT, cwd: PATH, agent: AGENT,
    gateway: GATEWAY, thinking: THINKING, timeout: AMOUNT, 'summary-length': SUMMARY, 'no-context': BOOL,
    'cowork-process': COWORK, 'session-id': SESSION, 'max-cost': AMOUNT, template: REF, tag: ID } },
  'council run': { positionals: 0, flags: {
    'prompt-file': PATH, 'run-id': ID, 'out-dir': PATH, json: BOOL, cwd: PATH, models: MODELS, chair: MODEL,
    client: CLIENT, critic: MODEL, lenses: LENSES, timeout: AMOUNT, 'max-cost': AMOUNT, gateway: GATEWAY,
    'council-name': REF, 'dropped-members': JSON_ARRAY, debate: BOOL, 'claude-review': PATH,
    'no-cost-gate': BOOL, tag: ID, intent: INTENT, tools: TOOLS, agent: AGENT, coverage: PATH, 'no-tree': BOOL,
    tree: BOOL, 'tree-ref': TREE_REF, 'tree-roots': ROOTS, 'tree-judges': BOOL, 'no-tree-judges': BOOL } },
  setup: { positionals: 0, flags: {} },
});

/** The command each MCP tool that starts a child starts. Every other tool starts none. */
const TOOL_COMMANDS = Object.freeze({
  amicus_start: 'start', amicus_resume: 'resume', amicus_continue: 'continue',
  amicus_fanout: 'fanout', amicus_council_run: 'council run', amicus_setup: 'setup',
});

const IN = 'in-process';
/**
 * How every tool argument travels: `--<flag>` (on the child's argv as that flag, judged by its
 * rule), `positional`, `file` (written to a file the child reads; never on the argv), or
 * `in-process` (read only by the MCP server process).
 */
const MCP_ARG_ROUTES = Object.freeze({
  amicus_start: { model: '--model', gateway: IN, prompt: 'file', agent: '--agent', noUi: '--no-ui',
    thinking: '--thinking', timeout: '--timeout', contextTurns: '--context-turns', contextSince: '--context-since',
    contextMaxTokens: '--context-max-tokens', summaryLength: '--summary-length', includeContext: '--no-context',
    coworkProcess: '--cowork-process', parentSession: '--session-id', windowPosition: '--position', pack: IN,
    tag: '--tag', project: IN },
  amicus_status: { taskId: IN, project: IN },
  amicus_wait: { taskId: IN, waveId: IN, timeoutMs: IN, project: IN },
  amicus_read: { taskId: IN, mode: IN, offset: IN, limit: IN, tail: IN, project: IN },
  amicus_list: { status: IN, search: IN, project: IN },
  amicus_resume: { taskId: 'positional', noUi: '--no-ui', timeout: '--timeout', project: IN },
  amicus_continue: { taskId: 'positional', prompt: 'file', model: '--model', gateway: '--gateway', noUi: '--no-ui',
    timeout: '--timeout', contextTurns: '--context-turns', contextMaxTokens: '--context-max-tokens', project: IN },
  amicus_setup: {},
  amicus_abort: { taskId: IN, project: IN },
  amicus_fanout: { models: '--models', council: '--models', gateway: '--gateway', prompt: 'file', agent: '--agent',
    thinking: '--thinking', timeout: '--timeout', summaryLength: '--summary-length', includeContext: '--no-context',
    coworkProcess: '--cowork-process', parentSession: '--session-id', onComplete: IN, pack: IN, tag: '--tag', project: IN },
  amicus_council_tally: { meta: IN, findings: IN, adjudications: IN, rankings: IN, runStats: IN, project: IN },
  amicus_council_stats: { project: IN },
  amicus_verdict: { record: IN, decisions: IN, overallVerdict: IN, seatLoss: IN, degrades: IN, coverage: IN, render: IN,
    outDir: IN, project: IN },
  amicus_council_run: { briefingFile: 'file', models: '--models', council: '--models', chair: '--chair',
    critic: '--critic', lenses: '--lenses', outDir: '--out-dir', maxCost: '--max-cost', timeoutMinutes: '--timeout',
    gateway: '--gateway', debate: '--debate', claudeReviewFile: '--claude-review', noCostGate: '--no-cost-gate',
    onComplete: IN, pack: IN, tag: '--tag', intent: '--intent', tools: '--tools', agent: '--agent', coverage: '--coverage', ui: IN, project: IN,
    // tree: "none" travels as --no-tree (mcp-council-tree.js); --tree-roots is filled by the server, not by a tool argument.
    // treeJudges: true travels as --tree-judges, false as --no-tree-judges (the same shape as tree).
    tree: '--tree', treeRef: '--tree-ref', treeJudges: '--tree-judges' },
  amicus_spend: { since: IN, wave: IN, council: IN, filterProject: IN, model: IN, op: IN, failed: IN, groupBy: IN, rows: IN },
  amicus_guide: {},
});

/** Thrown for a command line this module refuses; nothing has been spawned. */
class ChildArgvRefused extends Error {
  constructor(message) { super(message); this.name = 'ChildArgvRefused'; this.code = 'CHILD_ARGV_REFUSED'; }
}

/** A refusal names the tool argument(s) behind a flag (MCP_ARG_ROUTES), never the value, through the house sanitizer. */
const refuse = (what) => { throw new ChildArgvRefused(collapseExcerpt(`refused before start: ${what}`, 400)); };

/**
 * The tool argument(s) a flag of `command` carries (`flag` null: its positional), as a refusal names it:
 * `coworkProcess (--cowork-process)`, `taskId`, or the bare `--flag` for one no tool argument fills.
 * @param {string} command
 * @param {string|null} flag
 * @returns {string}
 */
function labelOf(command, flag) {
  const tool = Object.keys(TOOL_COMMANDS).find((t) => TOOL_COMMANDS[t] === command);
  const routes = tool ? MCP_ARG_ROUTES[tool] : {};
  const want = flag === null ? 'positional' : `--${flag}`;
  const args = Object.keys(routes).filter((a) => routes[a] === want).join(' or ');
  if (flag === null) { return args || 'the positional'; }
  return args ? `${args} (--${flag})` : `--${flag}`;
}

const CONTROL_WHY = 'must not contain control characters';
/**
 * A path the handler builds from the project folder (--cwd, and the files it writes there) that holds
 * such a character: the caller cannot pass another, so the refusal says what the user can do.
 */
const pathControl = (label, what) => `the value for ${label} (${what}) contains a character amicus will not pass to a child process; move or rename the folder`;

/** Why `value` cannot be passed under `rule`, or null when it can. */
function valueProblem(vr, value) {
  if (typeof value !== 'string' || value === '') { return 'must be a non-empty string'; }
  if (CONTROL.test(value)) { return CONTROL_WHY; }
  if (value.startsWith('-')) { return "must not start with '-'"; }
  return vr.test(value) ? null : vr.says;
}

/**
 * The child's argv for a handler's list (`['start', '--model', m, …]`): the command words, the
 * positionals, then each flag as `--flag` (no value) or `--flag=value` (one token).
 * @param {Array<string>} list
 * @returns {string[]}
 * @throws {ChildArgvRefused}
 */
function buildChildArgv(list) {
  if (!Array.isArray(list) || typeof list[0] !== 'string') { refuse('the command line is empty'); }
  const words = list[0] === 'council' ? ['council', String(list[1])] : [list[0]];
  const name = words.join(' ');
  const spec = Object.prototype.hasOwnProperty.call(COMMANDS, name) ? COMMANDS[name] : null;
  if (!spec) { refuse('the MCP server does not start that command'); }
  const out = [...words];
  const seen = new Set();
  let i = words.length;
  for (let p = 0; p < spec.positionals; p += 1, i += 1) {
    const why = valueProblem(ID, list[i]);
    if (why) { refuse(`the value for ${labelOf(name, null)} ${why}`); }
    out.push(list[i]);
  }
  while (i < list.length) {
    const token = list[i];
    const flag = typeof token === 'string' && token.startsWith('--') ? token.slice(2) : null;
    const flagRule = flag !== null && Object.prototype.hasOwnProperty.call(spec.flags, flag) ? spec.flags[flag] : null;
    if (!flagRule) { refuse(`the MCP server does not pass that option to ${name}`); }
    if (seen.has(flag)) { refuse(`${labelOf(name, flag)} is given more than once`); }
    seen.add(flag);
    if (flagRule === BOOL) { out.push(`--${flag}`); i += 1; continue; }
    const why = i + 1 < list.length ? valueProblem(flagRule, list[i + 1]) : 'is missing';
    if (why === CONTROL_WHY && flagRule === PATH) { refuse(pathControl(labelOf(name, flag), flag === 'cwd' ? "the project folder's path" : 'a path in the project folder')); }
    if (why) { refuse(`the value for ${labelOf(name, flag)} ${why}`); }
    out.push(`--${flag}=${list[i + 1]}`);
    i += 2;
  }
  return out;
}

/** Why one list item cannot be passed under `csvRule`, or null when it can. */
function itemProblem(csvRule, item) {
  if (typeof item !== 'string' || item === '') { return 'must be a non-empty string'; }
  if (CONTROL.test(item)) { return 'must not contain control characters'; }
  if (item.includes(',')) { return 'must not contain a comma'; }
  if (item.startsWith('-')) { return "must not start with '-'"; }
  return csvRule.item.test(item) ? null : `does not meet its rule: ${csvRule.says}`;
}

/**
 * buildChildArgv, after judging each list a handler joins with commas ITEM BY ITEM: `lists` maps a
 * list flag of the command (`models`, `lenses`, `tools`) to the items the handler joined, so an
 * item holding a comma (which the child's split would make two items) is refused, never joined.
 * @param {Array<string>} list
 * @param {Object<string, Array<string>|null|undefined>} [lists]
 * @returns {string[]}
 * @throws {ChildArgvRefused}
 */
function judgeChildArgv(list, lists = {}) {
  const name = Array.isArray(list) && list[0] === 'council' ? `council ${String(list[1])}` : String(Array.isArray(list) ? list[0] : '');
  const flags = Object.prototype.hasOwnProperty.call(COMMANDS, name) ? COMMANDS[name].flags : {};
  for (const [flag, items] of Object.entries(lists)) {
    if (items === null || items === undefined) { continue; }
    const csvRule = Object.prototype.hasOwnProperty.call(flags, flag) ? flags[flag] : null;
    if (!csvRule || !csvRule.item) { refuse(`the MCP server does not pass that option to ${name}`); }
    if (!Array.isArray(items)) { refuse(`the value for ${labelOf(name, flag)} must be a list`); }
    for (const item of items) {
      const why = itemProblem(csvRule, item);
      if (why) { refuse(`an item of ${labelOf(name, flag)} ${why}`); }
    }
  }
  return buildChildArgv(list);
}

module.exports = { buildChildArgv, judgeChildArgv, ChildArgvRefused, COMMANDS, TOOL_COMMANDS, MCP_ARG_ROUTES, BOOL };
