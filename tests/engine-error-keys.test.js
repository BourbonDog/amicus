'use strict';

/**
 * Issue 377: what the ENGINE says when it will not start, or will not make a session, is masked before it becomes the
 * reason a run gives. Measured on engine 1.19.6: an opencode.json with a syntax error makes it print the whole file with
 * `{env:NAME}` already replaced by the key, and the SDK puts what the engine printed into its error. The texts below are
 * the engine's own, with a shorter path and made-up secrets of no known shape, held by no variable amicus knows.
 *
 * Named mutants:
 *   SESSIONERRORRAW  src/opencode-client.js: throw `result.error.message` unmasked  -> reds 'a session that is refused …'.
 *   STARTERRORRAW    src/opencode-client.js: drop the maskStartError call            -> reds every 'an engine that will not start …'.
 *   STARTSTACKRAW    src/utils/engine-start-error.js: drop the `err.stack` line      -> reds the same.
 *   FIRSTMARKER      src/utils/engine-start-error.js: `indexOf` for `lastIndexOf`    -> reds 'a file that holds the markers itself'.
 */

const mockCreateOpencodeServer = jest.fn();
jest.mock('@opencode-ai/sdk', () => ({
  createOpencodeClient: jest.fn(() => ({})),
  createOpencodeServer: mockCreateOpencodeServer,
  __esModule: true,
  default: { createOpencodeClient: jest.fn(() => ({})), createOpencodeServer: mockCreateOpencodeServer },
}), { virtual: true });

const { spawnSync } = require('child_process');
const { startServer, createSession } = require('../src/opencode-client');

const HELD = 'made-up-key-of-letters';
const TYPED = 'typedinsecret';
const OK = { _hasOpencodeBinary: () => true, _prepareEngine: async () => ({}), _createOpencodeServer: mockCreateOpencodeServer, _createClient: jest.fn() };
const HEAD = 'Server exited with code 1\nServer output: Warning: OPENCODE_SERVER_PASSWORD is not set; server is unsecured.\n\u001b[91m\u001b[1mError: \u001b[0m';
const BAD = `${HEAD}Config file at C:\\u\\.config\\opencode\\opencode.json is not valid JSON(C): \n`;
const LEFT_OUT = '(what the file says is left out here, because it can hold keys)\n';

let before;
beforeEach(() => { before = process.env.PARALLEL_API_KEY; process.env.PARALLEL_API_KEY = HELD; });
afterEach(() => { if (before === undefined) { delete process.env.PARALLEL_API_KEY; } else { process.env.PARALLEL_API_KEY = before; } });

test.each([
  ['a missing comma',
    `${BAD}--- JSONC Input ---\n{\n  "provider": { "x": { "options": {\n    "apiKey": "${TYPED}"\n    "baseURL": "http://${TYPED}.test"\n  } } }\n}\n\n--- Errors ---\nCommaExpected at line 4, column 5\n   Line 4:     "baseURL": "http://${TYPED}.test"\n              ^\n--- End ---\r\n`,
    `${BAD}${LEFT_OUT}CommaExpected at line 4, column 5`],
  ['two mistakes in a file with Windows line ends',
    `${BAD}--- JSONC Input ---\n{ "apiKey": "${TYPED}\r\n\n--- Errors ---\nUnexpectedEndOfString at line 1, column 13\n   Line 1: { "apiKey": "${TYPED}\r\n                      ^\nCloseBraceExpected at line 1, column 27\n   Line 1: { "apiKey": "${TYPED}\r\n                                    ^\n--- End ---\r\n`,
    `${BAD}${LEFT_OUT}UnexpectedEndOfString at line 1, column 13\nCloseBraceExpected at line 1, column 27`],
  ['a file that holds the markers itself',
    `${BAD}--- JSONC Input ---\n{\n--- Errors ---\n--- End ---\n${TYPED} at line 1, column 2\n  "apiKey": "${TYPED}" oops\n}\n\n--- Errors ---\nInvalidSymbol at line 4, column 29\n   Line 4:   "apiKey": "${TYPED}" oops\n                                      ^\n--- End ---\r\n`,
    `${BAD}${LEFT_OUT}InvalidSymbol at line 4, column 29`],
  ['a text that stops before the end marker', `${BAD}--- JSONC Input ---\n{ "apiKey": "${TYPED}`, `${BAD}${LEFT_OUT}`.trimEnd()],
  ['a value of the wrong type',
    `${HEAD}Configuration is invalid at C:\\u\\opencode.json\n↳ Expected string | undefined, got 5 model\n↳ Expected "manual" | "auto" | "disabled", got "${TYPED} \\"x" share\n↳ Expected string | undefined, got ["${TYPED}"] provider.x.options.apiKey\r\n`,
    `${HEAD}Configuration is invalid at C:\\u\\opencode.json\n↳ Expected string | undefined, got 5 model\n↳ Expected "manual" | "auto" | "disabled", got "(left out)" share\n↳ Expected string | undefined, got ["(left out)"] provider.x.options.apiKey\r\n`],
  ['the other sentences that quote a value (their wording read in the engine 1.19.6 program)',
    `${HEAD}Configuration is invalid at C:\\u\\opencode.json\n↳ Invalid data "${TYPED}, got it" share\n↳ Unexpected key with value {"k":"${TYPED}"} provider.x\n↳ Expected exactly one member to match the input {"apiKey":"${TYPED}"} provider.x.options\n↳ Missing key model\r\n`,
    `${HEAD}Configuration is invalid at C:\\u\\opencode.json\n↳ Invalid data "(left out)" share\n↳ Unexpected key with value {"(left out)":"(left out)"} provider.x\n↳ Expected exactly one member to match the input {"(left out)":"(left out)"} provider.x.options\n↳ Missing key model\r\n`],
  ['a key amicus holds, outside a quoted file', `${HEAD}refused ${HELD}`, `${HEAD}refused <redacted>`],
  ['a text with nothing to hide', `${HEAD}database is locked`, `${HEAD}database is locked`],
])('an engine that will not start: %s', async (_name, printed, want) => {
  const err = Object.assign(new Error(printed), { code: 'EMADEUP' });
  expect(err.stack).toContain(printed); // once read, the stack keeps the message
  mockCreateOpencodeServer.mockRejectedValueOnce(err);
  const thrown = await startServer(OK).catch((e) => e);
  expect(thrown).toBe(err); // the same error, code and all
  expect(thrown.code).toBe('EMADEUP');
  expect(thrown.message).toBe(want);
  expect(thrown.stack).toMatch(/\n\s+at .*engine-error-keys\.test\.js/); // still says where
  expect(thrown.stack.startsWith(`Error: ${want}\n`)).toBe(true);
  for (const secret of [HELD, TYPED]) { expect(thrown.message + thrown.stack).not.toContain(secret); }
});

// Named mutant "STARTERRORLOST": drop the try in src/utils/engine-start-error.js :: maskStartError; reddens these.
test.each([
  ['an Error whose message only has a getter', () => Object.defineProperty(new Error('x'), 'message', { get: () => 'gone' })],
  ['a frozen Error', () => Object.freeze(new Error('gone'))],
  ['an Error with no message', () => Object.assign(new Error('x'), { message: undefined })],
])('a start error that cannot be changed is still the one that arrives: %s', async (_name, make) => {
  const err = make();
  mockCreateOpencodeServer.mockRejectedValueOnce(err);
  expect(await startServer(OK).catch((e) => e)).toBe(err);
});

// In a plain node: jest has an Error of its own, which a DOMException is not an instance of.
test('a start error that cannot be changed is still the one that arrives: a DOMException, as an abort signal gives', () => {
  const script = `const { maskStartError } = require(process.argv[1]); const err = new DOMException('gone', 'AbortError');
    maskStartError(err); console.log(err instanceof Error, err.name, err.message);`;
  const run = spawnSync(process.execPath, ['-e', script, require.resolve('../src/utils/engine-start-error')], { encoding: 'utf8' });
  expect([run.stdout.trim(), run.stderr]).toEqual(['true AbortError gone', '']);
});

test.each([undefined, 'a string', null])('a start that rejects with %p still rejects with it', async (reason) => {
  mockCreateOpencodeServer.mockRejectedValueOnce(reason);
  await expect(startServer(OK)).rejects.toBe(reason);
});

test('a session that is refused: the engine\'s message, without the key', async () => {
  const client = { session: { create: async () => ({ error: { message: `refused for ${HELD}` } }) } };
  await expect(createSession(client)).rejects.toThrow('refused for <redacted>');
});
