'use strict';

/**
 * startServer sets OPENCODE_DISABLE_PROJECT_CONFIG around the synchronous spawn only, unless the
 * project is trusted (src/utils/project-config-trust.js :: withProjectConfigFlag), beside the
 * existing output-token flag. Harness copied from tests/opencode-client-output-flag.test.js.
 */

const mockCreateOpencodeClient = jest.fn(() => ({ session: {} }));
const seen = [];
let throwOnSpawn = false;
const mockCreateOpencodeServer = jest.fn(async () => {
  const atCall = process.env.OPENCODE_DISABLE_PROJECT_CONFIG;
  const tokensAtCall = process.env.OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX;
  if (throwOnSpawn) { throw new Error('spawn refused'); }
  const entry = { atCall, tokensAtCall };
  seen.push(entry);
  await new Promise((r) => setImmediate(r));
  entry.afterFirstAwait = process.env.OPENCODE_DISABLE_PROJECT_CONFIG;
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
const { logger } = require('../src/utils/logger');
const { startServer } = require('../src/opencode-client');
const trust = require('../src/utils/project-config-trust');

const OK = {
  _hasOpencodeBinary: () => true,
  _createOpencodeServer: mockCreateOpencodeServer,
  _createClient: mockCreateOpencodeClient,
};
const VARS = ['OPENCODE_DISABLE_PROJECT_CONFIG', 'AMICUS_TRUST_PROJECT_CONFIG', 'AMICUS_UNDER_MCP_SERVER',
  'OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX'];

describe('startServer and project-level engine configuration', () => {
  const ambient = {};
  beforeAll(() => { for (const k of VARS) { ambient[k] = process.env[k]; } });
  beforeEach(() => {
    jest.clearAllMocks();
    seen.length = 0;
    throwOnSpawn = false;
    for (const k of VARS) { delete process.env[k]; }
    trust.setCliTrustFlag(null);
    trust.resetProblemsSurfaced();
    config.getOutputBudget.mockReturnValue(null);
  });
  afterAll(() => {
    for (const k of VARS) { if (ambient[k] === undefined) { delete process.env[k]; } else { process.env[k] = ambient[k]; } }
    trust.setCliTrustFlag(null);
  });

  it('untrusted: "1" at the call, gone before the promise settles, and stamped on the handle', async () => {
    const { server } = await startServer(OK);
    expect(seen).toStrictEqual([{ atCall: '1', tokensAtCall: undefined, afterFirstAwait: undefined }]);
    expect(Object.prototype.hasOwnProperty.call(process.env, 'OPENCODE_DISABLE_PROJECT_CONFIG')).toBe(false);
    expect(server.projectConfigTrusted).toBe(false);
  });

  it('untrusted with an ambient "0": "1" at the call, "0" again afterwards', async () => {
    process.env.OPENCODE_DISABLE_PROJECT_CONFIG = '0';
    await startServer(OK);
    expect(seen[0].atCall).toBe('1');
    expect(seen[0].afterFirstAwait).toBe('0');
    expect(process.env.OPENCODE_DISABLE_PROJECT_CONFIG).toBe('0');
  });

  it('trusted by the env var: the variable is not set, and the handle says trusted', async () => {
    process.env.AMICUS_TRUST_PROJECT_CONFIG = '1';
    const { server } = await startServer(OK);
    expect(seen[0].atCall).toBeUndefined();
    expect(server.projectConfigTrusted).toBe(true);
  });

  it('trusted, but the user environment sets OPENCODE_DISABLE_PROJECT_CONFIG=1: kept, and the handle says not trusted', async () => {
    process.env.AMICUS_TRUST_PROJECT_CONFIG = '1';
    process.env.OPENCODE_DISABLE_PROJECT_CONFIG = '1';
    const { server } = await startServer(OK);
    expect(seen[0].atCall).toBe('1');
    expect(server.projectConfigTrusted).toBe(false);
    expect(process.env.OPENCODE_DISABLE_PROJECT_CONFIG).toBe('1');
  });

  describe('a trust setting that was not applied is never silent', () => {
    const SENTENCE = trust.formatIgnoredNotice({ kinds: [], problem: trust.PROBLEMS.envValue });
    let writes;
    let spy;
    beforeEach(() => {
      writes = [];
      spy = jest.spyOn(process.stderr, 'write').mockImplementation((s) => { writes.push(String(s)); return true; });
    });
    afterEach(() => { spy.mockRestore(); trust.resetProblemsSurfaced(); });

    it('a malformed opt-in: logger.warn carries the sentence, and stderr gets it once per process', async () => {
      process.env.AMICUS_TRUST_PROJECT_CONFIG = 'yes';
      const { server } = await startServer(OK);
      await startServer(OK);
      expect(server.projectConfigTrusted).toBe(false);
      expect(logger.warn).toHaveBeenCalledWith(SENTENCE);
      expect(logger.warn).toHaveBeenCalledTimes(2);
      expect(writes.filter((w) => w.includes('The trust setting was not applied'))).toEqual([`${SENTENCE}\n`]);
    });

    it('already surfaced by the CLI notice: logger.warn only, no second stderr line', async () => {
      process.env.AMICUS_TRUST_PROJECT_CONFIG = 'yes';
      trust.markProblemSurfaced(trust.PROBLEMS.envValue);
      await startServer(OK);
      expect(logger.warn).toHaveBeenCalledWith(SENTENCE);
      expect(writes.filter((w) => w.includes('The trust setting was not applied'))).toEqual([]);
    });

    it('a later, different problem is still written once (the latch is per sentence)', async () => {
      process.env.AMICUS_TRUST_PROJECT_CONFIG = 'yes';
      await startServer(OK);
      await startServer(OK);
      process.env.AMICUS_TRUST_PROJECT_CONFIG = '1';
      process.env.OPENCODE_DISABLE_PROJECT_CONFIG = '1';
      await startServer(OK);
      await startServer(OK);
      const notApplied = writes.filter((w) => w.includes('The trust setting was not applied'));
      expect(notApplied).toEqual([
        `${SENTENCE}\n`,
        `${trust.formatIgnoredNotice({ kinds: [], problem: trust.PROBLEMS.engineEnvSet })}\n`,
      ]);
    });

    it('no problem: nothing is logged or written', async () => {
      await startServer(OK);
      expect(logger.warn).not.toHaveBeenCalled();
      expect(writes.filter((w) => w.includes('project-level engine configuration'))).toEqual([]);
    });
  });

  it('both flags ride the same synchronous spawn', async () => {
    config.getOutputBudget.mockReturnValue(40000);
    await startServer(OK);
    expect(seen[0].atCall).toBe('1');
    expect(seen[0].tokensAtCall).toBe('40000');
  });

  it('a spawn failure restores the env and propagates', async () => {
    throwOnSpawn = true;
    await expect(startServer(OK)).rejects.toThrow('spawn refused');
    expect(Object.prototype.hasOwnProperty.call(process.env, 'OPENCODE_DISABLE_PROJECT_CONFIG')).toBe(false);
  });
});
