'use strict';
/**
 * The unit suite's guard against real signals (tests/setup/hermetic-config-dir.js and
 * tests/setup/no-real-signal.js): a non-zero process.kill that reaches the real function is refused AND
 * recorded, and a global afterEach fails the test that made it, even when production code caught the
 * refusal. A probe (signal 0) passes through. Nothing here reaches a real signal: the guard refuses it.
 */
const guard = require('./setup/no-real-signal');

afterEach(() => { guard.takeRefusedSignals(); }); // this file makes attempts on purpose; clear them before the global check

test('a refused signal is recorded even when the caller swallows the throw', () => {
  try { process.kill(4242, 'SIGTERM'); } catch { /* production code swallows this */ }
  expect(guard.takeRefusedSignals()).toEqual([{ pid: 4242, signal: 'SIGTERM' }]);
});

test('process.kill with no signal argument (a SIGTERM) is refused and recorded too', () => {
  try { process.kill(4343); } catch { /* swallowed */ }
  expect(guard.takeRefusedSignals()).toEqual([{ pid: 4343, signal: 'SIGTERM' }]);
});

test('the global check throws, naming the attempts, when any is left', () => {
  try { process.kill(4444, 'SIGKILL'); } catch { /* swallowed */ }
  expect(() => guard.assertNoRefusedSignals()).toThrow(/4444.*SIGKILL/);
  expect(guard.takeRefusedSignals()).toEqual([]); // the check clears what it reported
});

test('a probe is not recorded', () => {
  try { process.kill(process.pid, 0); } catch { /* not reached */ }
  expect(guard.takeRefusedSignals()).toEqual([]);
});

test('another test file cannot clear the record of attempts', () => {
  try { process.kill(4545, 'SIGTERM'); } catch { /* swallowed */ }
  const st = jest.spyOn(expect, 'getState').mockReturnValue({ testPath: '/x/tests/some-other.test.js' });
  try { expect(() => guard.takeRefusedSignals()).toThrow(/only tests\/hermetic-signal-guard\.test\.js/); } finally { st.mockRestore(); }
  expect(guard.takeRefusedSignals()).toEqual([{ pid: 4545, signal: 'SIGTERM' }]); // still there for the check
});

test('the global check is installed for every unit test file, after each test and after the file (jest.config.js setupFilesAfterEnv)', () => {
  expect(globalThis.__amicusSignalCheckInstalled).toEqual({ afterEach: true, afterAll: true });
  expect(require('../jest.config.js').setupFilesAfterEnv).toEqual(['<rootDir>/tests/setup/no-real-signal.js']);
});

test('the record of attempts cannot be emptied or replaced by a test', () => {
  try { process.kill(4646, 'SIGTERM'); } catch { /* swallowed */ }
  expect(Object.isFrozen(globalThis.__amicusSignalLog)).toBe(true);
  try { globalThis.__amicusSignalLog = { count: () => 0, since: () => [] }; } catch { /* refused */ }
  try { globalThis.__amicusRefusedSignals = []; } catch { /* nothing there to replace */ }
  expect(() => guard.assertNoRefusedSignals()).toThrow(/4646/);
});
