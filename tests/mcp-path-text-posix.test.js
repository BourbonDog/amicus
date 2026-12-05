'use strict';
/**
 * The MCP text rule judges a path argument AS WRITTEN as well as resolved. On POSIX, resolving a written
 * `\\host\share\x` against a folder gives a local name below that folder, which is not network text; the
 * written value is. Here `path` is POSIX path on every host, so the POSIX behaviour runs on Windows too.
 * No filesystem call is made on the value (the touch spy below fails the test if one is).
 */
jest.mock('path', () => jest.requireActual('path').posix);

const { installFsTouchSpy } = require('./helpers/fs-touch-spy');

const REFUSAL = 'names a network or device path outside the allowed project roots; pass a local path, or add its root to AMICUS_PROJECT_ROOTS.';
const SHARE = '\\\\192.0.2.7\\share\\x.md';

test('POSIX resolve turns the written share into local text (the condition under test)', () => {
  const p = require('path');
  const { isRemoteRootText } = require('../src/utils/root-gate');
  expect(isRemoteRootText(p.resolve('/proj', SHARE), 'linux')).toBe(false);
  expect(isRemoteRootText(SHARE, 'linux')).toBe(true);
});

test.each([['briefingFile'], ['claudeReviewFile'], ['pack']])('mcpPathArgsError refuses a written share as %s, with no filesystem call', (key) => {
  const spy = installFsTouchSpy(['192.0.2.7']);
  let r;
  try { r = require('../src/mcp-path-args').mcpPathArgsError({ briefingFile: 'b.md', [key]: SHARE }, '/proj'); } finally { spy.uninstall(); }
  expect(spy.touches).toEqual([]);
  expect(r).toBe(`${key} ${REFUSAL}`);
});

test('agentPath refuses a written share by its text, with no filesystem call', () => {
  const spy = installFsTouchSpy(['192.0.2.7']);
  let r;
  try { r = require('../src/mcp-path-door').agentPath(SHARE, { label: 'briefingFile', base: '/proj' }); } finally { spy.uninstall(); }
  expect(spy.touches).toEqual([]);
  expect(r).toEqual({ ok: false, message: `briefingFile ${REFUSAL}` });
});
