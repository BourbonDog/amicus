/**
 * A failed read or write must never cost the user their stored keys (audit finding 1):
 * .env (upsert/delete/migration) and OpenCode's auth.json, all in a scratch folder.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

// os.homedir() does NOT follow a HOME set inside jest (process.env is a copy there), so it is replaced:
// without this, a missing scratch auth.json falls back to the developer's real one.
jest.mock('os', () => {
  const actual = jest.requireActual('os');
  return { ...actual, homedir: () => process.env.HOME || actual.homedir() };
});

const handlers = {};
jest.mock('electron', () => ({
  ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
  BrowserWindow: { fromWebContents: jest.fn() },
}), { virtual: true });
jest.mock('../src/utils/logger', () => ({
  logger: { warn: jest.fn(), info: jest.fn(), debug: jest.fn(), error: jest.fn() },
}));

const { saveApiKey, removeApiKey, loadEnvEntries } = require('../src/utils/api-key-store');
const { removeFromAuthJson, authJsonCandidates } = require('../src/utils/auth-json');

// Windows without Developer Mode refuses file symlinks: those cases show as skipped, never as passed.
const canSymlink = (() => {
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-symlink-probe-'));
  try {
    fs.writeFileSync(path.join(probe, 't'), '');
    fs.symlinkSync(path.join(probe, 't'), path.join(probe, 'l'), 'file');
    return true;
  } catch (err) {
    if (err.code !== 'EPERM') { throw err; }
    return false;
  } finally {
    fs.rmSync(probe, { recursive: true, force: true });
  }
})();
const symlinkTest = canSymlink ? test : test.skip;

const SEED = '# mine\nOPENAI_API_KEY=sk-keep\nOPENROUTER_API_KEY=sk-or-old\n';
const AUTH_SEED = JSON.stringify({ openrouter: { key: 'sk-or' }, google: { key: 'g-keep' } }, null, 2);
const ENV_KEYS = ['AMICUS_ENV_DIR', 'XDG_DATA_HOME', 'HOME', 'USERPROFILE', 'APPDATA', 'OPENAI_API_KEY', 'OPENROUTER_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY'];

let dir, envPath, authPath, saved;

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-durability-'))); // macOS: /var is a link, and the guard compares real paths
  envPath = path.join(dir, '.env');
  authPath = path.join(dir, 'opencode', 'auth.json');
  fs.mkdirSync(path.dirname(authPath));
  saved = ENV_KEYS.map((k) => [k, process.env[k]]);
  ENV_KEYS.forEach((k) => delete process.env[k]);
  process.env.AMICUS_ENV_DIR = dir;
  process.env.XDG_DATA_HOME = dir;
  process.env.HOME = dir;
  process.env.USERPROFILE = dir;
  process.env.APPDATA = path.join(dir, 'AppData', 'Roaming');
  // Every place auth.json could resolve to is in the scratch folder, or no test here runs.
  for (const c of authJsonCandidates()) { expect(c.startsWith(dir + path.sep)).toBe(true); }
});

afterEach(() => {
  jest.restoreAllMocks();
  for (const [k, v] of saved) {
    if (v === undefined) { delete process.env[k]; } else { process.env[k] = v; }
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

const fail = (code) => Object.assign(new Error(`${code}: injected`), { code });

describe('a read that fails for any reason but ENOENT stops the write', () => {
  const lockReads = (code) => {
    const real = fs.readFileSync.bind(fs);
    jest.spyOn(fs, 'readFileSync').mockImplementation((p, ...rest) => {
      if (p === envPath) { throw fail(code); }
      return real(p, ...rest);
    });
  };

  test.each(['EBUSY', 'EACCES', 'EPERM'])('save reports %s with the file and leaves it untouched', (code) => {
    fs.writeFileSync(envPath, SEED);
    lockReads(code);
    expect(() => saveApiKey('openrouter', 'sk-or-new')).toThrow(envPath);
    expect(() => saveApiKey('openrouter', 'sk-or-new')).toThrow(code);
    jest.restoreAllMocks();
    expect(fs.readFileSync(envPath, 'utf-8')).toBe(SEED);
    expect(process.env.OPENROUTER_API_KEY).toBeUndefined();
  });

  test('delete does not report a delete that did not happen', () => {
    fs.writeFileSync(envPath, SEED);
    process.env.OPENAI_API_KEY = 'sk-keep';
    lockReads('EBUSY');
    expect(() => removeApiKey('openai')).toThrow(envPath);
    jest.restoreAllMocks();
    expect(fs.readFileSync(envPath, 'utf-8')).toBe(SEED);
    expect(process.env.OPENAI_API_KEY).toBe('sk-keep');
  });

  test('a missing file still starts empty', () => {
    saveApiKey('openrouter', 'sk-or-new');
    expect(fs.readFileSync(envPath, 'utf-8')).toBe('OPENROUTER_API_KEY=sk-or-new\n');
  });
});

describe('a duplicated line', () => {
  test('the saved key is the one the reader returns, and only one line remains', () => {
    fs.writeFileSync(envPath, '# mine\nOPENROUTER_API_KEY=a\nOPENAI_API_KEY=sk-keep\nOPENROUTER_API_KEY=b\n');
    saveApiKey('openrouter', 'sk-or-new');
    expect(loadEnvEntries().get('OPENROUTER_API_KEY')).toBe('sk-or-new');
    expect(fs.readFileSync(envPath, 'utf-8'))
      .toBe('# mine\nOPENROUTER_API_KEY=sk-or-new\nOPENAI_API_KEY=sk-keep\n');
  });
});

const WRITERS = {
  save: { file: () => envPath, seed: SEED, run: () => saveApiKey('openrouter', 'sk-or-new') },
  delete: { file: () => envPath, seed: SEED, run: () => removeApiKey('openai') },
  migration: { file: () => envPath, seed: 'GEMINI_API_KEY=g\nOPENAI_API_KEY=sk-keep\n', run: () => loadEnvEntries() },
  'auth.json removal': { file: () => authPath, seed: AUTH_SEED, run: () => removeFromAuthJson('openrouter') },
};

describe.each(Object.keys(WRITERS))('%s', (name) => {
  const { file, seed, run } = WRITERS[name];

  test('an error part-way through the write leaves the old content and no temp file', () => {
    fs.writeFileSync(file(), seed);
    const real = fs.writeFileSync.bind(fs);
    const spy = jest.spyOn(fs, 'writeFileSync').mockImplementation((p, data, opts) => {
      real(p, String(data).slice(0, 3), opts);
      throw fail('ENOSPC');
    });
    // Only the migration is best-effort.
    if (name === 'migration') { run(); } else { expect(run).toThrow(/ENOSPC/); }
    expect(spy).toHaveBeenCalled();
    jest.restoreAllMocks();
    expect(fs.readFileSync(file(), 'utf-8')).toBe(seed);
    expect(fs.readdirSync(path.dirname(file())).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  symlinkTest('a symlinked file stays a symlink and its target is updated', () => {
    const target = path.join(dir, 'dotfiles-target');
    fs.writeFileSync(target, seed);
    fs.symlinkSync(target, file(), 'file');
    run();
    expect(fs.lstatSync(file()).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(target, 'utf-8')).not.toBe(seed);
  });

  // Runs everywhere, including where symlinks cannot be created.
  test('writes to the resolved path, mode 0600', () => {
    const target = path.join(dir, 'resolved-target');
    fs.writeFileSync(file(), seed);
    const real = fs.realpathSync.bind(fs);
    jest.spyOn(fs, 'realpathSync').mockImplementation((p, ...rest) => (p === file() ? target : real(p, ...rest)));
    const spy = jest.spyOn(fs, 'writeFileSync');
    run();
    jest.restoreAllMocks();
    expect(fs.readFileSync(target, 'utf-8')).not.toBe(seed);
    expect(fs.readFileSync(file(), 'utf-8')).toBe(seed);
    expect(spy.mock.calls[0][2]).toEqual({ mode: 0o600 });
  });
});

describe('writeFileAtomicFollowingLinks with a link whose target does not exist yet', () => {
  symlinkTest('creates the target rather than replacing the link', () => {
    const target = path.join(dir, 'not-yet');
    fs.symlinkSync(target, envPath, 'file');
    saveApiKey('openrouter', 'sk-or-new');
    expect(fs.lstatSync(envPath).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(target, 'utf-8')).toBe('OPENROUTER_API_KEY=sk-or-new\n');
  });
});

describe('callers of a failed save or delete', () => {
  // Named mutant "IMPORTMASK": take maskKey from api-key-store.js, which does not export it: the handler then says that no key could be read.
  test('setup window: a key imported from auth.json is saved, reported and shown masked', () => {
    fs.writeFileSync(authPath, JSON.stringify({ deepseek: { key: 'made-up-deepseek-key-1' } }));
    fs.writeFileSync(envPath, SEED);
    require('../electron/ipc-setup').registerSetupHandlers(() => null);
    const before = process.env.DEEPSEEK_API_KEY;
    const result = handlers['sidecar:get-api-keys']({});
    if (before === undefined) { delete process.env.DEEPSEEK_API_KEY; } else { process.env.DEEPSEEK_API_KEY = before; } // a save sets it
    expect(result).toMatchObject({ imported: ['deepseek'], status: { openai: true, deepseek: true }, hints: { deepseek: `made-up-${'•'.repeat(12)}` } });
    expect(result.unreadable).toBeFalsy();
    expect(fs.readFileSync(envPath, 'utf-8')).toContain('DEEPSEEK_API_KEY=made-up-deepseek-key-1\n');
  });

  test('setup window: a failed auth.json import is not reported as imported, and the other state still shows', () => {
    fs.writeFileSync(authPath, JSON.stringify({ deepseek: { key: 'sk-ds-abcdefgh' } }));
    fs.writeFileSync(envPath, SEED);
    require('../electron/ipc-setup').registerSetupHandlers(() => null);
    const real = fs.writeFileSync.bind(fs);
    jest.spyOn(fs, 'writeFileSync').mockImplementation((p, ...rest) => {
      if (String(p).includes('.env')) { throw fail('EACCES'); }
      return real(p, ...rest);
    });
    const result = handlers['sidecar:get-api-keys']({});
    expect(result.imported).toEqual([]);
    expect(result.status.openai).toBe(true);
    expect(result.status.deepseek).toBe(false);
  });

  test('provider remove: a bearer that cannot be deleted leaves the config so the command can be re-run', async () => {
    const { handleProvider } = require('../src/cli-handlers-provider');
    const saveConfig = jest.fn();
    await expect(handleProvider({ _: ['provider', 'remove', 'lab'] }, {
      loadConfig: () => ({ providers: { lab: { apiKeyEnv: 'LAB_API_KEY' } } }),
      saveConfig,
      removeApiKey: () => { throw fail('EBUSY'); },
      print: jest.fn(),
    })).rejects.toThrow('EBUSY');
    expect(saveConfig).not.toHaveBeenCalled();
  });
});

describe('setup window: an .env that exists but cannot be read', () => {
  const USER = 'OPENAI_API_KEY=sk-user-own\n';
  const failEnvReads = (times) => {
    const real = fs.readFileSync.bind(fs);
    let left = times;
    jest.spyOn(fs, 'readFileSync').mockImplementation((p, ...rest) => {
      if (p === envPath && left > 0) { left -= 1; throw fail('EBUSY'); }
      return real(p, ...rest);
    });
  };

  beforeEach(() => {
    fs.writeFileSync(envPath, USER);
    fs.writeFileSync(authPath, JSON.stringify({ openai: { key: 'sk-from-opencode' } }));
    require('../electron/ipc-setup').registerSetupHandlers(() => null);
  });

  test.each([['once', 1], ['every time', Infinity]])('failing %s: nothing is imported over the stored key', (_label, times) => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'g-from-shell';
    failEnvReads(times);
    const result = handlers['sidecar:get-api-keys']({});
    jest.restoreAllMocks();
    expect(fs.readFileSync(envPath, 'utf-8')).toBe(USER);
    expect(result.imported).toEqual([]);
    expect(result.unreadable).toMatch(/EBUSY|EACCES|EPERM/);
    expect(result.status.google).toBe(true);
  });
});

describe('a key that cannot be removed from OpenCode\'s auth.json', () => {
  const remove = (channel) => handlers[channel]({}, 'openrouter');
  const failOn = (method, code) => {
    const real = fs[method].bind(fs);
    jest.spyOn(fs, method).mockImplementation((p, ...rest) => {
      if (String(p).includes('auth.json')) { throw fail(code); }
      return real(p, ...rest);
    });
  };

  beforeEach(() => {
    fs.writeFileSync(envPath, SEED);
    fs.writeFileSync(authPath, AUTH_SEED);
    require('../electron/ipc-setup').registerSetupHandlers(() => null);
  });

  test.each([['writeFileSync', 'EACCES'], ['readFileSync', 'EBUSY']])(
    'remove-key says both outcomes when %s fails', async (method, code) => {
      failOn(method, code);
      const result = await remove('sidecar:remove-key');
      jest.restoreAllMocks();
      expect(result.success).toBe(false);
      expect(result.error).toContain('no longer in amicus\'s .env');
      expect(result.error).toContain(`could not be removed from OpenCode's auth.json at ${authPath} (${code})`);
      expect(fs.readFileSync(envPath, 'utf-8')).not.toContain('OPENROUTER_API_KEY');
      expect(fs.readFileSync(authPath, 'utf-8')).toBe(AUTH_SEED);
    });

  test('remove-from-opencode reports the failure', async () => {
    failOn('writeFileSync', 'EACCES');
    const result = await remove('sidecar:remove-from-opencode');
    expect(result).toEqual({ success: false, error: expect.stringContaining('(EACCES)') });
  });

  test('an auth.json that is not JSON is a failure that quotes none of it', async () => {
    fs.writeFileSync(authPath, '{"openrouter": {"key": "sk-secret-zzz" ');
    const result = await remove('sidecar:remove-from-opencode');
    expect(result.success).toBe(false);
    expect(result.error).toContain('not valid JSON');
    expect(result.error).not.toContain('sk-secret');
  });

  test('a missing file or a missing entry is still success', async () => {
    fs.writeFileSync(authPath, '{}');
    expect((await remove('sidecar:remove-key')).success).toBe(true);
    fs.rmSync(authPath);
    expect(await remove('sidecar:remove-from-opencode')).toEqual({ success: true });
  });
});
