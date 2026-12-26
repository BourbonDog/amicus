// tests/mcp-pack-types.test.js
'use strict';

/**
 * Values a pack supplies meet the same schema a typed MCP call meets (src/mcp-pack-check.js), on
 * every tool that takes `pack`, before anything starts or is written; on amicus_start, before
 * either of its paths. zod never coerces, so a string where a boolean or a number belongs, or an
 * array where a string belongs, is refused, and the refusal names the pack field and the
 * argument, never the value.
 *
 * The rows are enumerated from the live tool schemas (`mcp-tools.js :: getTools`) and each tool's
 * pack parameter map: every argument a pack can fill gets the hostile values for its schema type.
 * child_process is a recording spy, the shared engine counts its starts and refuses them, routing
 * is a passthrough, and the Workspace never opens.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockSpawns = [];
let mockEngineStarts = 0;
jest.mock('child_process', () => {
  const refuse = (name) => () => { throw new Error(`REFUSED child_process.${name}`); };
  return {
    spawn: jest.fn((cmd, argv) => { mockSpawns.push(argv.slice(1)); return { pid: undefined, unref: () => {}, on: () => {}, once: () => {} }; }),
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

const { handlers, SOLO_PACK_PARAM_MAP, FANOUT_PACK_PARAM_MAP } = require('../src/mcp-server');
const { COUNCIL_PACK_PARAM_MAP } = require('../src/mcp-council-pack-map');
const { getTools } = require('../src/mcp-tools');
const { applyPackToMcpInput } = require('../src/pack/pack-resolve');

const store = () => require('../src/pack/pack-store');
const LONG = 120000;

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-pack-types-'));
  fs.writeFileSync(path.join(tmp, 'briefing.md'), 'Review this.');
  mockSpawns.length = 0;
  mockEngineStarts = 0;
});
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

/** Every path under the project directory, so a refused call can be shown to have written nothing. */
function treeOf(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      out.push(path.relative(tmp, p));
      if (e.isDirectory()) { walk(p); }
    }
  };
  walk(dir);
  return out.sort();
}

const PACK = { schemaVersion: 1, type: 'pack', version: '1.0.0', description: 'x', briefing: {} };
/**
 * Every tool whose schema takes `pack`: the pack kind, its parameter map, the keys a pack can
 * supply that the tool's schema does not declare (`pack-resolve.js :: applyPackToMcpInput`'s
 * `forward`: maxCost and template on amicus_start and amicus_fanout) and the call.
 */
const TOOLS = {
  amicus_start: {
    kind: 'solo', base: { model: 'a/b' }, paramMap: SOLO_PACK_PARAM_MAP, forwarded: { maxCost: 'number', template: 'string' },
    call: (name) => handlers.amicus_start({ prompt: 'p', pack: name }, tmp, null),
  },
  amicus_fanout: {
    kind: 'fanout', base: { bench: ['a/b', 'c/d'] }, paramMap: FANOUT_PACK_PARAM_MAP, forwarded: { maxCost: 'number', template: 'string' },
    call: (name) => handlers.amicus_fanout({ prompt: 'p', pack: name }, tmp, null),
  },
  amicus_council_run: {
    kind: 'council', base: { bench: ['a/b', 'c/d'] }, paramMap: COUNCIL_PACK_PARAM_MAP, forwarded: {},
    call: (name) => handlers.amicus_council_run({ briefingFile: path.join(tmp, 'briefing.md'), pack: name }, tmp, null),
  },
};

/** Where a pack holds the value for a CLI arg key (`pack-resolve.js :: applyPackToArgs`). */
const TOP_LEVEL = { models: ['bench'], council: ['bench'], template: ['briefing', 'template'], chair: ['chair'], critic: ['critic'], lenses: ['lenses'], model: ['model'] };
const camel = (k) => k.replace(/-([a-z])/g, (m, c) => c.toUpperCase());
const placeOf = (argKey) => TOP_LEVEL[argKey] || ['options', camel(argKey)];
const argKeyOf = (entry) => (typeof entry === 'string' ? entry : entry.argKey);

/** The base type name of a zod 4 schema under optional/default/nullable. */
function baseType(s) {
  let t = s;
  while (t && t._zod && ['optional', 'default', 'nullable'].includes(t._zod.def.type)) { t = t._zod.def.innerType; }
  return t && t._zod ? t._zod.def.type : null;
}

/** A marker a refusal must never repeat. */
const MARK = 'zqmarker';
/**
 * Hostile values per schema type that a pack FILE can hold (rows name them by index only): wrong
 * types, negative numbers, out-of-vocabulary strings. A JSON null is "not set" (the merge skips it),
 * and NaN or an object with valueOf cannot be written to a pack file: those meet the check directly
 * in the last test of this file.
 */
const HOSTILE = {
  boolean: ['false', '0', '', 'no', [], {}, -1, MARK],
  number: ['5', -5, -0.5, MARK, true],
  string: [['x'], ['review'], -1, true],
  enum: [['x'], ['review'], MARK, -1],
  array: [5, {}, -1, MARK],
};

/**
 * [tool, argument, pack place, type] for every argument a pack can fill, from the live schema; the
 * one map key outside a schema (council's `template`) and the forwarded keys are typed as the pack
 * schema types them.
 */
function packArguments() {
  const out = [];
  for (const tool of getTools().filter((t) => t.inputSchema && t.inputSchema.pack)) {
    const spec = TOOLS[tool.name];
    if (!spec) { out.push([tool.name, null, null, 'no entry in TOOLS']); continue; }
    for (const [mcpKey, entry] of Object.entries(spec.paramMap)) {
      const rule = tool.inputSchema[mcpKey];
      const type = rule ? baseType(rule) : (mcpKey === 'template' ? 'string' : 'no rule');
      out.push([tool.name, mcpKey, placeOf(argKeyOf(entry)), type]);
    }
    for (const [key, type] of Object.entries(spec.forwarded)) {
      out.push([tool.name, key, placeOf(key === 'maxCost' ? 'max-cost' : key), type]);
    }
  }
  return out;
}

function packWith(spec, place, value) {
  const pack = { ...PACK, ...spec.base, kind: spec.kind, options: {}, briefing: {} };
  if (place.length === 1) { pack[place[0]] = value; } else { pack[place[0]] = { ...pack[place[0]], [place[1]]: value }; }
  return pack;
}

/**
 * The layers after the pack check that refuse a pack value of the right type but the wrong range
 * or vocabulary: pack validation, the forwarded max-cost check, the child argv rule, and the
 * start and council handlers' own positive-number checks (start's names the number it got: a
 * number, never text).
 */
const LATER_LAYERS = [/failed validation: /, /sets options\.maxCost \(for max-cost\)/, /refused before start: /, /must be a positive number/, /each item: |it must be a list/];

async function run(tool, pack) {
  mockSpawns.length = 0;
  mockEngineStarts = 0;
  const name = `types-${TOOLS[tool].kind}`;
  store().writePack({ ...pack, name });
  const before = treeOf(tmp);
  const res = await TOOLS[tool].call(name);
  return { res, spawns: mockSpawns.slice(), engineStarts: mockEngineStarts, wrote: treeOf(tmp).filter((p) => !before.includes(p)) };
}

test('every argument a pack can fill has a pack place and a type with hostile values', () => {
  const rows = packArguments();
  expect(rows.map((r) => r[0]).filter((t, i, a) => a.indexOf(t) === i).sort()).toEqual(Object.keys(TOOLS).sort());
  expect(rows.filter(([, , , type]) => !HOSTILE[type]).map(([t, k, , type]) => `${t} ${k}: ${type}`)).toEqual([]);
});

test.each(Object.keys(TOOLS))('%s: a pack value of the wrong type is refused before anything starts or is written, naming the field', async (toolName) => {
  const problems = [];
  for (const [tool, mcpKey, place, type] of packArguments().filter((r) => r[0] === toolName)) {
    for (const [i, value] of HOSTILE[type].entries()) {
      const label = `${mcpKey} (${place.join('.')}) row ${i}`;
      const { res, spawns, engineStarts, wrote } = await run(tool, packWith(TOOLS[tool], place, value));
      if (!res || !res.isError) { problems.push(`${label}: not refused`); continue; }
      if (spawns.length || engineStarts) { problems.push(`${label}: something started`); }
      if (wrote.length) { problems.push(`${label}: wrote ${wrote.length} path(s)`); }
      const text = res.content.map((c) => c.text).join('\n');
      if (text.toLowerCase().includes(MARK)) { problems.push(`${label}: the refusal repeats the value`); }
      if (text.includes("which does not meet that argument's rule")) {
        // The pack check: it names the pack field AND the argument, exactly.
        if (!text.includes(`sets ${place.join('.')} (for ${mcpKey})`)) { problems.push(`${label}: the refusal does not name both the pack field and the argument`); }
      } else if (!LATER_LAYERS.some((re) => re.test(text)) || (!text.includes(mcpKey) && !text.includes(place[place.length - 1]))) {
        problems.push(`${label}: refused by an unexpected layer, or without naming the argument or the field`);
      }
    }
  }
  expect(problems).toEqual([]);
}, LONG);

test('the refusal of a wrongly typed pack value never repeats the value', async () => {
  const SENTINEL = 'Zq7sentinel';
  const problems = [];
  let judged = 0;
  for (const [tool, mcpKey, place, type] of packArguments()) {
    const value = type === 'boolean' || type === 'number' ? SENTINEL : [SENTINEL];
    const { res } = await run(tool, packWith(TOOLS[tool], place, value));
    const text = res && res.content ? res.content[0].text : '';
    if (!text.includes("does not meet that argument's rule")) {
      // Only a list or text value can be refused earlier, by pack validation (bench, model, critic, lenses, thinking, template).
      if (type === 'boolean' || type === 'number') { problems.push(`${tool} ${mcpKey}: not judged by the schema check`); }
      continue;
    }
    judged += 1;
    if (text.includes(SENTINEL)) { problems.push(`${tool} ${mcpKey}: the refusal repeats the value`); }
  }
  expect(problems).toEqual([]);
  expect(judged).toBeGreaterThanOrEqual(20);
}, LONG);

test('a solo pack\'s noUi: "false" is refused, and neither path starts', async () => {
  const { res, spawns, engineStarts, wrote } = await run('amicus_start', packWith(TOOLS.amicus_start, ['options', 'noUi'], 'false'));
  expect(res.isError).toBe(true);
  expect(res.content[0].text).toContain('noUi');
  expect(spawns).toEqual([]);
  expect(engineStarts).toBe(0);
  expect(wrote).toEqual([]);
});

test('a council pack\'s debate: "false" is refused; no child, so no debate stage', async () => {
  const { res, spawns, wrote } = await run('amicus_council_run', packWith(TOOLS.amicus_council_run, ['options', 'debate'], 'false'));
  expect(res.isError).toBe(true);
  expect(res.content[0].text).toContain('debate');
  expect(spawns).toEqual([]);
  expect(wrote).toEqual([]);
});

test('a template a pack supplies as a list is refused on every tool that takes a pack', async () => {
  // A template that renders with nothing but the prompt, so only the value's type is at issue.
  const dir = require('../src/template/store').templatesDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'plain.md'), '{{prompt}}');
  for (const tool of Object.keys(TOOLS)) {
    const { res, spawns } = await run(tool, packWith(TOOLS[tool], ['briefing', 'template'], ['plain']));
    expect([tool, res.isError, spawns.length]).toEqual([tool, true, 0]);
    expect(res.content[0].text).toContain('template');
  }
});

test('the merge keeps a non-boolean as it is for an inverted entry, so the schema sees it', () => {
  const merged = (noContext) => {
    store().writePack({ ...PACK, name: 'invert-merge', kind: 'fanout', bench: ['a/b', 'c/d'], options: { noContext } });
    const input = {};
    applyPackToMcpInput({ packRef: 'invert-merge', expectedKind: 'fanout', input, paramMap: FANOUT_PACK_PARAM_MAP });
    return input.includeContext;
  };
  expect(merged(true)).toBe(false);
  expect(merged(false)).toBe(true);
  expect(merged('false')).toBe('false');
});

test('a key a pack could fill with no rule in the schema is refused, not passed', () => {
  const { packInputError } = require('../src/mcp-pack-check');
  const pe = packInputError('amicus_start', { unruled: true }, { paramMap: { unruled: 'unruled' }, packName: 'p1' });
  expect(pe).toContain('options.unruled (for unruled)');
  expect(packInputError('amicus_start', { noUi: true }, { paramMap: SOLO_PACK_PARAM_MAP, packName: 'p1' })).toBeNull();
});

// GREEN at base (preservation).
test('typed values from a pack work as before: noUi, noContext, debate, maxCost and template', async () => {
  const solo = await run('amicus_start', { ...PACK, kind: 'solo', model: 'a/b', options: { noUi: true, noContext: true } });
  expect(solo.res.isError).toBeFalsy();
  expect(solo.engineStarts).toBe(1); // headless: the shared path was tried (refused here), then the child
  expect(solo.spawns[0]).toEqual(expect.arrayContaining(['--no-ui', '--no-context']));
  const council = await run('amicus_council_run', { ...PACK, kind: 'council', bench: ['a/b', 'c/d'], options: { debate: true, maxCost: 2 } });
  expect(council.res.isError).toBeFalsy();
  expect(council.spawns[0]).toEqual(expect.arrayContaining(['--debate', '--max-cost=2']));
  const fanout = await run('amicus_fanout', { ...PACK, kind: 'fanout', bench: ['a/b', 'c/d'], options: { maxCost: 3, noContext: false } });
  expect(fanout.res.isError).toBeFalsy();
  expect(fanout.spawns[0]).toContain('--max-cost=3');
  expect(fanout.spawns[0]).not.toContain('--no-context');
});

test('NaN, null and an object with valueOf meet every pack-fillable argument\'s rule directly, refused by name only', () => {
  const { packInputError } = require('../src/mcp-pack-check');
  const values = [Number.NaN, null, { valueOf: () => 7, toString: () => MARK }];
  const problems = [];
  for (const [tool, mcpKey, place] of packArguments()) {
    const spec = TOOLS[tool];
    const forwarded = Object.prototype.hasOwnProperty.call(spec.forwarded, mcpKey);
    for (const [i, value] of values.entries()) {
      const pe = forwarded
        ? packInputError(tool, {}, { paramMap: {}, forward: { [mcpKey]: value }, packName: 'p1' })
        : packInputError(tool, { [mcpKey]: value }, { paramMap: { [mcpKey]: spec.paramMap[mcpKey] }, packName: 'p1' });
      if (!pe) { problems.push(`${tool} ${mcpKey} row ${i}: not refused`); continue; }
      if (!pe.includes(`sets ${place.join('.')} (for ${mcpKey})`)) { problems.push(`${tool} ${mcpKey} row ${i}: names not both field and argument`); }
      if (pe.includes(MARK)) { problems.push(`${tool} ${mcpKey} row ${i}: repeats the value`); }
    }
  }
  expect(problems).toEqual([]);
});
