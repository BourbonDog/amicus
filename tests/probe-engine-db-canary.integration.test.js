'use strict';

/**
 * BourbonDog/amicus issue 364 step 1, the ENGINE side: the engines amicus starts keep their sessions in amicus's own
 * database file (`<data>/opencode/amicus.db`), leave the shared opencode.db alone, and keep working when the shared
 * file is one they cannot open (the OpenCode 2 hazard). That rests on the engine reading OPENCODE_DB from its spawn
 * env, an engine behaviour amicus does not control: an engine bump that drops it would silently put amicus back on
 * the shared file. This canary runs scripts/probe-engine-db.js, which starts every engine through amicus's own
 * startServer, so it also pins the wrapper end to end (the unit pin is tests/opencode-client-engine-db.test.js).
 *
 * Four engine starts on the probe's own cold sandbox HOME, a local capture server as the provider, no API key, $0.
 * Integration tier: CI's keyless job runs it on every push. The probe bounds its own run at 330 s and prints a FAIL
 * verdict when it runs out (scripts/probe-engine-db.js :: RUN_DEADLINE_MS), so the 400 s spawn timeout below always
 * leaves a verdict line to read (council PR 365 round 2, D4).
 */

const { spawnSync } = require('child_process');
const path = require('path');

const PROBE = path.join(__dirname, '..', 'scripts', 'probe-engine-db.js');

test('amicus\'s engines use amicus.db and leave the shared opencode.db alone (scripts/probe-engine-db.js)', () => {
  const r = spawnSync(process.execPath, [PROBE], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
    timeout: 400000,
    env: process.env, // the probe re-sandboxes itself (OUTER/INNER) regardless
  });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  const verdict = out.split(/\r?\n/).filter((l) => /^engine-db: (PASS|FAIL)( \(|$)/.test(l)).pop();
  if (verdict !== 'engine-db: PASS') { process.stderr.write(out); }
  expect(verdict).toBe('engine-db: PASS');
  expect(r.status).toBe(0);
}, 420000);
