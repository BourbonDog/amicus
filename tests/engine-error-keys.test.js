'use strict';

/**
 * Issue 377: what the ENGINE says when it will not start, or will not make a session, is masked before it becomes the
 * reason a run gives. Measured on engine 1.19.6: an opencode.json with a syntax error makes it print the whole file with
 * `{env:NAME}` already replaced by the key, and the SDK puts what the engine printed into its error.
 *
 * Named mutants (src/opencode-client.js):
 *   STARTERRORRAW    rethrow the start error unchanged        -> reds 'an engine that will not start …'.
 *   SESSIONERRORRAW  throw `result.error.message` unmasked    -> reds 'a session that is refused …'.
 */

const mockCreateOpencodeServer = jest.fn();
jest.mock('@opencode-ai/sdk', () => ({
  createOpencodeClient: jest.fn(() => ({})),
  createOpencodeServer: mockCreateOpencodeServer,
  __esModule: true,
  default: { createOpencodeClient: jest.fn(() => ({})), createOpencodeServer: mockCreateOpencodeServer },
}), { virtual: true });

const { startServer, createSession } = require('../src/opencode-client');

const KEY = 'made-up-key-of-letters';
const OK = { _hasOpencodeBinary: () => true, _prepareEngine: async () => ({}), _createOpencodeServer: mockCreateOpencodeServer, _createClient: jest.fn() };
const PRINTED = (key) => `Server exited with code 1\nServer output: Error: Config file at C:\\u\\opencode.json is not valid JSON(C):\n--- JSONC Input ---\n{ "apiKey": "${key}" } oops\n--- End ---`;

let before;
beforeEach(() => { before = process.env.PARALLEL_API_KEY; process.env.PARALLEL_API_KEY = KEY; });
afterEach(() => { if (before === undefined) { delete process.env.PARALLEL_API_KEY; } else { process.env.PARALLEL_API_KEY = before; } });

test('an engine that will not start: its own words, without the key', async () => {
  const err = Object.assign(new Error(PRINTED(KEY)), { code: 'EMADEUP' });
  expect(err.stack).toContain(KEY); // Node writes the message into the stack too
  mockCreateOpencodeServer.mockRejectedValueOnce(err);
  const thrown = await startServer(OK).catch((e) => e);
  expect(thrown).toBe(err); // the same error, code and all
  expect(thrown.code).toBe('EMADEUP');
  expect(thrown.message).toBe(PRINTED('<redacted>'));
  expect(thrown.stack).not.toContain(KEY);
});

test.each([undefined, 'a string', null])('a start that rejects with %p still rejects with it', async (reason) => {
  mockCreateOpencodeServer.mockRejectedValueOnce(reason);
  await expect(startServer(OK)).rejects.toBe(reason);
});

test('a session that is refused: the engine\'s message, without the key', async () => {
  const client = { session: { create: async () => ({ error: { message: `refused for ${KEY}` } }) } };
  await expect(createSession(client)).rejects.toThrow('refused for <redacted>');
});
