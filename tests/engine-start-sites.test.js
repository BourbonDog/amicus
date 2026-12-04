// tests/engine-start-sites.test.js
'use strict';

/**
 * Two conventions the project-config trust lane rests on, turned into checks over source text
 * (comments stripped; nothing is run):
 *
 * 1. ONE site creates an engine server. The SDK's server-create function is called in exactly one
 *    place in src/, bin/ and electron/: src/opencode-client.js :: startServer (line 851 when this
 *    test was written), inside withProjectConfigFlag, so every engine amicus starts gets the
 *    project-config decision. No other file may name the SDK's create functions or import the SDK.
 *
 * 2. The commands that accept --trust-project-config (project-config-trust-cli.js :: startsEngine)
 *    against the code that starts engines. This is NOT a call graph: it compares two written tables.
 *    CALLERS lists every src/ module whose code calls an engine-start entry point, each with the
 *    command it serves; the scan fails when a module starts or stops calling one, so a new
 *    engine-starting path must be classified here. COMMANDS classifies every command bin/amicus.js
 *    dispatches; the scan fails when bin gains a command not classified, and each row is checked
 *    against startsEngine. That a module serves the named command is the table's word, checked by
 *    review, not by this test.
 */
const fs = require('fs');
const path = require('path');
const { startsEngine } = require('../src/utils/project-config-trust-cli');

const ROOT = path.join(__dirname, '..');

function jsFilesUnder(dir) {
  if (!fs.existsSync(dir)) { return []; }
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { return e.name === 'node_modules' ? [] : jsFilesUnder(p); }
    return e.isFile() && e.name.endsWith('.js') ? [p] : [];
  });
}

/** Source text with block and line comments removed (approximate; strings keep their text). */
function code(file) {
  return fs.readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const SHIPPED = ['src', 'bin', 'electron'].flatMap((d) => jsFilesUnder(path.join(ROOT, d)));

describe('one engine-create site', () => {
  const SANCTIONED = 'src/opencode-client.js';

  it('no file other than src/opencode-client.js names the SDK create functions or imports the SDK', () => {
    const hits = [];
    for (const f of SHIPPED) {
      if (rel(f) === SANCTIONED) { continue; }
      const c = code(f);
      if (/createOpencode(Server|Tui)/.test(c)) { hits.push(`${rel(f)}: createOpencode*`); }
      if (/['"`]@opencode-ai\/sdk/.test(c)) { hits.push(`${rel(f)}: @opencode-ai/sdk`); }
      if (/spawn(Sync)?\(\s*['"`]opencode(\.exe)?['"`]/.test(c)) { hits.push(`${rel(f)}: spawn('opencode')`); }
    }
    expect(hits).toEqual([]);
  });

  it('src/opencode-client.js calls it exactly once, inside startServer, inside withProjectConfigFlag', () => {
    const c = code(path.join(ROOT, SANCTIONED));
    const calls = [...c.matchAll(/(?<![\w.$])createOpencodeServer\s*\(/g)];
    expect(calls).toHaveLength(1);
    const before = c.slice(0, calls[0].index);
    const fnStart = before.lastIndexOf('async function ');
    expect(before.slice(fnStart, fnStart + 'async function startServer('.length)).toBe('async function startServer(');
    const stmt = before.slice(before.lastIndexOf(';'));
    expect(stmt).toMatch(/withProjectConfigFlag\(/);
  });
});

describe('the commands that accept the flag against the code that starts engines', () => {
  // A call (`name(`, not a declaration) or a property reference (`.name`, which is how council
  // passes the start function along) of an engine-start entry point.
  const NAMES = 'runHeadless|runInteractive|runFanout|runCouncil|startServer|startOpenCodeServer|ensureServer|acquireRunServer|probeStoredAliases';
  const ENTRY = new RegExp(`(?<!function\\s+)(?<![\\w$.])(?:${NAMES})\\s*\\(|\\.(?:${NAMES})\\b`);

  // Every src/ module whose code calls an engine-start entry point, and what it serves.
  const CALLERS = {
    'src/headless.js': 'start, continue, resume, fanout legs (startServer)',
    'src/sidecar/session-utils.js': 'every non-headless start (startServer)',
    'src/sidecar/start.js': 'start',
    'src/sidecar/continue.js': 'continue',
    'src/sidecar/resume.js': 'resume',
    'src/sidecar/interactive.js': 'start / continue / resume with the GUI',
    'src/sidecar/fanout.js': 'fanout, and council run per-wave fallback',
    'src/sidecar/fanout-leg.js': 'fanout',
    'src/cli-handlers-fanout.js': 'fanout',
    'src/cli-handlers-council-run.js': 'council run',
    'src/council/run.js': 'council run',
    'src/council/run-server.js': 'council run',
    'src/council/run-launch.js': 'council run (each wave through runFanout)',
    'src/sidecar/fanout-retry.js': 'fanout retries (runFanout)',
    'src/sidecar/models.js': 'models --check --live',
    'src/sidecar/models-probe.js': 'models --check --live',
    'src/utils/shared-server.js': 'the MCP server (never honours the flag)',
    'src/mcp-server.js': 'the MCP server (never honours the flag)',
  };

  it('the modules that call an engine-start entry point are exactly the classified ones', () => {
    const found = jsFilesUnder(path.join(ROOT, 'src')).filter((f) => ENTRY.test(code(f))).map(rel).sort();
    expect(found).toEqual(Object.keys(CALLERS).sort());
  });

  // Every command bin/amicus.js dispatches: does it start an engine for a project from the CLI?
  const LIVE = { check: true, live: true };
  const COMMANDS = {
    start: [{ _: ['start'] }, true],
    fanout: [{ _: ['fanout'] }, true],
    resume: [{ _: ['resume'] }, true],
    continue: [{ _: ['continue'] }, true],
    council: [{ _: ['council', 'run'] }, true],
    models: [{ _: ['models'], ...LIVE }, true],
    mcp: [{ _: ['mcp'] }, false], // starts engines, but the MCP server never honours the flag
    list: [{ _: ['list'] }, false],
    status: [{ _: ['status'] }, false],
    read: [{ _: ['read'] }, false],
    aliases: [{ _: ['aliases'] }, false],
    doctor: [{ _: ['doctor'] }, false],
    init: [{ _: ['init'] }, false],
    spend: [{ _: ['spend'] }, false],
    watch: [{ _: ['watch'] }, false],
    provider: [{ _: ['provider'] }, false],
    setup: [{ _: ['setup'] }, false],
    key: [{ _: ['key'] }, false],
    abort: [{ _: ['abort'] }, false],
    update: [{ _: ['update'] }, false],
    template: [{ _: ['template'] }, false],
    pack: [{ _: ['pack'] }, false],
  };

  it('every command bin/amicus.js dispatches is classified', () => {
    const bin = code(path.join(ROOT, 'bin', 'amicus.js'));
    const dispatched = [...bin.matchAll(/case '([a-z-]+)':/g)].map((m) => m[1]).sort();
    expect(dispatched).toEqual(Object.keys(COMMANDS).sort());
  });

  it.each(Object.entries(COMMANDS))('%s: startsEngine agrees with the table', (_name, [args, expected]) => {
    expect(startsEngine(args)).toBe(expected);
  });

  it('council and models start an engine only for `council run` and `models --check --live`', () => {
    expect(startsEngine({ _: ['council', 'tally'] })).toBe(false);
    expect(startsEngine({ _: ['models'] })).toBe(false);
  });
});
