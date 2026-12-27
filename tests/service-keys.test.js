'use strict';

/**
 * Issue 377: the Parallel key in amicus's own .env (src/utils/service-keys.js). The store is real, in a temp folder; the
 * network is mocked. Every key here is made up.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { EventEmitter } = require('events');
const { getEnvPath } = require('../src/utils/api-key-store');
const { redactProviderError } = require('../src/utils/redact-provider-error');
const {
  SERVICE_KEYS, readServiceKeyHints, saveServiceKey, removeServiceKey, validateServiceKey,
} = require('../src/utils/service-keys');

const VAR = 'PARALLEL_API_KEY';
const KEY = 'made-up-parallel-key-of-letters';

let tmp;
let realEnv;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'service-keys-'));
  realEnv = process.env;
  process.env = { ...realEnv, AMICUS_ENV_DIR: tmp };
  delete process.env[VAR];
  expect(getEnvPath()).toBe(path.join(tmp, '.env'));
});
afterEach(() => {
  jest.restoreAllMocks();
  process.env = realEnv;
  fs.rmSync(tmp, { recursive: true, force: true });
});
const file = () => fs.readFileSync(path.join(tmp, '.env'), 'utf-8');

test('the list is Parallel alone, and frozen', () => {
  expect(SERVICE_KEYS).toEqual({ parallel: { envVar: VAR, label: 'Parallel (web search)', keysUrl: 'https://platform.parallel.ai' } });
  expect(Object.isFrozen(SERVICE_KEYS) && Object.isFrozen(SERVICE_KEYS.parallel)).toBe(true);
});

// redact-provider-error.js lists the names itself (the logger needs it, and the store's modules need the logger): this keeps
// the two lists together. Named mutant "PARALLELUNMASKED": drop PARALLEL_API_KEY from the redactor's list.
test('every service key is one the redactor masks by value', () => {
  for (const { envVar } of Object.values(SERVICE_KEYS)) {
    process.env[envVar] = KEY;
    expect(redactProviderError(`refused ${KEY}`)).toBe('refused <redacted>');
  }
});

describe('the store', () => {
  // Named mutant "NOTTRIMMED": save the key as typed.
  test('saves beside the other lines, trimmed as it was tested, and sets the environment', () => {
    fs.writeFileSync(path.join(tmp, '.env'), '# mine\nOPENAI_API_KEY=fake-other\n');
    expect(saveServiceKey('parallel', ` ${KEY} `)).toEqual({ success: true });
    expect(file()).toBe(`# mine\nOPENAI_API_KEY=fake-other\n${VAR}=${KEY}\n`);
    expect(process.env[VAR]).toBe(KEY);
  });

  test('a second save replaces the first; remove takes the line and the variable away', () => {
    saveServiceKey('parallel', 'fake-first');
    saveServiceKey('parallel', KEY);
    expect(file()).toBe(`${VAR}=${KEY}\n`);
    expect(removeServiceKey('parallel')).toEqual({ success: true });
    expect(file()).toBe('');
    expect(VAR in process.env).toBe(false);
  });

  test.each(['', '   ', '\t', null, undefined])('refuses a blank key (%j) and keeps the saved one', (blank) => {
    saveServiceKey('parallel', KEY);
    expect(saveServiceKey('parallel', blank)).toEqual({ success: false, error: 'API key is required' });
    expect(file()).toBe(`${VAR}=${KEY}\n`);
  });

  // Named mutant "INHERITEDNAME": look the id up without hasOwnProperty.
  test.each(['exa', 'constructor', '__proto__', undefined])('knows no service called %s', async (id) => {
    const unknown = { success: false, error: `Unknown service: ${id}` };
    expect(saveServiceKey(id, KEY)).toEqual(unknown);
    expect(removeServiceKey(id)).toEqual(unknown);
    await expect(validateServiceKey(id, KEY)).resolves.toEqual({ valid: false, status: null, error: `Unknown service: ${id}` });
    expect(fs.existsSync(path.join(tmp, '.env'))).toBe(false);
  });

  test('refuses the real key store in a test run, for a save and a remove', () => {
    const deps = { env: { JEST_WORKER_ID: '1' }, homedir: () => tmp };
    process.env.AMICUS_ENV_DIR = path.join(tmp, '.config', 'amicus');
    expect(() => saveServiceKey('parallel', KEY, deps)).toThrow('Refusing to write the real API key store');
    expect(() => removeServiceKey('parallel', deps)).toThrow('Refusing to write the real API key store');
  });
});

describe('readServiceKeyHints', () => {
  test('false with no key, masked with one, and the file wins over the environment', () => {
    expect(readServiceKeyHints()).toEqual({ parallel: false });
    process.env[VAR] = 'env-key1-hidden';
    expect(readServiceKeyHints()).toEqual({ parallel: 'env-key1•••••••' });
    expect(readServiceKeyHints(new Map([[VAR, KEY]]))).toEqual({ parallel: `made-up-${'•'.repeat(12)}` });
  });
});

describe('validateServiceKey: one free initialize request', () => {
  /** Fake https.request. `status` null: no answer. The answer's stream never ends, as a kept-open event stream does not. */
  function mockRequest(status, { error, idle } = {}) {
    const calls = [];
    jest.spyOn(https, 'request').mockImplementation((url, opts, cb) => {
      const req = Object.assign(new EventEmitter(), {
        setTimeout: (ms, fn) => { calls[0].timeoutMs = ms; if (idle) { process.nextTick(fn); } }, destroy: jest.fn(),
        end: (body) => { calls[0].body = body; },
      });
      const res = Object.assign(new EventEmitter(), { statusCode: status, destroy: jest.fn() });
      calls.push({ url, ...opts, res });
      process.nextTick(() => {
        if (error) { req.emit('error', error); } else if (status !== null) { cb(res); }
      });
      return req;
    });
    return calls;
  }

  test('asks search.parallel.ai with the key in a header, and says nothing about the user', async () => {
    const call = mockRequest(200);
    await validateServiceKey('parallel', ` ${KEY} `);
    expect(call).toHaveLength(1);
    expect(call[0]).toMatchObject({
      url: 'https://search.parallel.ai/mcp', method: 'POST', timeoutMs: 10000,
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', Authorization: `Bearer ${KEY}` },
    });
    expect(JSON.parse(call[0].body)).toEqual({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'amicus', version: require('../package.json').version } },
    });
  });

  // Named mutant "WAITSFOREND": answer a POST on 'end' only, as a GET; every answered row times out.
  test.each([
    [200, { valid: true, status: 200 }],
    [401, { valid: false, status: 401, keyRejected: true, error: 'Invalid API key (401)' }],
    [429, { valid: false, status: 429, error: 'Unexpected response (429)' }],
    [503, { valid: false, status: 503, error: 'Unexpected response (503)' }],
  ])('a %i is read from the status alone, and the stream is closed', async (status, verdict) => {
    const calls = mockRequest(status);
    await expect(validateServiceKey('parallel', KEY)).resolves.toEqual(verdict);
    expect(calls[0].res.destroy).toHaveBeenCalled();
  });

  test('a 403 is not a verdict on the key', async () => {
    mockRequest(403);
    const result = await validateServiceKey('parallel', KEY);
    expect(result).toMatchObject({ valid: false, status: 403 });
    expect(result.keyRejected).toBeUndefined();
  });

  test('a failed connection resolves with no status, and never quotes the key', async () => {
    mockRequest(null, { error: new Error(`socket closed for ${KEY}`) });
    await expect(validateServiceKey('parallel', KEY)).resolves.toEqual({ valid: false, status: null, error: 'socket closed for ***' });
  });

  test('a throw from the request itself resolves too', async () => {
    jest.spyOn(https, 'request').mockImplementation(() => { throw new Error(`bad header ${KEY}`); });
    await expect(validateServiceKey('parallel', KEY)).resolves.toEqual({ valid: false, status: null, error: 'bad header ***' });
  });

  test('no answer in time is a timeout', async () => {
    mockRequest(null, { idle: true });
    await expect(validateServiceKey('parallel', KEY)).resolves.toEqual({ valid: false, status: null, error: 'Request timed out' });
  });

  test('a malformed or blank key is refused before any request', async () => {
    const calls = mockRequest(200);
    await expect(validateServiceKey('parallel', 'made-up-••••')).resolves.toMatchObject({ valid: false, status: null, keyRejected: true });
    await expect(validateServiceKey('parallel', '  ')).resolves.toEqual({ valid: false, status: null, error: 'API key is required' });
    expect(calls).toHaveLength(0);
  });
});
