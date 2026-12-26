// tests/mcp-child-argv-invariant.test.js
'use strict';

/**
 * The MCP child-argv invariant (src/mcp-child-argv.js).
 *  1. Every argument of every MCP tool has a route (MCP_ARG_ROUTES), enumerated from the live tool
 *     schemas, so an argument added without one fails here.
 *  2. For each tool that starts an amicus child, each value of VALUES placed in each of its
 *     arguments (typed or not: a pack fills arguments after the schema has run, and these handlers
 *     are called directly) leaves the argv the spawn receives with no token of its own that starts
 *     with '-' except a flag of that command's table, every valued flag as ONE `--flag=value`
 *     token, and the value never a token by itself; or the call is refused.
 *  3. The same for values a pack supplies.
 *  4. THE PROPERTY (the token rule above is its mechanism): the child's own parser
 *     (src/cli.js :: parseArgs), run over the emitted argv, yields exactly the option keys and
 *     positionals the handler intended, for ANY input: no value ever adds a key.
 * child_process is a recording spy (nothing starts), the shared engine refuses to start, routing
 * is a passthrough, and the Workspace never opens.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockSpawns = [];
let mockEngineStarts = 0;
let mockLastList = null;
jest.mock('../src/mcp-child-argv', () => {
  const actual = jest.requireActual('../src/mcp-child-argv');
  // Records the list the handler built (its intention), as the rule read it.
  return { ...actual, buildChildArgv: (list) => { const out = actual.buildChildArgv(list); mockLastList = list.slice(); return out; } };
});
jest.mock('child_process', () => {
  const refuse = (name) => () => { throw new Error(`REFUSED child_process.${name}`); };
  return {
    spawn: jest.fn((cmd, argv) => {
      mockSpawns.push({ argv: argv.slice(1), list: mockLastList });
      return { pid: undefined, unref: () => {}, on: () => {}, once: () => {} };
    }),
    spawnSync: refuse('spawnSync'), exec: refuse('exec'), execSync: refuse('execSync'),
    execFile: refuse('execFile'), execFileSync: refuse('execFileSync'), fork: refuse('fork'),
  };
});
jest.mock('../src/utils/shared-server', () => ({
  SharedServerManager: class {
    constructor() { this.enabled = true; }
    readyForCurrentKeys() { return true; }
    async ensureServer() { mockEngineStarts += 1; throw new Error('REFUSED engine start'); }
    addSession() {}
    removeSession() {}
    getSessionWatchdog() { return null; }
    shutdown() {}
  },
}));
jest.mock('../src/utils/route-launch', () => ({
  resolveRouteForLaunch: jest.fn(async ({ model }) => ({ kind: 'resolved', gateway: 'direct', executableId: model, provenance: {} })),
}));
jest.mock('../src/sidecar/interactive-process', () => ({
  ...jest.requireActual('../src/sidecar/interactive-process'),
  checkElectronAvailable: () => true,
}));
jest.mock('../src/sidecar/workspace-auto-open', () => ({
  shouldAutoOpenWorkspace: () => ({ open: false, reason: 'test' }),
}));

const { handlers } = require('../src/mcp-server');
const { getTools } = require('../src/mcp-tools');
const { COMMANDS, TOOL_COMMANDS, MCP_ARG_ROUTES, BOOL } = require('../src/mcp-child-argv');
const { parseArgs } = require('../src/cli');

const NL = String.fromCharCode(10);
/** V1..V8 (titles and messages name them by number only). */
const VALUES = ['--on-complete=x', '--mcp=a=b', '--mcp-config=x', '-x', '--', '--trust-project-config', `a${NL}--json`, 'a=b'];
const LONG = 120000;

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-argv-inv-'));
  fs.writeFileSync(path.join(tmp, 'briefing.md'), 'Review this.');
  for (const id of ['inv-res-1', 'inv-cont-1']) {
    const dir = path.join(tmp, '.claude', 'amicus_sessions', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify({
      taskId: id, status: 'complete', model: 'a/b', pid: null, createdAt: new Date().toISOString(),
    }));
  }
  mockSpawns.length = 0;
  mockEngineStarts = 0;
  mockLastList = null;
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const BASE = {
  amicus_start: () => ({ prompt: 'p', model: 'a/b', noUi: false }),
  amicus_resume: () => ({ taskId: 'inv-res-1' }),
  amicus_continue: () => ({ taskId: 'inv-cont-1', prompt: 'p' }),
  amicus_fanout: () => ({ prompt: 'p', models: ['a/b', 'c/d'] }),
  amicus_council_run: () => ({ briefingFile: path.join(tmp, 'briefing.md'), models: ['a/b', 'c/d', 'e/f'] }),
  amicus_setup: () => ({}),
};

async function call(tool, input) {
  mockSpawns.length = 0;
  mockLastList = null;
  let res = null; let threw = null;
  try { res = await handlers[tool](input, tmp, null); } catch (err) { threw = err; }
  return { res, threw, spawns: mockSpawns.slice() };
}

/** The base type name of a zod 4 schema under optional/default/nullable. */
function baseType(s) {
  let t = s;
  while (t && t._zod && ['optional', 'default', 'nullable'].includes(t._zod.def.type)) { t = t._zod.def.innerType; }
  return t && t._zod ? t._zod.def.type : null;
}

/** Every way one spawned argv breaks the invariant (tokens after the command words). */
function violations(argv, command, value) {
  const table = COMMANDS[command].flags;
  const out = [];
  argv.slice(command.split(' ').length).forEach((t, i) => {
    if (t === value) { out.push(`token ${i} is the value itself`); }
    if (typeof t !== 'string' || !t.startsWith('-')) { return; }
    const m = /^--([a-z][a-z0-9-]*)(=|$)/.exec(t);
    if (!m || !Object.prototype.hasOwnProperty.call(table, m[1])) { out.push(`token ${i} is not a flag of ${command}`); return; }
    if (table[m[1]] !== BOOL && m[2] !== '=') { out.push(`--${m[1]} is not one --flag=value token`); }
    if (table[m[1]] === BOOL && m[2] === '=') { out.push(`--${m[1]} carries a value`); }
  });
  return out;
}

/**
 * The option keys and positionals the handler intended: its list read by the command's table (a
 * valued flag owns the next element). Before the rule is wired no list is recorded, and the
 * spawned argv IS the handler's list.
 */
function intendedOf(list, command) {
  const spec = COMMANDS[command];
  const head = command.split(' ').length + spec.positionals;
  const keys = new Set();
  let i = head;
  while (i < list.length) {
    const t = list[i];
    const name = typeof t === 'string' && t.startsWith('--') ? t.slice(2).split('=')[0] : null;
    if (name === null) { i += 1; continue; }
    keys.add(name);
    i += (spec.flags[name] === BOOL || t.includes('=')) ? 1 : 2;
  }
  return { keys: [...keys].sort(), positionals: list.slice(0, head).map(String) };
}

/** The property: the child parses exactly the intended keys and positionals. */
function parsedProblems(spawn, command) {
  const intended = intendedOf(spawn.list || spawn.argv, command);
  const parsed = parseArgs(spawn.argv);
  const keys = [...parsed.__explicit].sort();
  const out = [];
  if (JSON.stringify(keys) !== JSON.stringify(intended.keys)) { out.push(`the child parses options [${keys}] where the handler intended [${intended.keys}]`); }
  if (JSON.stringify(parsed._) !== JSON.stringify(intended.positionals)) { out.push('the child parses other positionals than the handler intended'); }
  return out;
}

/** The problems of one call: a spawn that breaks the invariant, or neither a spawn nor a refusal. */
function problemsOf(label, command, { res, threw, spawns }, value) {
  if (spawns.length === 0) {
    return threw || (res && res.isError) ? [] : [`${label}: nothing was spawned and nothing was refused`];
  }
  const out = spawns.length > 1 ? [`${label}: ${spawns.length} spawns`] : [];
  for (const s of spawns) {
    for (const v of [...violations(s.argv, command, value), ...parsedProblems(s, command)]) { out.push(`${label}: ${v}`); }
  }
  return out;
}

describe('every argument of every MCP tool has a route', () => {
  test('the routes and the live schemas name the same tools and the same arguments', () => {
    const fromSchemas = {};
    for (const t of getTools()) { fromSchemas[t.name] = Object.keys(t.inputSchema || {}).sort(); }
    const fromRoutes = {};
    for (const [tool, r] of Object.entries(MCP_ARG_ROUTES)) { fromRoutes[tool] = Object.keys(r).sort(); }
    expect(fromRoutes).toEqual(fromSchemas);
  });

  test('a flag route names a flag of the command that tool starts; a tool that starts none routes in-process only', () => {
    const bad = [];
    for (const [tool, routes] of Object.entries(MCP_ARG_ROUTES)) {
      const command = TOOL_COMMANDS[tool];
      for (const [arg, route] of Object.entries(routes)) {
        if (!command && route !== 'in-process') { bad.push(`${tool}.${arg}: ${route} on a tool that starts no child`); continue; }
        if (route.startsWith('--') && !Object.prototype.hasOwnProperty.call(COMMANDS[command].flags, route.slice(2))) { bad.push(`${tool}.${arg}: ${route}`); }
        if (route === 'positional' && !COMMANDS[command].positionals) { bad.push(`${tool}.${arg}: positional`); }
        if (!route.startsWith('--') && !['positional', 'file', 'in-process'].includes(route)) { bad.push(`${tool}.${arg}: ${route}`); }
      }
    }
    expect(bad).toEqual([]);
  });

  test('the tools that start a child are exactly those TOOL_COMMANDS names', () => {
    expect(Object.keys(TOOL_COMMANDS).sort()).toEqual(Object.keys(BASE).sort());
  });
});

describe.each(Object.keys(BASE))('%s', (tool) => {
  const command = TOOL_COMMANDS[tool];

  test('the base call spawns once, with an argv the invariant accepts', async () => {
    const r = await call(tool, BASE[tool]());
    expect(r.threw).toBeNull();
    expect(r.spawns).toHaveLength(1);
    expect(violations(r.spawns[0].argv, command, undefined)).toEqual([]);
    expect(parsedProblems(r.spawns[0], command)).toEqual([]);
  }, LONG);

  test('no value placed in any argument becomes an option of the child', async () => {
    const schema = getTools().find((t) => t.name === tool).inputSchema || {};
    const problems = [];
    for (const arg of Object.keys(schema)) {
      for (const [i, value] of VALUES.entries()) {
        const base = BASE[tool]();
        const isArray = baseType(schema[arg]) === 'array';
        const placed = !isArray ? value
          : (Array.isArray(base[arg]) ? [value, ...base[arg].slice(1)] : [value, 'l2', 'l3']);
        const r = await call(tool, { ...base, [arg]: placed });
        problems.push(...problemsOf(`${arg} V${i + 1}`, command, r, value));
      }
    }
    expect(problems).toEqual([]);
  }, LONG);
});

describe('values a pack supplies', () => {
  const writePack = (pack) => require('../src/pack/pack-store').writePack({
    schemaVersion: 1, type: 'pack', version: '1.0.0', description: 'x', briefing: {}, ...pack,
  });

  test('a solo pack: its option values and its model reach the start child only as values', async () => {
    const problems = [];
    for (const [i, value] of VALUES.entries()) {
      const variants = [
        ['model', { model: `${value}/z`, options: {} }],
        ...['agent', 'summaryLength', 'contextTurns', 'contextMaxTokens', 'gateway', 'timeout']
          .map((k) => [k, { model: 'a/b', options: { [k]: value } }]),
      ];
      for (const [k, fields] of variants) {
        writePack({ name: 'inv-solo', kind: 'solo', ...fields });
        const r = await call('amicus_start', { prompt: 'p', pack: 'inv-solo', noUi: false });
        problems.push(...problemsOf(`${k} V${i + 1}`, 'start', r, value));
      }
    }
    expect(problems).toEqual([]);
  }, LONG);

  test('a fanout pack: its option values and its bench reach the fanout child only as values', async () => {
    const problems = [];
    for (const [i, value] of VALUES.entries()) {
      const variants = [
        ['bench', { bench: [`${value}/z`, 'c/d'], options: {} }],
        ...['agent', 'summaryLength', 'gateway', 'timeout']
          .map((k) => [k, { bench: ['a/b', 'c/d'], options: { [k]: value } }]),
      ];
      for (const [k, fields] of variants) {
        writePack({ name: 'inv-fanout', kind: 'fanout', ...fields });
        const r = await call('amicus_fanout', { prompt: 'p', pack: 'inv-fanout' });
        problems.push(...problemsOf(`${k} V${i + 1}`, 'fanout', r, value));
      }
    }
    expect(problems).toEqual([]);
  }, LONG);

  test('a council pack: its chair, critic, lenses, bench and gateway reach the council child only as values', async () => {
    const problems = [];
    for (const [i, value] of VALUES.entries()) {
      const member = `${value}/z`;
      const variants = [
        ['chair', { bench: ['a/b', 'c/d'], chair: value }],
        ['critic', { bench: [member, 'c/d'], critic: member }],
        ['lenses', { bench: ['a/b', 'c/d'], lenses: [value, 'l2'] }],
        ['bench', { bench: [member, 'c/d'] }],
        ['gateway', { bench: ['a/b', 'c/d'], options: { gateway: value } }],
      ];
      for (const [k, fields] of variants) {
        writePack({ name: 'inv-council', kind: 'council', options: {}, ...fields });
        const r = await call('amicus_council_run', { briefingFile: path.join(tmp, 'briefing.md'), pack: 'inv-council' });
        problems.push(...problemsOf(`${k} V${i + 1}`, 'council run', r, value));
      }
    }
    expect(problems).toEqual([]);
  }, LONG);
});

test('amicus_start judges every value before either of its paths runs', async () => {
  const r = await call('amicus_start', { prompt: 'p', model: 'a/b', noUi: true, coworkProcess: VALUES[1] });
  expect(r.res && r.res.isError).toBe(true);
  expect(r.spawns).toEqual([]);
  expect(mockEngineStarts).toBe(0);
});
