'use strict';

/**
 * BourbonDog/amicus issue 364: the doctor's 'opencode-config' row names the files an OpenCode 2 `permissions`
 * setting breaks the engine from. Which files those are is engine behaviour, so an engine bump could make the row
 * warn about nothing or miss a file. This canary runs scripts/probe-engine-config.js: every case on the pinned
 * engine, beside what the row says for the same files. No API key, $0. Integration tier.
 */

const { spawnSync } = require('child_process');
const path = require('path');

const PROBE = path.join(__dirname, '..', 'scripts', 'probe-engine-config.js');

test('the engine refuses exactly the configs doctor reports as errors (scripts/probe-engine-config.js)', () => {
  const r = spawnSync(process.execPath, [PROBE], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
    timeout: 400000,
    env: process.env, // the probe re-sandboxes itself (OUTER/INNER) regardless
  });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  const verdict = out.split(/\r?\n/).filter((l) => /^engine-config: (PASS|FAIL)( \(|$)/.test(l)).pop();
  if (verdict !== 'engine-config: PASS') { process.stderr.write(out); }
  expect(verdict).toBe('engine-config: PASS');
  expect(r.status).toBe(0);
}, 420000);
