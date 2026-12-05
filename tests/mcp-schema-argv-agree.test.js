// tests/mcp-schema-argv-agree.test.js
'use strict';

/**
 * A tool argument the MCP server passes to an amicus child (routed to a flag or the positional in
 * src/mcp-child-argv.js :: MCP_ARG_ROUTES) is refused by the tool's own schema when it starts with
 * '-', so the caller hears it from the schema, not later from the argv rule. Enumerated from the live
 * schemas; each exemption names why the argv rule never sees that value as given.
 */
const { getTools } = require('../src/mcp-tools');
const { MCP_ARG_ROUTES, TOOL_COMMANDS } = require('../src/mcp-child-argv');

const EXEMPT = {
  'amicus_fanout.council': 'a saved council name, expanded in-process to the bench; the name itself never reaches the child',
  'amicus_council_run.council': 'a saved council name, expanded in-process to the bench; the name itself never reaches the child',
  'amicus_council_run.outDir': 'resolved against the project to an absolute path before it reaches the child',
  'amicus_council_run.claudeReviewFile': 'resolved against the project to an absolute path before it reaches the child',
  'amicus_council_run.tools': 'refused in-process by resolveRemoteOnlyTools (only known remote tool ids pass) before the argv rule',
};

function base(s) {
  let t = s;
  while (t && t._zod && ['optional', 'default', 'nullable'].includes(t._zod.def.type)) { t = t._zod.def.innerType; }
  return t;
}

const rows = [];
for (const tool of getTools()) {
  if (!TOOL_COMMANDS[tool.name]) { continue; }
  for (const [arg, s] of Object.entries(tool.inputSchema || {})) {
    const route = MCP_ARG_ROUTES[tool.name][arg];
    if (!(route === 'positional' || (route.startsWith('--')))) { continue; }
    const b = base(s);
    const type = b._zod.def.type;
    const element = type === 'array' ? base(b._zod.def.element)._zod.def.type : null;
    if (type === 'string' || element === 'string') { rows.push([`${tool.name}.${arg}`, s, type === 'array']); }
  }
}

test('the enumeration found the string arguments that reach a child', () => {
  expect(rows.length).toBeGreaterThan(10);
});

test.each(rows)('%s: the schema refuses a value that starts with -, or the exemption says why', (key, s, isArray) => {
  if (EXEMPT[key]) { return; }
  for (const v of ['-x', '--json']) {
    expect(s.safeParse(isArray ? [v, 'b'] : v).success).toBe(false);
  }
});

test('every exemption names a real argument', () => {
  const keys = rows.map((r) => r[0]);
  expect(Object.keys(EXEMPT).filter((k) => !keys.includes(k))).toEqual([]);
});

/**
 * Numbers. A numeric argument routed to a flag reaches the child as String(n) and is read there by
 * src/cli.js :: parseValue (parseInt for timeout and the context counts, parseFloat for max-cost)
 * and validateStartArgs (positive). The schema accepts exactly what the argv rule
 * (src/mcp-child-argv.js: COUNT, at most nine digits; AMOUNT, positive and finite) and the child
 * accept as given: a whole number where the child parses an integer (a fraction would be cut).
 */
const { buildChildArgv, COMMANDS } = require('../src/mcp-child-argv');
const INTEGER_FLAGS = new Set(['timeout', 'context-turns', 'context-max-tokens']);
const NUMBERS = [1, 2, 15, 0.5, 2.5, 0, -1, -0.5, 1e-9, 999999999, 1000000000, 1e21, Number.MAX_SAFE_INTEGER];
const numberRows = [];
for (const tool of getTools()) {
  if (!TOOL_COMMANDS[tool.name]) { continue; }
  for (const [arg, s] of Object.entries(tool.inputSchema || {})) {
    const route = MCP_ARG_ROUTES[tool.name][arg];
    if (typeof route !== 'string' || !route.startsWith('--')) { continue; }
    if (base(s)._zod.def.type === 'number') { numberRows.push([`${tool.name}.${arg}`, tool.name, route.slice(2), s]); }
  }
}

/** Does the argv rule pass String(v) for `flag`, and does the child read it as given and accept it? */
function childTakes(command, flag, v) {
  const words = command.split(' ');
  const positionals = Array.from({ length: COMMANDS[command].positionals }, () => 'tid1'); // resume and continue take the task id
  try { buildChildArgv([...words, ...positionals, `--${flag}`, String(v)]); } catch { return false; }
  const n = INTEGER_FLAGS.has(flag) ? parseInt(String(v), 10) : parseFloat(String(v));
  return n > 0 && (!INTEGER_FLAGS.has(flag) || n === v);
}

test('the enumeration found the numeric arguments that reach a child', () => {
  expect(numberRows.map((r) => r[0]).sort()).toEqual(expect.arrayContaining([
    'amicus_start.timeout', 'amicus_start.contextTurns', 'amicus_start.contextMaxTokens', 'amicus_resume.timeout',
    'amicus_continue.timeout', 'amicus_continue.contextTurns', 'amicus_continue.contextMaxTokens', 'amicus_fanout.timeout',
    'amicus_council_run.maxCost', 'amicus_council_run.timeoutMinutes',
  ]));
});

test.each(numberRows)('%s: the schema accepts a number exactly when the argv rule and the child take it', (_key, tool, flag, s) => {
  const command = TOOL_COMMANDS[tool];
  for (const v of NUMBERS) {
    expect(`${v}: ${s.safeParse(v).success}`).toBe(`${v}: ${childTakes(command, flag, v)}`);
  }
});
