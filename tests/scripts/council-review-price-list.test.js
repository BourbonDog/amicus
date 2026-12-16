// tests/scripts/council-review-price-list.test.js
'use strict';

/**
 * Council Review CI (amicus 4.22.0 onward): a COLD engine prices every model its bundled list lacks at $0.
 *
 * The engine (opencode-ai 1.18.15, core/models-dev.ts) builds each directory's model list ONCE, from
 * `<XDG_CACHE_HOME or ~/.cache>/opencode/models.json` when that file exists, else from the list bundled into
 * the binary, while its own download of https://models.opencode.ai/api.json runs in the background. A runner
 * starts with no file, and since 4.22.0 prepared the engine's folder before the start, the first seat's
 * request came before the download landed: council run 49624922616 recorded cost `unknown` for 8 of 9 legs
 * (every seat and judge; only the chair, a model the bundled list has, was priced), so the run exited 2 and
 * the $4 ceiling bounded known spend only. Measured locally (keyless, 1.18.15): cold = $0 on the four bench
 * seats; the same list written before the start, at any age, prices all five; the engine's own file is
 * byte-identical to a plain fetch of the same URL.
 *
 * The step "Warm the engine's price list" writes that file before the council's engine starts. Its program
 * is harvested from the workflow and EXECUTED here in a vm, with `fetch` and the alias lookup stubbed and the
 * file system real (a temp cache folder), the discipline of council-review-preflight-map.test.js.
 * tests/probe-price-list-canary.integration.test.js runs the same harvested program against the REAL engine.
 *
 * Named mutants (each turns the named tests red; red sets measured 2026-12-15 on the step as committed):
 *   CACHEHOMEQQ — `env.XDG_CACHE_HOME ||` to `env.XDG_CACHE_HOME ??` → "an empty XDG_CACHE_HOME falls back to the home folder".
 *     (Run it in a scratch folder: under it an empty XDG_CACHE_HOME writes `opencode/models.json` relative to the cwd.)
 *   NOOPTOUT — make the opt-out list `[]` → "each engine opt-out leaves the file alone and fetches nothing".
 *   NOSHAPECHECK — delete the `if (!openrouter || …) { notWarmed(…); return; }` line → "a list without openrouter models is not written".
 *   NOTMP — write straight to `file` instead of `tmp` → "the file appears whole: a failed rename leaves no part file and the
 *     old list", and the five tests that read the file or the bench lines after a successful write.
 *   ZEROPRICED — `isPriced` returns `!!c` → "a seat the list prices at $0 is named before any spend".
 *   ONELINE — make oneLine `String((err && err.message) || err)` → "a failure is one warning line that cannot start a workflow command".
 *   HASHBRACKET — drop `.split('##[').join('# #[')` in oneLine → the same test.
 *   SEATRAW — build the bench lines' `name` from `seat` and `id` without oneLine → "a seat name cannot start a workflow
 *     command or forge a line of its own" (measured 2026-12-16).
 *   SOURCEURL — make SOURCE `https://models.dev/api.json` → "writes the fetched list byte for byte … from the engine's own source"
 *     and "a failed fetch, an HTTP error and a non-JSON body …".
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const yaml = require('js-yaml');

const ROOT = path.join(__dirname, '..', '..');
const WF = path.join(ROOT, '.github', 'workflows', 'council-review.yml');
const REPO_MAP = JSON.parse(fs.readFileSync(path.join(ROOT, '.github', 'amicus-ci-aliases.json'), 'utf-8'));
const config = require('../../src/utils/config');
const yml = () => fs.readFileSync(WF, 'utf-8');
const FAKE_ROOT = path.join(path.sep, 'fake', 'global', 'root');
const STEP = "Warm the engine's price list (a cold engine prices new models at $0)";
const SOURCE = 'https://models.opencode.ai/api.json';

/** Slice a heredoc out of the YAML and dedent it exactly as the block scalar does. */
function harvest(opener, tag) {
  const y = yml();
  const open = y.indexOf(opener);
  if (open < 0) { throw new Error(`${opener} not found in council-review.yml`); }
  return y.slice(y.indexOf('\n', open) + 1, y.indexOf(`\n          ${tag}\n`, open))
    .split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n');
}
const program = () => harvest("cat > warm-price-list.js <<'WARM'", 'WARM');

/** A Response-shaped stub. */
const reply = (text, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => text });
const row = (input, output) => ({ id: 'x', name: 'x', release_date: '2026-01-01', attachment: false, reasoning: true, temperature: true,
  tool_call: true, cost: { input, output, cache_read: input / 10 }, limit: { context: 1048576, output: 65536 } });
/** A list pricing every model the repo's map binds, plus a non-ASCII name (the bytes must survive). */
function list({ omit = [], zero = [] } = {}) {
  const models = {};
  for (const id of Object.values(REPO_MAP.aliases)) {
    const m = id.replace(/^openrouter\//, '');
    if (omit.includes(m)) { continue; }
    models[m] = zero.includes(m) ? row(0, 0) : row(1.5, 7.5);
  }
  return { openrouter: { id: 'openrouter', name: 'OpenRouter — ünïcode', env: ['OPENROUTER_API_KEY'], models },
    anthropic: { id: 'anthropic', name: 'Anthropic', env: [], models: {} } };
}

/**
 * Run the harvested program. `env` is the step's environment; the cache folder lives in a temp dir.
 * @returns {Promise<{logs: string[], calls: object[], exits: number[], execs: number, dir: string, file: (p?: string) => string}>}
 */
async function warm({ env = {}, fetchImpl, map = REPO_MAP, home, fsImpl = fs, osImpl } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-price-list-'));
  const cfgDir = path.join(dir, 'cfg');
  fs.mkdirSync(cfgDir);
  if (map) { fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify(map)); }
  const out = { logs: [], calls: [], exits: [], execs: 0, dir };
  const prev = process.env.AMICUS_CONFIG_DIR;
  process.env.AMICUS_CONFIG_DIR = cfgDir; // the real config.js reads the real process.env
  const req = (id) => {
    if (id === 'fs') { return fsImpl; }
    if (id === 'path') { return path; }
    if (id === 'os') { return osImpl || { homedir: () => home || path.join(dir, 'home') }; }
    if (id === 'child_process') { return { execSync: () => { out.execs++; return `${FAKE_ROOT}\n`; } }; }
    if (id === path.join(FAKE_ROOT, 'amicus', 'src', 'utils', 'config.js')) { return config; }
    throw new Error(`unexpected require ${id}`);
  };
  const fetchStub = async (url, opts) => {
    out.calls.push({ url, hasSignal: !!(opts && opts.signal) });
    return (fetchImpl || (async () => reply(JSON.stringify(list()))))(url, opts);
  };
  const ctx = vm.createContext({
    require: req, fetch: fetchStub, AbortSignal, Buffer,
    console: { log: (m) => out.logs.push(String(m)), error: (m) => out.logs.push(String(m)) },
    process: { env: { MODELS: 'glm,gemini-hydrogen,gpt,deepseek', CHAIR: 'gemini-pro', XDG_CACHE_HOME: path.join(dir, 'cache'), ...env },
      pid: 4242, exit: (c) => out.exits.push(c) },
  });
  try {
    await new vm.Script(program()).runInContext(ctx);
  } finally {
    if (prev === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = prev; }
  }
  out.file = (base = path.join(dir, 'cache')) => path.join(base, 'opencode', 'models.json');
  return out;
}
const warnings = (r) => r.logs.filter((l) => l.startsWith('::warning::'));
const cleanup = (r) => fs.rmSync(r.dir, { recursive: true, force: true });

describe("council-review.yml — the engine's price list is on disk before the council's engine starts", () => {
  test('writes the fetched list byte for byte where the engine reads it, from the engine\'s own source', async () => {
    const text = JSON.stringify(list(), null, 1);
    const r = await warm({ fetchImpl: async () => reply(text) });
    try {
      expect(r.calls).toEqual([{ url: SOURCE, hasSignal: true }]);
      expect(fs.readFileSync(r.file()).equals(Buffer.from(text, 'utf8'))).toBe(true);
      expect(fs.readdirSync(path.dirname(r.file()))).toEqual(['models.json']);
      expect(r.logs[0]).toBe(`price list: ${Buffer.byteLength(text)} bytes, 2 providers, written to ${r.file()}`);
      expect(warnings(r)).toEqual([]);
      expect(r.exits).toEqual([]);
    } finally { cleanup(r); }
  });

  test('without XDG_CACHE_HOME the file goes under the home folder, as the engine\'s own path does', async () => {
    const r = await warm({ env: { XDG_CACHE_HOME: undefined } });
    try {
      expect(fs.existsSync(r.file(path.join(r.dir, 'home', '.cache')))).toBe(true);
    } finally { cleanup(r); }
  });

  test('an empty XDG_CACHE_HOME falls back to the home folder (the engine reads it with ||)', async () => {
    const r = await warm({ env: { XDG_CACHE_HOME: '' } });
    try {
      expect(fs.existsSync(r.file(path.join(r.dir, 'home', '.cache')))).toBe(true);
    } finally { cleanup(r); }
  });

  test('each engine opt-out leaves the file alone and fetches nothing', async () => {
    for (const name of ['OPENCODE_MODELS_URL', 'OPENCODE_MODELS_PATH', 'OPENCODE_DISABLE_MODELS_FETCH']) {
      const r = await warm({ env: { [name]: name === 'OPENCODE_DISABLE_MODELS_FETCH' ? '1' : 'https://example.invalid' } });
      try {
        expect(r.calls).toEqual([]);
        expect(fs.existsSync(r.file())).toBe(false);
        expect(r.logs).toEqual([`price list: not warmed, ${name} is set (the engine reads another list, or fetches none)`]);
      } finally { cleanup(r); }
    }
  });

  test('a failed fetch, an HTTP error and a non-JSON body each warn once, write nothing and keep an older list', async () => {
    const cases = [
      [async () => { throw new Error('getaddrinfo ENOTFOUND models.opencode.ai'); }, `the fetch of ${SOURCE} failed: getaddrinfo ENOTFOUND models.opencode.ai`],
      [async () => reply('busy', 503), `the fetch of ${SOURCE} failed: HTTP 503`],
      [async () => reply('<html>not json</html>'), 'the response is not JSON'],
    ];
    for (const [fetchImpl, why] of cases) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-price-list-old-'));
      try {
        const old = path.join(dir, 'opencode', 'models.json');
        fs.mkdirSync(path.dirname(old), { recursive: true });
        fs.writeFileSync(old, '{"old":true}');
        const r = await warm({ fetchImpl, env: { XDG_CACHE_HOME: dir } });
        try {
          expect(warnings(r)).toEqual([`::warning::the engine's price list was not warmed (${why}). A cold engine prices a model `
            + 'its bundled list lacks at $0, which amicus records as cost unknown (a run with a --max-cost ceiling then exits 2).']);
          expect(fs.readFileSync(old, 'utf8')).toBe('{"old":true}');
          expect(r.exits).toEqual([]);
        } finally { cleanup(r); }
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
  });

  test('a list without openrouter models is not written: the engine would read it in place of its bundled list', async () => {
    for (const body of ['{}', '[]', 'null', '{"openrouter":{"models":{}}}', '{"openrouter":{"models":[]}}', '{"openai":{"models":{"gpt":{}}}}']) {
      const r = await warm({ fetchImpl: async () => reply(body) });
      try {
        expect(fs.existsSync(r.file())).toBe(false);
        expect(warnings(r)).toHaveLength(1);
        expect(warnings(r)[0]).toContain('(the response lists no openrouter models)');
      } finally { cleanup(r); }
    }
  });

  test('the file appears whole: a failed rename leaves no part file and the old list', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-price-list-rename-'));
    try {
      const old = path.join(dir, 'opencode', 'models.json');
      fs.mkdirSync(path.dirname(old), { recursive: true });
      fs.writeFileSync(old, '{"old":true}');
      const fsImpl = { ...fs, renameSync: () => { const e = new Error('EXDEV: cross-device link not permitted'); e.code = 'EXDEV'; throw e; } };
      const r = await warm({ env: { XDG_CACHE_HOME: dir }, fsImpl });
      try {
        expect(fs.readdirSync(path.dirname(old))).toEqual(['models.json']);
        expect(fs.readFileSync(old, 'utf8')).toBe('{"old":true}');
        expect(warnings(r)[0]).toContain(`(it could not be written to ${old}: EXDEV: cross-device link not permitted)`);
      } finally { cleanup(r); }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('every bench seat is named with its price, resolved as the pre-flight resolves it', async () => {
    const r = await warm();
    try {
      const seats = ['glm', 'gemini-hydrogen', 'gpt', 'deepseek', 'gemini-pro'];
      expect(r.logs.slice(1)).toEqual(seats.map((s) => `  ${s} -> ${REPO_MAP.aliases[s]}: $1.5 in / $7.5 out per million tokens`));
      expect(r.execs).toBe(1);
    } finally { cleanup(r); }
  });

  test('a seat the list does not price is named before any spend', async () => {
    const r = await warm({ fetchImpl: async () => reply(JSON.stringify(list({ omit: ['google/gemini-4-hydrogen'] }))) });
    try {
      expect(warnings(r)).toEqual(['::warning::gemini-hydrogen -> openrouter/google/gemini-4-hydrogen has no price in the '
        + "engine's list: its legs will record cost unknown"]);
      expect(fs.existsSync(r.file())).toBe(true);
    } finally { cleanup(r); }
  });

  test('a seat the list prices at $0 is named before any spend', async () => {
    const r = await warm({ fetchImpl: async () => reply(JSON.stringify(list({ zero: ['z-ai/glm-5.3'] }))) });
    try {
      expect(warnings(r)).toEqual(['::warning::glm -> openrouter/z-ai/glm-5.3 has no price in the '
        + "engine's list: its legs will record cost unknown"]);
    } finally { cleanup(r); }
  });

  test('full model ids need no alias lookup; an alias that resolves nowhere is named, not thrown', async () => {
    const full = await warm({ env: { MODELS: 'openrouter/z-ai/glm-5.3', CHAIR: 'openrouter/google/gemini-3.1-pro-preview' } });
    try {
      expect(full.execs).toBe(0);
      expect(warnings(full)).toEqual([]);
      expect(full.logs.slice(1)).toEqual([
        '  openrouter/z-ai/glm-5.3 -> openrouter/z-ai/glm-5.3: $1.5 in / $7.5 out per million tokens',
        '  openrouter/google/gemini-3.1-pro-preview -> openrouter/google/gemini-3.1-pro-preview: $1.5 in / $7.5 out per million tokens',
      ]);
    } finally { cleanup(full); }
    const unknown = await warm({ env: { MODELS: 'nosuch', CHAIR: '' } });
    try {
      expect(warnings(unknown)).toEqual(["::warning::nosuch -> (no model) has no price in the engine's list: its legs will record cost unknown"]);
      expect(fs.existsSync(unknown.file())).toBe(true);
    } finally { cleanup(unknown); }
  });

  test('a failure is one warning line that cannot start a workflow command', async () => {
    const r = await warm({ fetchImpl: async () => { throw new Error('boom\n::error::injected\r\n##[group]x'); } });
    try {
      expect(r.logs).toHaveLength(1);
      expect(r.logs[0].split(/\r?\n|\r/)).toHaveLength(1);
      // Mid-line `::` is inert (a command must start the line); the runner's older `##[` form is found mid-line.
      expect(r.logs[0]).toContain('failed: boom ::error::injected # #[group]x)');
      expect(r.logs[0]).not.toContain('##[');
    } finally { cleanup(r); }
  });

  // Release round 4.23.0, C5: the bench lines carry seat names from the models and chair inputs.
  test('a seat name cannot start a workflow command or forge a line of its own', async () => {
    const r = await warm({ env: { MODELS: 'openrouter/no/such\n::error::forged\r##[group]x', CHAIR: '' } });
    try {
      const physical = r.logs.flatMap((l) => l.split(/\r?\n|\r/));
      expect(physical).toHaveLength(r.logs.length);
      expect(physical.filter((l) => l.startsWith('::error::'))).toEqual([]);
      expect(physical.join('\n')).not.toContain('##[');
      expect(warnings(r)).toEqual(["::warning::openrouter/no/such ::error::forged # #[group]x -> openrouter/no/such ::error::forged # #[group]x has no price in the engine's list: its legs will record cost unknown"]);
    } finally { cleanup(r); }
  });

  test('the step sits right before the council run, behind the gate, and runs the harvested program', () => {
    const steps = yaml.load(yml()).jobs.council.steps;
    const names = steps.map((s) => s.name);
    const at = names.indexOf(STEP);
    expect(at).toBeGreaterThan(names.indexOf('Pre-flight the bench (prints every binding; fails before any spend)'));
    expect(names[at + 1]).toBe('Run the adjudicated council (amicus council run, headless)');
    expect(steps[at].if).toBe("steps.gate.outputs.available == 'true'");
    expect(steps[at].run).toContain("cat > warm-price-list.js <<'WARM'");
    expect(steps[at].run.trim().endsWith('node warm-price-list.js')).toBe(true);
    expect(steps[at]['continue-on-error']).toBeUndefined(); // it cannot fail: the program warns and exits 0
  });

  test('the program never ends the job: a throw outside every expected path is one warning too', async () => {
    const osImpl = { homedir: () => { throw new TypeError('no home folder'); } };
    const r = await warm({ env: { XDG_CACHE_HOME: undefined }, osImpl });
    try {
      expect(r.exits).toEqual([]);
      expect(r.calls).toEqual([]);
      expect(warnings(r)).toEqual([expect.stringContaining("::warning::the engine's price list was not warmed (an unexpected error: no home folder).")]);
    } finally { cleanup(r); }
  });
});
