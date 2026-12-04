'use strict';

/**
 * Fails any unit test that sent, or tried to send, a real signal (wired via jest.config.js
 * setupFilesAfterEnv; unit runs only). tests/setup/hermetic-config-dir.js replaces process.kill with a
 * guard that passes a probe (signal 0) through and refuses every other signal, recording the attempt in
 * a closure there, readable only through the frozen globalThis.__amicusSignalLog (no test can empty or
 * replace it). Production code often catches that refusal (a best-effort kill),
 * so the throw alone would not fail the test; the checks below do: after each test, and once more after
 * the file's last test (an attempt made by fire-and-forget work that outlived its test). The record is
 * append-only; only tests/hermetic-signal-guard.test.js, which makes attempts on purpose, may
 * acknowledge them. An attempt made after the file's afterAll is beyond any check.
 */

const GUARD_TEST = /[\\/]tests[\\/]hermetic-signal-guard\.test\.js$/;
let checked = 0; // attempts already reported or acknowledged

const unseen = () => {
  const log = globalThis.__amicusSignalLog; // frozen, read-only (tests/setup/hermetic-config-dir.js)
  const out = log.since(checked);
  checked = log.count();
  return out;
};

/** The guard's own test only: the attempts since the last check, acknowledged. */
function takeRefusedSignals() {
  const at = (typeof expect === 'function' && expect.getState && expect.getState().testPath) || '';
  if (!GUARD_TEST.test(at)) { throw new Error('only tests/hermetic-signal-guard.test.js may acknowledge a refused signal'); }
  return unseen();
}

/** Throws, naming each attempt, when any real signal was attempted since the last check. */
function assertNoRefusedSignals() {
  const seen = unseen();
  if (seen.length) {
    throw new Error(`A unit test reached a real signal (mock process.kill instead): ${seen.map((s) => `${String(s.pid)} ${String(s.signal)}`).join(', ')}`);
  }
}

if (typeof afterEach === 'function' && !globalThis.__amicusSignalCheckInstalled) {
  const installed = {};
  for (const [name, hook] of Object.entries({ afterEach, afterAll })) { hook(assertNoRefusedSignals); installed[name] = true; }
  globalThis.__amicusSignalCheckInstalled = installed;
}

module.exports = { takeRefusedSignals, assertNoRefusedSignals };
