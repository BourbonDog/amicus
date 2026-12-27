'use strict';

/**
 * config.json holds the user's aliases, default, councils, providers and routing
 * in one document, and every writer is load -> change -> saveConfig. Two ways
 * that lost data:
 *
 *  - WIPE: `loadConfig` answers null for ANY error, so one failed read (EBUSY from
 *    an antivirus or sync client, EPERM) made `loadConfig() || {}` save a
 *    near-empty file over the real one. Writers load through
 *    `loadConfigForWrite`, which throws instead.
 *  - LOST UPDATE: the readline wizard loaded before a prompt and saved that old
 *    copy after it, reverting anything saved in between.
 *
 * The sweep below fails exactly ONE read at a time, whichever it is, because a
 * passing error is what defeats the second read inside saveConfig.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const mockHandlers = {};
jest.mock('electron', () => ({
  ipcMain: { handle: (channel, fn) => { mockHandlers[channel] = fn; } },
  BrowserWindow: { fromWebContents: jest.fn() },
}), { virtual: true });
jest.mock('../src/utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
const mockCatalog = [
  { id: 'openrouter/google/gemini-9.9-flash', name: 'Gemini 9.9 Flash' },
  { id: 'google/gemini-9.9-flash', name: 'Gemini 9.9 Flash' },
];
jest.mock('../src/utils/model-catalog', () => ({
  DEFAULT_MAX_AGE_MS: 24 * 60 * 60 * 1000,
  getCatalog: jest.fn(async () => mockCatalog),
  getCatalogInfo: jest.fn(async () => ({ models: mockCatalog, providerFailures: [] })),
  refreshCatalog: jest.fn(async () => []),
  readCache: jest.fn(() => null),
}));
jest.mock('../src/utils/quick-picks', () => ({
  ...jest.requireActual('../src/utils/quick-picks'),
  resolveQuickPicks: jest.fn(() => ([
    { alias: 'gemini', label: 'Gemini', blurb: 'fast', vendorPath: 'google', source: 'live',
      routes: { openrouter: 'openrouter/google/gemini-9.9-flash' } },
  ])),
}));
jest.mock('../src/utils/local-probe', () => ({
  probeLocalProvider: jest.fn(async () => ({ status: 'unreachable', models: [] })),
  listLocalModels: jest.fn(async () => []),
}));
jest.mock('../src/cli-handlers-doctor', () => ({ runDoctorChecks: jest.fn(async () => []) }));
jest.mock('../src/sidecar/setup-window', () => ({ launchSetupWindow: jest.fn() }));
let mockAnswer = () => '';
const mockCreateInterface = jest.fn(() => ({
  question: (q, cb) => cb(mockAnswer(q)),
  close: jest.fn(),
}));
jest.mock('readline', () => ({ createInterface: (...a) => mockCreateInterface(...a) }));

const config = require('../src/utils/config');
const setup = require('../src/sidecar/setup');
const store = require('../src/utils/alias-store');

const LAB = { type: 'openai-compatible', baseURL: 'http://127.0.0.1:8000/v1', flavor: 'vllm' };
const SEED = {
  default: 'mine',
  aliases: { mine: 'openrouter/acme/model-1.0' },
  councils: { keep: ['openrouter/a/one', 'openrouter/b/two'] },
  providers: { lab: LAB },
  routing: { prefer: 'openrouter' },
};

const SAVED_ENV = { ...process.env };
let dir;
let file;
let said;

const seed = (data = SEED) => fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
const bytes = () => fs.readFileSync(file, 'utf-8');
const disk = () => JSON.parse(bytes());
const backups = () => fs.readdirSync(dir).filter((n) => n.includes('.corrupt-'));

/** Fail the nth read of config.json (1-based) with `code`; every other read is real. */
function failRead(n, code = 'EBUSY') {
  const real = fs.readFileSync;
  const seen = { reads: 0 };
  const spy = jest.spyOn(fs, 'readFileSync').mockImplementation((p, ...rest) => {
    if (path.resolve(String(p)) === path.resolve(file)) {
      seen.reads += 1;
      if (seen.reads === n) {
        throw Object.assign(new Error(`${code}: resource busy or locked, open '${file}'`), { code });
      }
    }
    return real(p, ...rest);
  });
  return { seen, restore: () => spy.mockRestore() };
}

beforeAll(() => { require('../electron/ipc-setup').registerSetupHandlers(() => null); });

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-never-wiped-'))); // macOS: /var is a link, and saveConfig reads the real path
  file = path.join(dir, 'config.json');
  process.env.AMICUS_CONFIG_DIR = dir;
  process.env.AMICUS_ENV_DIR = dir;
  for (const k of ['OPENROUTER_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY',
    'DEEPSEEK_API_KEY', 'LAB_API_KEY', 'LAB2_API_KEY']) { delete process.env[k]; }
  said = [];
  const capture = (s) => { said.push(String(s)); return true; };
  jest.spyOn(process.stderr, 'write').mockImplementation(capture);
  jest.spyOn(process.stdout, 'write').mockImplementation(capture);
  jest.spyOn(console, 'log').mockImplementation(capture);
  mockAnswer = () => '';
  mockCreateInterface.mockClear();
});

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
  process.env = { ...SAVED_ENV };
});

describe('loadConfigForWrite', () => {
  test('returns the parsed config', () => {
    seed();
    expect(config.loadConfigForWrite()).toEqual(SEED);
  });

  test('no file, an empty file and an unparseable file are "no config yet", as for loadConfig', () => {
    expect(config.loadConfigForWrite()).toBeNull();
    seed('  \n');
    expect(config.loadConfigForWrite()).toBeNull();
    seed('{ "aliases": ');
    expect(config.loadConfigForWrite()).toBeNull();
  });

  test.each(['EBUSY', 'EPERM', 'EACCES'])('%s throws, naming the file and the cause; loadConfig still answers null', (code) => {
    seed();
    let f = failRead(1, code);
    let err;
    try { config.loadConfigForWrite(); } catch (e) { err = e; } finally { f.restore(); }
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain(file);
    expect(err.message).toContain(code);
    expect(err.message).toMatch(/nothing was written/i);
    expect(err.message).toMatch(/try again/i);
    f = failRead(1, code);
    try { expect(config.loadConfig()).toBeNull(); } finally { f.restore(); }
  });
});

const review = (p) => ({ requested: 'x/y', suggestions: [{ model: p, gateway: 'openrouter' }] });
const ipc = (channel, ...args) => mockHandlers[channel]({ sender: {} }, ...args);
const wizard = (q) => {
  if (q.startsWith('Setup mode')) { return '1'; }
  if (q.startsWith('Pick a default')) { return '1'; }
  return '';
};

/** Every load-then-save path. Each must survive ANY one read of config.json failing. */
const WRITERS = [
  ['addAlias', () => setup.addAlias('added', 'openrouter/x/y')],
  ['createDefaultConfig', () => setup.createDefaultConfig('gemini')],
  ['seedFreeCouncil', () => setup.seedFreeCouncil(['openrouter/a/a:free', 'openrouter/b/b:free'])],
  ['runReadlineSetup', () => { mockAnswer = wizard; return setup.runReadlineSetup(); }],
  ['recordDismissal', () => store.recordDismissal('glm@openrouter/z-ai/glm-5.4')],
  ['removeAlias', () => store.removeAlias('other')],
  ['applyProviderDefault', () => require('../src/utils/provider-default-picker')
    .applyProviderDefault('google', 'google/gemini-9.9-flash', { catalog: mockCatalog })],
  ['promptRouteSelection', () => { mockAnswer = () => '1'; return require('../src/utils/model-validator').promptRouteSelection(review('openrouter/x/y'), 'picked'); }],
  ['doctor repairAlias', () => require('../src/utils/doctor-alias-check').repairAlias('google', 'openrouter/google/z')],
  ['markMigrationNotified', () => config.markMigrationNotified('google')],
  ['markTierOnboarded', () => config.markTierOnboarded()],
  ['resolveModel auto-repair', () => config.resolveModel('gemini')],
  ['council save', () => require('../src/council/presets-cli').runSave('new', 'openrouter/a/one,openrouter/b/two', false)],
  ['provider add', () => require('../src/cli-handlers-provider').handleProvider({ _: ['provider', 'add', 'lab2'], url: LAB.baseURL })],
  ['provider remove', () => require('../src/cli-handlers-provider').handleProvider({ _: ['provider', 'remove', 'gone'] })],
  ['key <localId> <token>', () => require('../src/cli-handlers-key-local').handleLocalKey({ ...LAB }, 'lab', { _: ['key', 'lab', 'tok-1'] })],
  ['key <localId> --remove', () => require('../src/cli-handlers-key-local').handleLocalKey({ ...LAB }, 'lab', { _: ['key', 'lab'], remove: true })],
  ['aliases (normalize on entry)', () => require('../src/sidecar/aliases').handleAliases({ _: ['aliases'] })],
  ['wizard Finish', () => ipc('sidecar:save-config', null, { added: 'openrouter/x/y' }, ['openrouter/a/a:free', 'openrouter/b/b:free'], [])],
  ['wizard local server', () => ipc('setup:save-local-provider', { id: 'lab2', baseURL: LAB.baseURL, flavor: 'generic' })],
  ['wizard provider default', () => ipc('sidecar:set-provider-default', 'google', 'google/gemini-9.9-flash')],
];

describe('one failed read of config.json never costs the user their config', () => {
  test.each(WRITERS)('%s', async (_name, run) => {
    const start = { ...SEED, aliases: { ...SEED.aliases, other: 'openrouter/o/o', gemini: null }, providers: { lab: LAB, gone: LAB } };
    let reads = 1;
    for (let n = 1; n <= reads; n += 1) {
      seed(start);
      const f = failRead(n);
      try { await run(); } catch { /* reported by the writer; what matters here is the file */ } finally { f.restore(); }
      reads = Math.max(reads, f.seen.reads);
      const after = disk();
      expect({ failedRead: n, mine: after.aliases && after.aliases.mine }).toEqual({ failedRead: n, mine: SEED.aliases.mine });
      expect(after.councils && after.councils.keep).toEqual(SEED.councils.keep);
      expect(after.providers && after.providers.lab).toMatchObject(LAB);
      expect(after.routing && after.routing.prefer).toBe('openrouter');
      expect(typeof after.default).toBe('string');
    }
  });
});

describe('a failed read is reported and stops the write', () => {
  /** Run with the nth config read failing; returns the thrown error (or null) and asserts the file did not move. */
  async function failing(n, run) {
    const before = bytes();
    const f = failRead(n);
    let result; let error = null;
    try { result = await run(); } catch (e) { error = e; } finally { f.restore(); }
    expect(bytes()).toBe(before);
    return { result, error };
  }

  /** Which read is the writer's own load: the last but one, since saveConfig reads once more before it writes. */
  async function loadRead(run) {
    const before = bytes();                    // before the spy: this read must not be counted
    const f = failRead(Infinity);
    try { await run(); } finally { f.restore(); }
    expect(bytes()).not.toBe(before);          // it did save, so the count ends with saveConfig's read
    seed(before);
    said.length = 0;
    return f.seen.reads - 1;
  }

  test('addAlias (amicus setup --add-alias) throws the named error', async () => {
    seed();
    const { error } = await failing(1, () => setup.addAlias('added', 'openrouter/x/y'));
    expect(error.message).toContain(file);
    expect(error.message).toContain('EBUSY');
  });

  test('the readline wizard rejects instead of reporting success', async () => {
    seed();
    mockAnswer = wizard;
    const run = () => setup.runReadlineSetup();
    const { error } = await failing(await loadRead(run), run);
    expect(error.message).toMatch(/^Could not read .*EBUSY/);
    expect(said.join('\n')).not.toContain('Default model set to');
  });

  test('after a completed GUI wizard, the failure is reported, not hidden behind a second (readline) wizard', async () => {
    seed({ aliases: SEED.aliases });
    require('../src/sidecar/setup-window').launchSetupWindow.mockResolvedValue({ success: true, default: 'gemini' });
    const { error } = await failing(1, () => setup.runInteractiveSetup());
    expect(error && error.message).toContain('EBUSY');
    expect(error.message).toMatch(/settings you chose in the setup window were saved/i);
    expect(error.message).toMatch(/only the check afterwards failed/i);
    expect(mockCreateInterface).not.toHaveBeenCalled();
  });

  test('removeAlias throws rather than answering "not pinned"', async () => {
    seed();
    const { error } = await failing(1, () => store.removeAlias('mine'));
    expect(error.message).toContain('EBUSY');
  });

  test('aliases --unpin refuses when it cannot check whether the alias is the default', async () => {
    seed();
    const { result } = await failing(1, () => require('../src/sidecar/aliases-unpin').handleUnpin('mine'));
    expect(result).toBe(1);
    expect(said.join('')).toContain('EBUSY');
  });

  test('council save --json fails with the error envelope', async () => {
    seed();
    const run = () => require('../src/council/presets-cli').runSave('new', 'openrouter/a/one,openrouter/b/two', true);
    const load = await loadRead(run);
    for (const read of [load, load + 1]) {      // its own load, then saveConfig's read
      said.length = 0;
      const { result } = await failing(read, run);
      expect(result).toBe(1);
      const doc = JSON.parse(said.join(''));
      expect(doc).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
      expect(doc.error.message).toMatch(read === load ? /^Could not read .*EBUSY/ : /^Refusing to overwrite .*EBUSY/);
    }
  });

  test('provider add fails before it stores the bearer', async () => {
    seed();
    const { error } = await failing(1, () => require('../src/cli-handlers-provider')
      .handleProvider({ _: ['provider', 'add', 'lab2'], url: LAB.baseURL, bearer: 'tok-1' }));
    expect(error.message).toContain('EBUSY');
    expect(fs.existsSync(path.join(dir, '.env'))).toBe(false);
  });

  test('the readline wizard\'s add-a-local-server step says why nothing was added', async () => {
    seed();
    const answers = ['lab2', 'ollama'];
    const lines = [];
    await failing(1, () => setup.addLocalProviderInteractive(async () => answers.shift(), (l) => lines.push(l)));
    expect(lines.join('\n')).toContain('EBUSY');
  });

  test('key <localId> <token> and --remove leave .env alone too', async () => {
    const { handleLocalKey } = require('../src/cli-handlers-key-local');
    seed();
    const add = await failing(1, () => handleLocalKey({ ...LAB }, 'lab', { _: ['key', 'lab', 'tok-1'] }));
    expect(add.error.message).toContain('EBUSY');
    expect(fs.existsSync(path.join(dir, '.env'))).toBe(false);

    const entry = { ...LAB, apiKeyEnv: 'LAB_API_KEY' };
    seed({ ...SEED, providers: { lab: entry } });
    fs.writeFileSync(path.join(dir, '.env'), 'LAB_API_KEY=tok-1\n');
    const rm = await failing(1, () => handleLocalKey(entry, 'lab', { _: ['key', 'lab'], remove: true }));
    expect(rm.error.message).toContain('EBUSY');
    expect(fs.readFileSync(path.join(dir, '.env'), 'utf-8')).toContain('tok-1');
  });

  test('aliases: the plain list prints a Notice; --json and --review fail instead of showing "no aliases" as fact', async () => {
    const { handleAliases, collectAliasView } = require('../src/sidecar/aliases');
    seed();
    const list = await failing(1, () => handleAliases({ _: ['aliases'] }));
    expect(list.result).toBe(0);
    expect(said.join('')).toMatch(/Notice: .*EBUSY/);

    said.length = 0;
    const json = await failing(1, () => handleAliases({ _: ['aliases'], json: true }));
    expect(json.result).toBe(1);
    const doc = JSON.parse(said.join(''));
    expect(doc).toMatchObject({ type: 'error', ok: false, error: { code: 'INTERNAL' } });
    expect(doc.error.message).toContain('EBUSY');

    said.length = 0;
    const review = await failing(1, () => handleAliases({ _: ['aliases'], review: true }));
    expect(review.error && review.error.message).toContain('EBUSY');       // bin prints it and exits 1
    expect(said.join('')).toBe('');
    const { launchSetupWindow } = require('../src/sidecar/setup-window');
    launchSetupWindow.mockClear();
    const ui = await failing(1, () => handleAliases({ _: ['aliases'], ui: true }));
    expect(ui.error && ui.error.message).toContain('EBUSY');
    expect(launchSetupWindow).not.toHaveBeenCalled();
    // The setup window's review section shares the view: it gets the reason too, not an empty review.
    const page = await failing(1, () => collectAliasView({ write: false }));
    expect(page.error && page.error.message).toContain('EBUSY');
  });

  test('null-alias auto-repair still resolves, and says it was not persisted', async () => {
    seed({ ...SEED, aliases: { gemini: null } });
    const run = () => config.resolveModel('gemini');
    const { result } = await failing(await loadRead(run), run);
    expect(result).toBe(config.getDefaultAliases().gemini);
    expect(said.join('')).toMatch(/Could not persist repaired alias 'gemini' \(Could not read .*EBUSY/);
  });

  test('Electron handlers answer in their usual failure shape', async () => {
    seed();
    const finish = await failing(1, () => ipc('sidecar:save-config', 'gemini', {}, [], []));
    expect(finish.error.message).toContain('EBUSY');                 // rejects: the page re-enables Finish
    const local = await failing(1, () => ipc('setup:save-local-provider', { id: 'lab2', baseURL: LAB.baseURL, bearer: 'tok-1' }));
    expect(local.result).toMatchObject({ ok: false, error: expect.stringContaining('EBUSY') });
    expect(fs.existsSync(path.join(dir, '.env'))).toBe(false);
    const def = await failing(1, () => ipc('sidecar:set-provider-default', 'google', 'google/gemini-9.9-flash'));
    expect(def.result).toMatchObject({ success: false, error: expect.stringContaining('EBUSY') });
    const read = await failing(1, () => ipc('sidecar:get-config'));
    expect(read.error.message).toContain('EBUSY');                   // the page must not take it for a first run
  });

  test('doctor --fix names the reason an alias was not repaired', () => {
    const row = require('../src/utils/doctor-alias-check').evaluateAliasesCheck({
      fix: true,
      readCache: () => ({ fetchedAt: Date.now(), models: mockCatalog }),
      collectAliasSources: () => [],
      findStaleAliases: () => [{ alias: 'google' }],
      findDriftedStoredAliases: () => [],
      findFabricatedAliasRepairs: () => [{ alias: 'google', oldId: 'google/a', newId: 'openrouter/google/a' }],
      repairAlias: () => { throw new Error('EBUSY: busy'); },
    });
    expect(row.status).toBe('warn');
    expect(row.message).toContain("'google' not repaired: EBUSY: busy");
  });

  test('provider add still succeeds, and says so, when only its default could not be set', async () => {
    seed();
    const warned = [];
    const code = await require('../src/cli-handlers-provider').handleProvider(
      { _: ['provider', 'add', 'lab2'], url: LAB.baseURL },
      { warn: (l) => warned.push(l), probe: async () => ({ status: 'ok', models: ['lab2/m'] }), runDefault: async () => { throw new Error('EBUSY: busy'); } });
    expect(code).toBe(0);
    expect(disk().providers.lab2.baseURL).toBe(LAB.baseURL);
    expect(warned.join('\n')).toContain('EBUSY: busy');
  });

  test('best-effort writers skip the write and do not throw', async () => {
    seed();
    expect((await failing(1, () => config.markMigrationNotified('google'))).error).toBeNull();
    expect((await failing(1, () => config.markTierOnboarded())).error).toBeNull();
  });
});

describe('unchanged: a missing or an unparseable file', () => {
  test('a missing file is created by the first write', () => {
    setup.addAlias('added', 'openrouter/x/y');
    expect(disk()).toEqual({ aliases: { added: 'openrouter/x/y' } });
  });

  test('an unparseable file is copied aside before it is replaced', () => {
    const broken = '{ "aliases": { "mine": "openrouter/acme/model-1.0", }';
    seed(broken);
    setup.addAlias('added', 'openrouter/x/y');
    expect(disk()).toEqual({ aliases: { added: 'openrouter/x/y' }, webSearch: 'off' });
    expect(backups()).toHaveLength(1);
    expect(fs.readFileSync(path.join(dir, backups()[0]), 'utf-8')).toBe(broken);
  });
});

/** An off switch in a file amicus cannot parse must outlive the write that replaces that file (#376). */
describe('web search stays off when a broken config is replaced', () => {
  const search = () => require('../src/utils/web-search').resolveWebSearch({ env: {} });
  const OFF = { service: null, source: 'config', vars: {}, problem: null };
  const KEPT = 'may have turned web search off';

  // Named mutant "OFFLOST": preserveUnparseableConfig returns `data` unchanged; these go red.
  test.each([
    ['markMigrationNotified', () => config.markMigrationNotified('google')],
    ['markTierOnboarded', () => config.markTierOnboarded()],
    ['addAlias', () => setup.addAlias('added', 'openrouter/x/y')],
  ])('%s', (_name, write) => {
    seed('{ "webSearch": "off", }');
    expect(search().service).toBeNull();
    write();
    expect(search()).toEqual(OFF);
    expect(backups()).toHaveLength(1);
    expect(said.filter((s) => s.includes(KEPT))).toHaveLength(1);
  });

  test.each([
    ['another value', '{ "webSearch": "parallel", }'],
    ['another spelling', '{ "WEBSEARCH": "off", }'],
    ['a cut-off file', '{ "webSearch'],
    ['an escaped spelling', '{ "web\\u0053earch": "off", }'],
    ['an empty file, which may have said so before a crash', ''],
    ['a blank file', ' \n'],
    ['a file of NULs, as a power loss can leave', Buffer.alloc(64)],
    ['a UTF-16 byte-order mark alone', Buffer.from([0xff, 0xfe, 0x0d, 0x00, 0x0a, 0x00])],
    ['a file cut off before the setting', '{ "default": "gemini", "aliases": { "x": "openrou'],
    ['null', 'null'],
    ['a list', '[]'],
    ['a broken file that never names the setting', '{ "default": "mine", }'],
    ['UTF-16, as Windows PowerShell saves it', Buffer.from('\ufeff{ "webSearch": "off" }', 'utf16le')],
  ])('%s: doubt means off', (_name, text) => {
    fs.writeFileSync(file, text);
    config.markTierOnboarded();
    expect(search()).toEqual(OFF);
  });

  test('an empty file is replaced with one notice and no copy', () => {
    seed('');
    config.markTierOnboarded();
    expect(said.filter((s) => s.includes(KEPT))).toHaveLength(1);
    expect(backups()).toHaveLength(0);
  });

  test('a write that fails does not announce the new setting', () => {
    seed('');
    const rename = jest.spyOn(fs, 'renameSync').mockImplementation(() => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); });
    try { expect(() => config.saveConfig({ default: 'mine' })).toThrow(); } finally { rename.mockRestore(); }
    expect(said.join('')).not.toContain(KEPT);
  });

  test('no file, or a whole one, gains nothing', () => {
    config.saveConfig({ default: 'mine' });
    expect(disk()).toEqual({ default: 'mine' });
    config.markMigrationNotified('google');
    expect(disk()).toEqual({ default: 'mine', routing: { migration_notified: { google: true } } });
    expect(said.join('')).not.toContain(KEPT);
  });

  test.each([['webSearch'], ['websearch']])('a caller saving its own %s keeps it', (key) => {
    seed('{ "webSearch": "off", }');
    config.saveConfig({ [key]: 'exa' });
    expect(disk()).toEqual({ [key]: 'exa' });
    expect(said.join('')).not.toContain(KEPT);
  });

  test('the caller\'s object is left alone', () => {
    seed('{ "webSearch": "off", }');
    const mine = { default: 'mine' };
    config.saveConfig(mine);
    expect(mine).toEqual({ default: 'mine' });
    expect(disk()).toEqual({ default: 'mine', webSearch: 'off' });
  });
});

describe('a save made while the wizard waits for the user survives', () => {
  test.each([
    ['Enter keeps the family default', '', undefined],
    ['a specific model is picked', 'google/gemini-typed', 'google/gemini-typed'],
  ])('model prompt: %s', async (_name, answer, picked) => {
    seed();
    let prompted = 0;
    mockAnswer = (q) => {
      if (!q.includes('or Enter to keep the default')) { return wizard(q); }
      prompted += 1;
      const now = disk();                                   // another amicus process, mid-prompt
      now.aliases.mine = 'openrouter/acme/model-2.0';
      now.councils.late = ['openrouter/a/one', 'openrouter/b/two'];
      seed(now);
      return answer;
    };
    await setup.runReadlineSetup();
    expect(prompted).toBe(1);
    const after = disk();
    expect(after.aliases.mine).toBe('openrouter/acme/model-2.0');
    expect(after.councils.late).toHaveLength(2);
    expect(after.default).toBe('gemini');
    expect(after.aliases.gemini).toBe(picked || 'google/gemini-9.9-flash');
  });
});
