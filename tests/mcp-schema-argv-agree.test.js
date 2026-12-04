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
