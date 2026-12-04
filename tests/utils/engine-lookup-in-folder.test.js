// tests/utils/engine-lookup-in-folder.test.js
'use strict';

/**
 * The engine lookup in src/utils/engine-path-first.js :: withEngineFirstOnPath keeps PATH entries
 * inside the working folder: with amicus installed inside the project it is run from, the engine
 * amicus placed on PATH there is the one put first, even when another engine is on PATH later (the
 * working folder is covered by engineFolderRefusal instead). The npm and claude lookups still skip
 * entries inside the working folder (program-path.js :: resolveOnPath). Real temp folders hold
 * inert stand-in files that nothing runs: the call under test only reads PATH.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { withEngineFirstOnPath } = require('../../src/utils/engine-path-first');
const { findProgram } = require('../../src/utils/program-path');
const sn = require('../../src/utils/same-name-notice');

/** Inert stand-ins for `name` in `dir`: a .cmd and an executable extensionless file, never run. */
function standIns(dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.cmd`), 'rem stand-in, not run\r\n');
  fs.writeFileSync(path.join(dir, name), '#!/bin/sh\nexit 0\n');
  fs.chmodSync(path.join(dir, name), 0o755);
}

let proj;
let other;
let own;
let saved;
beforeEach(() => {
  sn._resetForTests();
  proj = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-in-folder-proj-'));
  other = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-in-folder-global-'));
  own = path.join(proj, 'node_modules', 'opencode-x', 'bin');
  for (const n of ['opencode', 'npm', 'claude']) { standIns(own, n); standIns(other, n); }
  saved = process.cwd();
  process.chdir(proj);
});
afterEach(() => {
  process.chdir(saved);
  fs.rmSync(proj, { recursive: true, force: true });
  fs.rmSync(other, { recursive: true, force: true });
});

const env = () => ({ PATH: [own, other].join(path.delimiter), PATHEXT: '.CMD' });
const quiet = { write: () => {} };

test('amicus installed inside the working folder: its engine folder is put first, not a later one on PATH', () => {
  const e = env();
  let inside;
  withEngineFirstOnPath(() => { inside = e.PATH; }, { env: e });
  expect(inside.split(path.delimiter)[0]).toBe(own);
});

test.each(['npm', 'claude'])('the %s lookup still skips the entry inside the working folder', (name) => {
  const found = findProgram(name, { env: env(), stderr: quiet });
  expect(found).not.toBeNull();
  expect(path.dirname(found)).toBe(other);
});
