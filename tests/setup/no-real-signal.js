'use strict';

/**
 * Fails any unit test that sent, or tried to send, a real signal (wired via jest.config.js
 * setupFilesAfterEnv; unit runs only). tests/setup/hermetic-config-dir.js replaces process.kill with a
 * guard that passes a probe (signal 0) through and refuses every other signal, recording the attempt in
 * globalThis.__amicusRefusedSignals. Production code often catches that refusal (a best-effort kill),
 * so the throw alone would not fail the test; the afterEach below does.
 */

/** @returns {Array<{pid: unknown, signal: unknown}>} the attempts recorded since the last call, cleared */
function takeRefusedSignals() {
  const list = globalThis.__amicusRefusedSignals || [];
  return list.splice(0, list.length);
}

/** Throws, naming each attempt, when any real signal was attempted since the last check; clears them. */
function assertNoRefusedSignals() {
  const seen = takeRefusedSignals();
  if (seen.length) {
    throw new Error(`A unit test reached a real signal (mock process.kill instead): ${seen.map((s) => `${String(s.pid)} ${String(s.signal)}`).join(', ')}`);
  }
}

if (typeof afterEach === 'function' && !globalThis.__amicusSignalCheckInstalled) {
  globalThis.__amicusSignalCheckInstalled = true;
  afterEach(assertNoRefusedSignals);
}

module.exports = { takeRefusedSignals, assertNoRefusedSignals };
