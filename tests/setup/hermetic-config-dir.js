'use strict';

/**
 * Global hermetic baseline for the unit suite (wired via jest.config.js setupFiles;
 * omitted for the integration rails, which manage their own credential env).
 *
 * getConfigDir() (src/utils/config.js) and getEnvPath() (src/utils/api-key-store.js)
 * read AMICUS_CONFIG_DIR / AMICUS_ENV_DIR straight from process.env, so pinning them
 * here — before the test framework loads, once per test file — guarantees no test can
 * read or write the developer's real ~/.config/amicus or its .env keys.
 *
 * Scoped to a per-worker scratch dir that is reset at the start of every test file, so
 * nothing leaks across files, across runs, or into real config. The dir sits inside this
 * run's own folder (made by tests/setup/global-setup.js, removed by its teardown), so two
 * runs at once never share one (B-CI-19). Set unconditionally, so a
 * value exported in the developer's shell never reaches a unit test; a test that pins its
 * own dir (the 40+ that already do) sets it after this file runs and still wins. The
 * integration rails do not load this file (jest.config.js) and manage their own env.
 *
 * This closes the config/keys-dir door only. It does NOT sandbox os.homedir()-based
 * reads (OpenCode auth.json); that credential door is handled separately by the
 * parent-process scrub in scripts/run-integration-keyless.js.
 */
const os = require('os');
const path = require('path');
const fs = require('fs');

const { RUN_DIR_ENV } = require('./run-isolation');

const workerId = process.env.JEST_WORKER_ID || '0';
const runDir = process.env[RUN_DIR_ENV];
// Without the global setup (another jest config) fall back to a folder of this process's own: never one
// another run could share.
const scratch = runDir
  ? path.join(runDir, `w${workerId}`)
  : path.join(os.tmpdir(), `amicus-hermetic-p${process.pid}-w${workerId}`);

// Reset to empty at the start of each file: clears any config a prior file in this
// worker wrote, and bounds the footprint to one reused dir per worker.
fs.rmSync(scratch, { recursive: true, force: true });
fs.mkdirSync(scratch, { recursive: true });

// Set unconditionally: a value exported in the developer's shell (possibly the real folders) must never
// reach a unit test. A test file that needs its own folder sets it after this runs, and still wins.
process.env.AMICUS_CONFIG_DIR = scratch; // the config folder, and the process-record folder inside it
process.env.AMICUS_ENV_DIR = scratch;
// The machine token (src/utils/machine-token.js) has its own override, separate from AMICUS_CONFIG_DIR on
// purpose (a synced config folder must never move it): pinned here too, so no test writes the real one.
// Behind these pins, src/utils/test-write-guard.js refuses the real default folders inside a test run.
process.env.AMICUS_MACHINE_TOKEN_DIR = path.join(scratch, 'machine-token');

// The engine's own search variables (src/utils/web-search.js) decide what a council task run may do: one exported in
// the developer's shell must never reach a unit test. A test that needs one sets it after this runs.
// Named mutant "SEARCHVARLEAKS": drop the delete; reddens tests/test-run-isolation.test.js "a search variable exported in the shell never reaches a test file (#376)".
for (const name of ['OPENCODE_ENABLE_PARALLEL', 'OPENCODE_EXPERIMENTAL_PARALLEL', 'OPENCODE_ENABLE_EXA', 'OPENCODE_EXPERIMENTAL_EXA',
  'OPENCODE_EXPERIMENTAL', 'OPENCODE_WEBSEARCH_PROVIDER']) { delete process.env[name]; }

// No unit test may send a real signal to any process: process.kill passes a probe (signal 0, which
// delivers nothing) through and refuses every other signal, unless a test has replaced it with its own
// mock (jest.spyOn), which then sees every call. The pids in fixtures are numbers that may name real
// processes on the machine running the suite. Each refused attempt is recorded; tests/setup/no-real-signal.js
// fails the test in a global afterEach, even when production code caught the refusal.
// The attempts are kept in this closure; tests see them only through a frozen, read-only log that cannot
// be replaced or emptied (tests/setup/no-real-signal.js).
const realKill = process.kill.bind(process);
const attempts = [];
Object.defineProperty(globalThis, '__amicusSignalLog', {
  value: Object.freeze({ count: () => attempts.length, since: (i) => attempts.slice(i).map((a) => ({ ...a })) }),
  writable: false, configurable: false, enumerable: false,
});
process.kill = function hermeticKill(pid, signal) {
  if (signal === 0) { return realKill(pid, 0); }
  attempts.push({ pid, signal: signal === undefined ? 'SIGTERM' : signal });
  const err = new Error(`a unit test tried to send ${String(signal)} to a real process; mock process.kill instead`);
  err.code = 'ETESTSIGNAL';
  throw err;
};
