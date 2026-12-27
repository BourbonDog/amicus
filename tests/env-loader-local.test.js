'use strict';

const os = require('os');
const path = require('path');
const fs = require('fs');

// M6: do NOT set HOME/USERPROFILE. Jest reuses one OS process per worker across test
// FILES, so an unrestored HOME leaks into whichever suite runs next in that worker.
// getConfigDir() (config.js:23-34) and getEnvPath() (api-key-store.js:16-27) both check
// their own override FIRST — that is the mechanism the rest of the suite uses.
describe('loadCredentials: local bearer projection', () => {
  const orig = { cfg: process.env.AMICUS_CONFIG_DIR, env: process.env.AMICUS_ENV_DIR, lab: process.env.LAB_API_KEY };
  let dir;

  // os.homedir() is not moved by HOME inside jest, so an unmocked reader opens the real auth.json.
  beforeEach(() => { jest.doMock('../src/utils/auth-json', () => ({ readAuthJsonKeys: () => ({}) })); });

  afterEach(() => {
    jest.resetModules();
    for (const [k, v] of [['AMICUS_CONFIG_DIR', orig.cfg], ['AMICUS_ENV_DIR', orig.env], ['LAB_API_KEY', orig.lab]]) {
      if (v === undefined) { delete process.env[k]; } else { process.env[k] = v; }
    }
    if (dir) { fs.rmSync(dir, { recursive: true, force: true }); dir = undefined; }
  });

  test('projects a configured apiKeyEnv from .env into process.env (never overwrites)', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-'));
    process.env.AMICUS_CONFIG_DIR = dir;
    process.env.AMICUS_ENV_DIR = dir;
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
      providers: { lab: { type: 'openai-compatible', baseURL: 'https://x/v1', apiKeyEnv: 'LAB_API_KEY' } },
    }));
    fs.writeFileSync(path.join(dir, '.env'), 'LAB_API_KEY=from-env-file\n');
    delete process.env.LAB_API_KEY;
    jest.resetModules();
    require('../src/utils/env-loader').loadCredentials();
    expect(process.env.LAB_API_KEY).toBe('from-env-file');
  });

  test('does NOT overwrite an existing process.env value with the .env file value', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-'));
    process.env.AMICUS_CONFIG_DIR = dir;
    process.env.AMICUS_ENV_DIR = dir;
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
      providers: { lab: { type: 'openai-compatible', baseURL: 'https://x/v1', apiKeyEnv: 'LAB_API_KEY' } },
    }));
    fs.writeFileSync(path.join(dir, '.env'), 'LAB_API_KEY=from-env-file\n');
    process.env.LAB_API_KEY = 'already-set-in-process-env';
    jest.resetModules();
    require('../src/utils/env-loader').loadCredentials();
    expect(process.env.LAB_API_KEY).toBe('already-set-in-process-env');
  });

  test('a local provider\'s key is masked in error text once credentials are loaded (issue 377)', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-'));
    process.env.AMICUS_CONFIG_DIR = dir;
    process.env.AMICUS_ENV_DIR = dir;
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
      providers: { lab: { type: 'openai-compatible', baseURL: 'https://x/v1', apiKeyEnv: 'LAB_API_KEY' } },
    }));
    process.env.LAB_API_KEY = 'made-up-lab-bearer'; // the user's own variable: masked too, although amicus did not set it
    jest.resetModules();
    require('../src/utils/env-loader').loadCredentials();
    expect(require('../src/utils/redact-provider-error').redactProviderError('refused made-up-lab-bearer')).toBe('refused <redacted>');
  });

  test('refreshCredentials replaces a local bearer, and keeps it while config.json cannot be parsed (issue 374)', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'env-'));
    process.env.AMICUS_CONFIG_DIR = dir;
    process.env.AMICUS_ENV_DIR = dir;
    const configPath = path.join(dir, 'config.json');
    fs.writeFileSync(configPath, JSON.stringify({
      providers: { lab: { type: 'openai-compatible', baseURL: 'https://x/v1', apiKeyEnv: 'LAB_API_KEY' } },
    }));
    fs.writeFileSync(path.join(dir, '.env'), 'LAB_API_KEY=fake-old\n');
    delete process.env.LAB_API_KEY;
    jest.resetModules();
    expect(require('../src/utils/api-key-store').getEnvPath()).toBe(path.join(dir, '.env'));
    const loader = require('../src/utils/env-loader');
    loader.loadCredentials();
    fs.writeFileSync(path.join(dir, '.env'), 'LAB_API_KEY=fake-new\n');
    expect(loader.refreshCredentials()).toBe(true);
    expect(process.env.LAB_API_KEY).toBe('fake-new');

    fs.writeFileSync(configPath, '{ half-writ');
    expect(loader.refreshCredentials()).toBe(false);
    expect(process.env.LAB_API_KEY).toBe('fake-new');

    fs.writeFileSync(path.join(dir, '.env'), '');
    expect(loader.refreshCredentials()).toBe(true);
    expect('LAB_API_KEY' in process.env).toBe(false);
  });
});
