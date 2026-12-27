/**
 * Tests for src/utils/env-loader.js
 *
 * Verifies credential loading from multiple sources into process.env
 * with deterministic priority: process.env > sidecar .env > auth.json
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

// Must require AFTER setting env vars in beforeEach
let loadCredentials;

describe('env-loader', () => {
  let tmpDir;
  let originalEnv;
  let authKeys;
  let readAuthJsonKeys;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sidecar-envloader-'));
    originalEnv = { ...process.env };
    process.env.AMICUS_ENV_DIR = tmpDir;
    // Clear all provider keys
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.PARALLEL_API_KEY;
    // Fresh require each test to avoid module caching
    jest.resetModules();
    // os.homedir() is not moved by HOME inside jest, so an unmocked reader opens the real auth.json.
    authKeys = {};
    readAuthJsonKeys = jest.fn(() => authKeys);
    jest.doMock('../src/utils/auth-json', () => ({ readAuthJsonKeys }));
    expect(require('../src/utils/api-key-store').getEnvPath()).toBe(path.join(tmpDir, '.env'));
    loadCredentials = require('../src/utils/env-loader').loadCredentials;
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = originalEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('should load keys from amicus .env into process.env', () => {
    fs.writeFileSync(
      path.join(tmpDir, '.env'),
      'OPENROUTER_API_KEY=sk-or-from-file\n',
      { mode: 0o600 }
    );

    loadCredentials();

    expect(process.env.OPENROUTER_API_KEY).toBe('sk-or-from-file');
  });

  it('should NOT overwrite existing process.env values', () => {
    process.env.OPENROUTER_API_KEY = 'sk-or-from-env';
    fs.writeFileSync(
      path.join(tmpDir, '.env'),
      'OPENROUTER_API_KEY=sk-or-from-file\n',
      { mode: 0o600 }
    );

    loadCredentials();

    expect(process.env.OPENROUTER_API_KEY).toBe('sk-or-from-env');
  });

  it('should load keys from auth.json when not in .env', () => {
    jest.resetModules();
    jest.doMock('../src/utils/auth-json', () => ({
      readAuthJsonKeys: () => ({ openrouter: 'sk-or-from-auth' }),
      AUTH_JSON_PATH: '/tmp/fake/auth.json',
      KNOWN_PROVIDERS: ['openrouter', 'google', 'openai', 'anthropic', 'deepseek']
    }));
    loadCredentials = require('../src/utils/env-loader').loadCredentials;

    loadCredentials();

    expect(process.env.OPENROUTER_API_KEY).toBe('sk-or-from-auth');
  });

  it('should prefer .env over auth.json', () => {
    fs.writeFileSync(
      path.join(tmpDir, '.env'),
      'OPENROUTER_API_KEY=sk-or-from-file\n',
      { mode: 0o600 }
    );

    jest.resetModules();
    jest.doMock('../src/utils/auth-json', () => ({
      readAuthJsonKeys: () => ({ openrouter: 'sk-or-from-auth' }),
      AUTH_JSON_PATH: '/tmp/fake/auth.json',
      KNOWN_PROVIDERS: ['openrouter', 'google', 'openai', 'anthropic', 'deepseek']
    }));
    loadCredentials = require('../src/utils/env-loader').loadCredentials;

    loadCredentials();

    expect(process.env.OPENROUTER_API_KEY).toBe('sk-or-from-file');
  });

  it('should merge keys from different sources per-provider', () => {
    fs.writeFileSync(
      path.join(tmpDir, '.env'),
      'OPENROUTER_API_KEY=sk-or-from-file\n',
      { mode: 0o600 }
    );

    jest.resetModules();
    jest.doMock('../src/utils/auth-json', () => ({
      readAuthJsonKeys: () => ({ google: 'goog-from-auth' }),
      AUTH_JSON_PATH: '/tmp/fake/auth.json',
      KNOWN_PROVIDERS: ['openrouter', 'google', 'openai', 'anthropic', 'deepseek']
    }));
    loadCredentials = require('../src/utils/env-loader').loadCredentials;

    loadCredentials();

    expect(process.env.OPENROUTER_API_KEY).toBe('sk-or-from-file');
    expect(process.env.GOOGLE_GENERATIVE_AI_API_KEY).toBe('goog-from-auth');
  });

  it('should handle missing .env file gracefully', () => {
    expect(() => loadCredentials()).not.toThrow();
  });

  it('should handle missing auth.json gracefully', () => {
    jest.resetModules();
    jest.doMock('../src/utils/auth-json', () => ({
      readAuthJsonKeys: () => ({}),
      AUTH_JSON_PATH: '/nonexistent/auth.json',
      KNOWN_PROVIDERS: ['openrouter', 'google', 'openai', 'anthropic', 'deepseek']
    }));
    loadCredentials = require('../src/utils/env-loader').loadCredentials;

    expect(() => loadCredentials()).not.toThrow();
  });

  it('should migrate legacy GEMINI_API_KEY from process.env', () => {
    process.env.GEMINI_API_KEY = 'legacy-key';

    loadCredentials();

    expect(process.env.GOOGLE_GENERATIVE_AI_API_KEY).toBe('legacy-key');
  });

  it('should be idempotent (safe to call multiple times)', () => {
    fs.writeFileSync(
      path.join(tmpDir, '.env'),
      'OPENROUTER_API_KEY=sk-or-from-file\n',
      { mode: 0o600 }
    );

    loadCredentials();
    loadCredentials();

    expect(process.env.OPENROUTER_API_KEY).toBe('sk-or-from-file');
  });

  // Named mutant "SERVICEKEYNOTLOADED": drop the service names in fillUnset; both reddened.
  it('loads a saved Parallel key, and never over the user\'s own (issue 377)', () => {
    fs.writeFileSync(path.join(tmpDir, '.env'), 'PARALLEL_API_KEY=fake-saved\n', { mode: 0o600 });
    loadCredentials();
    expect(process.env.PARALLEL_API_KEY).toBe('fake-saved');

    process.env.PARALLEL_API_KEY = 'fake-shell';
    loadCredentials();
    expect(process.env.PARALLEL_API_KEY).toBe('fake-shell');
  });

  describe('refreshCredentials (issue 374)', () => {
    let loader;
    const writeEnv = (text) => fs.writeFileSync(path.join(tmpDir, '.env'), text, { mode: 0o600 });

    beforeEach(() => { loader = require('../src/utils/env-loader'); });

    it('replaces a key Amicus loaded when .env has a new one, and counts it', () => {
      writeEnv('OPENROUTER_API_KEY=fake-old\n');
      loader.loadCredentials();
      expect(loader.credentialGeneration()).toBe(0);
      writeEnv('OPENROUTER_API_KEY=fake-new\n');

      expect(loader.refreshCredentials()).toBe(true);
      expect(process.env.OPENROUTER_API_KEY).toBe('fake-new');
      expect(loader.credentialGeneration()).toBe(1);

      writeEnv('OPENROUTER_API_KEY=fake-newer\n'); // a refreshed key is still Amicus's own
      expect(loader.refreshCredentials()).toBe(true);
      expect(process.env.OPENROUTER_API_KEY).toBe('fake-newer');
      expect(loader.credentialGeneration()).toBe(2);
    });

    it('adds, replaces and removes a saved Parallel key, and leaves the user\'s own alone (issue 377)', () => {
      loader.loadCredentials();
      for (const [text, value] of [['PARALLEL_API_KEY=fake-old\n', 'fake-old'], ['PARALLEL_API_KEY=fake-new\n', 'fake-new'], ['', undefined]]) {
        writeEnv(text);
        expect(loader.refreshCredentials()).toBe(true);
        expect(process.env.PARALLEL_API_KEY).toBe(value);
      }
      expect(loader.credentialGeneration()).toBe(3);
      process.env.PARALLEL_API_KEY = 'fake-shell';
      writeEnv('PARALLEL_API_KEY=fake-new\n');
      expect(loader.refreshCredentials()).toBe(false);
      expect(process.env.PARALLEL_API_KEY).toBe('fake-shell');
    });

    it('does nothing when no source changed', () => {
      writeEnv('OPENROUTER_API_KEY=fake-old\n');
      authKeys = { google: 'fake-auth' };
      loader.loadCredentials();

      expect(loader.refreshCredentials()).toBe(false);
      expect(process.env.OPENROUTER_API_KEY).toBe('fake-old');
      expect(process.env.GOOGLE_GENERATIVE_AI_API_KEY).toBe('fake-auth');
      expect(loader.credentialGeneration()).toBe(0);
    });

    it('never touches a key that was in the environment before the load', () => {
      process.env.OPENROUTER_API_KEY = 'fake-shell';
      writeEnv('OPENROUTER_API_KEY=fake-old\n');
      loader.loadCredentials();
      writeEnv('OPENROUTER_API_KEY=fake-new\n');

      expect(loader.refreshCredentials()).toBe(false);
      expect(process.env.OPENROUTER_API_KEY).toBe('fake-shell');
    });

    it('never touches a key that came from a legacy name in the environment', () => {
      process.env.GEMINI_API_KEY = 'fake-legacy';
      loader.loadCredentials();
      writeEnv('GOOGLE_GENERATIVE_AI_API_KEY=fake-new\n');

      expect(loader.refreshCredentials()).toBe(false);
      expect(process.env.GOOGLE_GENERATIVE_AI_API_KEY).toBe('fake-legacy');
    });

    it('sets a key added to .env after the load', () => {
      loader.loadCredentials();
      writeEnv('OPENAI_API_KEY=fake-added\n');

      expect(loader.refreshCredentials()).toBe(true);
      expect(process.env.OPENAI_API_KEY).toBe('fake-added');
    });

    it('falls back to auth.json when the key leaves .env', () => {
      writeEnv('OPENROUTER_API_KEY=fake-old\n');
      authKeys = { openrouter: 'fake-auth' };
      loader.loadCredentials();
      writeEnv('');

      expect(loader.refreshCredentials()).toBe(true);
      expect(process.env.OPENROUTER_API_KEY).toBe('fake-auth');
    });

    it('deletes the variable when the key has left every source', () => {
      writeEnv('OPENROUTER_API_KEY=fake-old\n');
      loader.loadCredentials();
      writeEnv('');

      expect(loader.refreshCredentials()).toBe(true);
      expect('OPENROUTER_API_KEY' in process.env).toBe(false);
      expect(loader.credentialGeneration()).toBe(1);
    });

    it('never touches a variable something else changed after the load', () => {
      writeEnv('OPENROUTER_API_KEY=fake-old\n');
      loader.loadCredentials();
      process.env.OPENROUTER_API_KEY = 'fake-other';
      writeEnv('OPENROUTER_API_KEY=fake-new\n');

      expect(loader.refreshCredentials()).toBe(false);
      expect(process.env.OPENROUTER_API_KEY).toBe('fake-other');
    });

    it('changes nothing when .env exists but cannot be read', () => {
      writeEnv('OPENROUTER_API_KEY=fake-old\n');
      authKeys = { openrouter: 'fake-auth' };
      loader.loadCredentials();
      fs.rmSync(path.join(tmpDir, '.env'));
      fs.mkdirSync(path.join(tmpDir, '.env')); // reading a folder fails with a code other than ENOENT

      expect(loader.refreshCredentials()).toBe(false);
      expect(process.env.OPENROUTER_API_KEY).toBe('fake-old');
      expect(loader.credentialGeneration()).toBe(0);
    });

    it('keeps an auth.json key when auth.json exists but cannot be read', () => {
      authKeys = { openrouter: 'fake-auth' };
      loader.loadCredentials();
      // The real reader's contract: only a strict read reports the failure.
      readAuthJsonKeys.mockImplementation((opts) => {
        if (opts && opts.strict) { throw new Error('unreadable'); }
        return {};
      });

      expect(loader.refreshCredentials()).toBe(false);
      expect(process.env.OPENROUTER_API_KEY).toBe('fake-auth');
      expect(loader.credentialGeneration()).toBe(0);
      expect(() => loader.loadCredentials()).not.toThrow(); // startup still tolerates it
    });

    it('reads nothing before loadCredentials() has run', () => {
      writeEnv('OPENROUTER_API_KEY=fake-old\n');
      const readFile = jest.spyOn(fs, 'readFileSync');

      expect(loader.refreshCredentials()).toBe(false);
      expect(readFile.mock.calls.filter(([p]) => String(p).startsWith(tmpDir))).toEqual([]);
      expect(readAuthJsonKeys).not.toHaveBeenCalled();
      expect(process.env.OPENROUTER_API_KEY).toBeUndefined();
    });

    it('a key it replaced or removed stays masked: an engine started with it may still run (issue 377)', () => {
      const { redactProviderError } = require('../src/utils/redact-provider-error');
      const text = 'refused old-key-of-letters, then new-key-of-letters, kept-key-of-letters';
      writeEnv('OPENROUTER_API_KEY=old-key-of-letters\nOPENAI_API_KEY=kept-key-of-letters\n');
      loader.loadCredentials();
      writeEnv('OPENROUTER_API_KEY=new-key-of-letters\nOPENAI_API_KEY=kept-key-of-letters\n');
      loader.refreshCredentials();
      expect(redactProviderError(text)).toBe('refused <redacted>, then <redacted>, <redacted>');
      writeEnv('OPENAI_API_KEY=kept-key-of-letters\n');
      loader.refreshCredentials();
      expect(redactProviderError(text)).toBe('refused <redacted>, then <redacted>, <redacted>');
      delete process.env.OPENAI_API_KEY; // not by a refresh: amicus released nothing, and an unchanged key was not kept
      expect(redactProviderError(text)).toBe('refused <redacted>, then <redacted>, kept-key-of-letters');
    });

    it('logs what changed by name, never by value, and stays quiet when nothing did', () => {
      const { logger } = require('../src/utils/logger');
      const logged = [];
      for (const level of ['error', 'warn', 'info', 'debug']) {
        jest.spyOn(logger, level).mockImplementation((...args) => { logged.push(JSON.stringify(args)); });
      }
      writeEnv('OPENROUTER_API_KEY=fake-old\nOPENAI_API_KEY=fake-gone\n');
      loader.loadCredentials();
      logged.length = 0;
      loader.refreshCredentials();
      expect(logged).toEqual([]);

      writeEnv('OPENROUTER_API_KEY=fake-new\n');
      loader.refreshCredentials();
      fs.rmSync(path.join(tmpDir, '.env'));
      fs.mkdirSync(path.join(tmpDir, '.env'));
      loader.refreshCredentials();

      const all = logged.join('\n');
      expect(all).toContain('OPENROUTER_API_KEY');
      expect(all).toContain('OPENAI_API_KEY');
      expect(all).toContain('could not be read');
      expect(all).not.toContain('fake-');
    });
  });

  describe('integration with validateApiKey', () => {
    it('should pass validation when key comes from .env file', () => {
      fs.writeFileSync(
        path.join(tmpDir, '.env'),
        'OPENROUTER_API_KEY=sk-or-from-file\n',
        { mode: 0o600 }
      );

      loadCredentials();

      const { validateApiKey } = require('../src/utils/validators');
      const result = validateApiKey('openrouter/google/gemini-2.5-flash');
      expect(result.valid).toBe(true);
    });

    it('should fail with actionable error when key is truly missing', () => {
      loadCredentials();

      const { validateApiKey } = require('../src/utils/validators');
      const result = validateApiKey('openrouter/google/gemini-2.5-flash');
      expect(result.valid).toBe(false);
      expect(result.error).toContain('OPENROUTER_API_KEY not found');
      expect(result.error).toContain('amicus key openrouter');
      expect(result.error).toMatch(
        process.platform === 'win32' ? /setx OPENROUTER_API_KEY/ : /~\/\.zshenv/
      );
    });
  });
});
