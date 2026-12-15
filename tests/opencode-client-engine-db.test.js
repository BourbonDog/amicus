'use strict';

/**
 * BourbonDog/amicus issue 364, step 1: startServer hands OPENCODE_DB=amicus.db to the engine spawn, and
 * to nothing else.
 *
 * The pinned SDK spreads process.env into the child inside createOpencodeServer BEFORE its first await, so
 * the variable must be present when the SDK function is CALLED and gone (or back to the user's value) by
 * the time its promise settles. Harness copied from tests/opencode-client-output-flag.test.js: the SDK is a
 * virtual module and startServer is driven through its `_createOpencodeServer` seam.
 * The engine side (the file really moves) is the probe's job: scripts/probe-engine-db.js, run in CI by
 * tests/probe-engine-db-canary.integration.test.js.
 */

const mockCreateOpencodeClient = jest.fn(() => ({ session: {} }));
const seen = [];
const mockCreateOpencodeServer = jest.fn(async () => {
  const entry = {
    atCall: process.env.OPENCODE_DB,
    presentAtCall: Object.prototype.hasOwnProperty.call(process.env, 'OPENCODE_DB'),
  };
  seen.push(entry);
  await new Promise((r) => setImmediate(r));
  entry.afterFirstAwait = process.env.OPENCODE_DB;
  return { url: 'http://127.0.0.1:4096', close: jest.fn() };
});

jest.mock('@opencode-ai/sdk', () => ({
  createOpencodeClient: mockCreateOpencodeClient,
  createOpencodeServer: mockCreateOpencodeServer,
  __esModule: true,
  default: { createOpencodeClient: mockCreateOpencodeClient, createOpencodeServer: mockCreateOpencodeServer },
}), { virtual: true });

jest.mock('../src/utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const { startServer } = require('../src/opencode-client');
const VAR = 'OPENCODE_DB';

const OK = {
  _hasOpencodeBinary: () => true,
  _prepareEngine: async () => ({}),
  _createOpencodeServer: mockCreateOpencodeServer,
  _createClient: mockCreateOpencodeClient,
};

describe('startServer gives the engine its own database file', () => {
  const had = Object.prototype.hasOwnProperty.call(process.env, VAR);
  const ambient = process.env[VAR];

  beforeEach(() => {
    jest.clearAllMocks();
    seen.length = 0;
    delete process.env[VAR];
  });
  afterAll(() => {
    if (had) { process.env[VAR] = ambient; } else { delete process.env[VAR]; }
  });

  it('by default OPENCODE_DB=amicus.db is in process.env when the SDK is called, and gone before its promise settles', async () => {
    const { server } = await startServer(OK);
    // Named mutant "DBAFTERAWAIT": set process.env before `await createOpencodeServer(...)` and restore
    // after it: afterFirstAwait reads 'amicus.db'. Named mutant "NODB": drop the withEngineDb wrapper:
    // atCall is undefined.
    expect(seen).toStrictEqual([{ atCall: 'amicus.db', presentAtCall: true, afterFirstAwait: undefined }]);
    expect(Object.prototype.hasOwnProperty.call(process.env, VAR)).toBe(false);
    // The handle says which file this engine uses, for the session's record.
    expect(server.engineDb).toBe('amicus.db');
  });

  it('a value the user exported is overridden for the spawn only, then restored', async () => {
    process.env[VAR] = '/home/u/their-opencode.db';
    await startServer(OK);
    expect(seen[0].atCall).toBe('amicus.db');
    expect(seen[0].afterFirstAwait).toBe('/home/u/their-opencode.db');
    expect(process.env[VAR]).toBe('/home/u/their-opencode.db');
  });

  it('engineDb: null starts the engine the old way, on the shared file: the env is untouched', async () => {
    const { server } = await startServer({ ...OK, engineDb: null });
    expect(seen[0]).toStrictEqual({ atCall: undefined, presentAtCall: false, afterFirstAwait: undefined });
    expect(server.engineDb).toBeNull();

    seen.length = 0;
    process.env[VAR] = '/home/u/their-opencode.db';
    await startServer({ ...OK, engineDb: null });
    expect(seen[0].atCall).toBe('/home/u/their-opencode.db');
  });

  it('an engineDb amicus never writes is refused before any engine starts', async () => {
    await expect(startServer({ ...OK, engineDb: '/tmp/elsewhere.db' })).rejects.toThrow(/engineDb/);
    expect(mockCreateOpencodeServer).not.toHaveBeenCalled();
    expect(Object.prototype.hasOwnProperty.call(process.env, VAR)).toBe(false);
  });

  it('a spawn that throws still leaves the env as it was', async () => {
    mockCreateOpencodeServer.mockImplementationOnce(() => { throw new Error('spawn refused'); });
    await expect(startServer(OK)).rejects.toThrow('spawn refused');
    expect(Object.prototype.hasOwnProperty.call(process.env, VAR)).toBe(false);
  });
});
