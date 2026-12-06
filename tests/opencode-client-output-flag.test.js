'use strict';

/**
 * #218 PR 2 — startServer hands OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX to the
 * engine spawn, and to nothing else.
 *
 * The pinned SDK spreads process.env into the child inside createOpencodeServer
 * BEFORE its first await, so the flag must be present when the SDK function is
 * CALLED and must already be gone (or back to its ambient value) by the time the
 * function's promise settles. The probe's K6/K12/K13 rows are the wire-side
 * canary for the engine; this file is the unit pin for amicus's side.
 *
 * Harness copied from tests/server-start-duration-log.test.js — the SDK is
 * mocked as a virtual module and startServer is driven through its
 * `_createOpencodeServer` seam. config is mocked PARTIALLY: only getOutputBudget
 * is replaced, so buildServerOptions still runs the real buildProviderModels
 * against jest's hermetic config dir.
 */

const mockCreateOpencodeClient = jest.fn(() => ({ session: {} }));
const seen = [];
let throwOnSpawn = false;
const mockCreateOpencodeServer = jest.fn(async () => {
  const flag = process.env.OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX;
  if (throwOnSpawn) { throw new Error('spawn refused'); }
  const entry = { atCall: flag };
  seen.push(entry);
  await new Promise((r) => setImmediate(r));
  entry.afterFirstAwait = process.env.OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX;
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

jest.mock('../src/utils/config', () => {
  const actual = jest.requireActual('../src/utils/config');
  return { ...actual, getOutputBudget: jest.fn(() => null) };
});

const config = require('../src/utils/config');
const { startServer } = require('../src/opencode-client');
const FLAG = 'OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX';

const OK = {
  _hasOpencodeBinary: () => true,
  _createOpencodeServer: mockCreateOpencodeServer,
  _createClient: mockCreateOpencodeClient,
};

describe('startServer sets the engine output flag around the synchronous spawn', () => {
  const had = Object.prototype.hasOwnProperty.call(process.env, FLAG);
  const ambient = process.env[FLAG];

  beforeEach(() => {
    jest.clearAllMocks();
    seen.length = 0;
    throwOnSpawn = false;
    delete process.env[FLAG];
    config.getOutputBudget.mockReturnValue(null);
  });
  afterAll(() => {
    if (had) { process.env[FLAG] = ambient; } else { delete process.env[FLAG]; }
  });

  it('a configured budget is in process.env when the SDK is called, and gone before its promise settles', async () => {
    config.getOutputBudget.mockReturnValue(40000);
    await startServer(OK);
    // Named mutant "FLAGAFTERAWAIT": set process.env before `await
    // createOpencodeServer(...)` and restore after it — afterFirstAwait reads '40000'.
    // Named mutant "NOFLAG": drop the withOutputTokenFlag wrapper — atCall is undefined.
    // toStrictEqual: an absent afterFirstAwait (mock never reached its second read) must not pass as undefined.
    expect(seen).toStrictEqual([{ atCall: '40000', afterFirstAwait: undefined }]);
    expect(Object.prototype.hasOwnProperty.call(process.env, FLAG)).toBe(false);
  });

  it('reads config ONCE and hands the same budget to the descriptor and the flag (#218 PR 3)', async () => {
    const spy = jest.spyOn(config, 'buildProviderModels');
    config.getOutputBudget.mockReturnValue(40000);
    const { server } = await startServer(OK);
    // #218 PR 3 (council #232 r1 B3): the same one read also rides the handle, so a
    // death report names the reservation this engine was spawned with.
    expect(server.outputBudget).toBe(40000);
    // toHaveBeenCalledTimes(1) pins startServer's own explicit read through the
    // mocked export — its single call to config.getOutputBudget. It cannot see
    // a call buildProviderModels makes internally, because that call reaches
    // the module's real (unmocked) lexical getOutputBudget, not this spy.
    expect(config.getOutputBudget).toHaveBeenCalledTimes(1);
    // Named mutant "DOUBLEREAD": drop `outputBudget` from the spread startServer
    // hands buildServerOptions — buildProviderModels then receives `undefined`
    // instead of 40000 as its second argument, so this assertion fails.
    expect(spy).toHaveBeenCalledWith(expect.any(Array), 40000);
    expect(seen[0].atCall).toBe('40000');
    spy.mockRestore();
  });

  it('with no budget, the env is untouched — an ambient flag the user exported reaches the spawn as-is', async () => {
    process.env[FLAG] = '64000';
    const { server } = await startServer(OK);
    expect(seen).toEqual([{ atCall: '64000', afterFirstAwait: '64000' }]);
    expect(process.env[FLAG]).toBe('64000');
    // The value that governed THIS spawn rides the handle beside the budget, so the
    // death report names it rather than the engine's default (council #232 r3 B1).
    expect(server.ambientOutputTokenFlag).toBe('64000'); // named mutant "AMBIENTNOTSTAMPED"
  });

  it('with a budget, an ambient flag is overridden for the spawn and restored afterwards', async () => {
    process.env[FLAG] = '64000';
    config.getOutputBudget.mockReturnValue(40000);
    const { server } = await startServer(OK);
    expect(seen).toEqual([{ atCall: '40000', afterFirstAwait: '64000' }]);
    expect(process.env[FLAG]).toBe('64000');
    // The budget overrode the ambient value for the spawn, so there is no ambient
    // value to name — the budget clause is the whole story.
    expect(server.ambientOutputTokenFlag).toBeNull();
  });

  it('a spawn failure still restores the env before the rejection is seen, and the error propagates', async () => {
    config.getOutputBudget.mockReturnValue(40000);
    throwOnSpawn = true;
    await expect(startServer(OK)).rejects.toThrow('spawn refused');
    expect(Object.prototype.hasOwnProperty.call(process.env, FLAG)).toBe(false);
  });

  it('a malformed budget sets nothing (the engine would fall back to 32000 silently)', async () => {
    config.getOutputBudget.mockReturnValue(null); // normalizeOutputBudget already rejected it
    const { server } = await startServer(OK);
    expect(seen[0].atCall).toBeUndefined();
    // The handle carries the unset value, so the death report says "unset" rather
    // than naming a budget nothing reserved (council #232 r1 B3).
    expect(server.outputBudget).toBeNull();
    // No ambient flag in this env either (beforeEach deletes it), so nothing to name.
    expect(server.ambientOutputTokenFlag).toBeNull();
  });

  // #309 Task 1: a caller can start an engine at an explicit budget (the length retry).
  it('an explicit outputBudget wins over config for the flag, the descriptor and the handle', async () => {
    const spy = jest.spyOn(config, 'buildProviderModels');
    config.getOutputBudget.mockReturnValue(null);
    const { server } = await startServer({ ...OK, outputBudget: 64000 });
    expect(seen[0].atCall).toBe('64000');
    expect(spy).toHaveBeenCalledWith(expect.any(Array), 64000);
    expect(server.outputBudget).toBe(64000);
    expect(server.ambientOutputTokenFlag).toBeNull();
    spy.mockRestore();
  });

  it('with no explicit outputBudget the config value still governs', async () => {
    config.getOutputBudget.mockReturnValue(48000);
    const { server } = await startServer(OK);
    // Named mutant "EXPLICITALWAYS": read `options.outputBudget` without the `undefined` check
    // (outputBudget becomes undefined here, so the handle no longer carries the config value).
    expect(server.outputBudget).toBe(48000);
  });

  it('a malformed explicit outputBudget is refused, not floored to the default', async () => {
    // Named mutant "NOVALIDATE": drop the normalizeOutputBudget check on the explicit value -
    // 0 and '64000' would be spawned with (or silently ignored) instead of rejecting.
    await expect(startServer({ ...OK, outputBudget: 0 })).rejects.toThrow(/outputBudget/);
    await expect(startServer({ ...OK, outputBudget: '64000' })).rejects.toThrow(/outputBudget/);
    expect(mockCreateOpencodeServer).not.toHaveBeenCalled();
  });
});
