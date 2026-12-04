// tests/engine-project-config-canary.integration.test.js
'use strict';

/**
 * Keyless, $0 engine canary: the pinned engine honours OPENCODE_DISABLE_PROJECT_CONFIG, which
 * amicus sets around every engine spawn unless the project is trusted
 * (src/utils/project-config-trust.js :: withProjectConfigFlag). Two engine starts via
 * scripts/probe-project-config-canary.js; no session, no prompt, no model.
 *
 * The probe's environment is built here with buildKeylessEnv (every provider key variable, the
 * engine's own credential channels and the real home removed or repointed), on top of the
 * wrapper scripts/run-integration-keyless.js that CI already runs this file under.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { buildKeylessEnv } = require('../scripts/run-integration-keyless');

const PROBE = path.join(__dirname, '..', 'scripts', 'probe-project-config-canary.js');
const TIMEOUT_MS = 120000;

let sandboxHome;

beforeAll(() => {
  sandboxHome = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-pc-canary-home-'));
  for (const sub of [['.local', 'share'], ['.config'], ['AppData', 'Roaming']]) {
    fs.mkdirSync(path.join(sandboxHome, ...sub), { recursive: true });
  }
});

afterAll(() => {
  try { fs.rmSync(sandboxHome, { recursive: true, force: true }); } catch { /* best-effort */ }
});

function probe(trustValue) {
  const env = buildKeylessEnv(process.env, sandboxHome);
  delete env.AMICUS_TRUST_PROJECT_CONFIG;
  delete env.AMICUS_UNDER_MCP_SERVER;
  delete env.OPENCODE_DISABLE_PROJECT_CONFIG;
  if (trustValue !== undefined) { env.AMICUS_TRUST_PROJECT_CONFIG = trustValue; }
  const r = spawnSync(process.execPath, [PROBE], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: TIMEOUT_MS, killSignal: 'SIGKILL', env,
  });
  const line = `${r.stdout || ''}`.split(/\r?\n/).find((l) => l.startsWith('PROBE_PC_JSON '));
  if (!line) {
    throw new Error(`probe-project-config-canary.js printed no PROBE_PC_JSON line.\nstatus: ${r.status}\nstderr:\n${r.stderr || '(empty)'}`);
  }
  return JSON.parse(line.slice('PROBE_PC_JSON '.length));
}

test('untrusted (the default): the pinned engine does not load the project opencode.json', () => {
  const r = probe(undefined);
  expect(r.trusted).toBe(false);
  expect(r.instructions).not.toContain(r.mark);
}, 130000);

test('trusted: the same fixture IS loaded, so the first test measured the switch, not a dead fixture', () => {
  const r = probe('1');
  expect(r.trusted).toBe(true);
  expect(r.instructions).toContain(r.mark);
}, 130000);
