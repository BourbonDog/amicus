// tests/engine-command-sdk.test.js
'use strict';

/**
 * src/utils/engine-path-first.js :: ENGINE_COMMAND is the name the engine-folder check and the
 * engine lookup use; the installed SDK starts the engine by a name written in its own source. This
 * pins the two together by reading the SDK's source text (node_modules/@opencode-ai/sdk/dist/server.js):
 * it is a text check of one pinned SDK version, not a run, so an SDK that builds the name some other
 * way would need this test rewritten, not just re-pinned.
 */
const fs = require('fs');
const path = require('path');
const { ENGINE_COMMAND } = require('../src/utils/engine-path-first');

const SERVER = path.join(__dirname, '..', 'node_modules', '@opencode-ai', 'sdk', 'dist', 'server.js');

test('the SDK starts the engine through cross-spawn by the name ENGINE_COMMAND', () => {
  const text = fs.readFileSync(SERVER, 'utf8');
  expect(text).toMatch(/^import launch from "cross-spawn";$/m);
  const launches = [...text.matchAll(/\blaunch\(\s*[`'"]([^`'"]+)[`'"]/g)].map((m) => m[1]);
  expect(launches.length).toBeGreaterThan(0); // the server and the TUI launcher
  expect([...new Set(launches)]).toEqual([ENGINE_COMMAND]);
});
