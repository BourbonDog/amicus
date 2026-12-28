'use strict';

/**
 * A key test always ends, 10 seconds after it began (issue 377, review F3). The provider tests are GETs, the Parallel test
 * a POST; both go to a real local server here, which stands in for the provider. Every key is made up.
 */
const http = require('http');
const https = require('https');
const { validateApiKey } = require('../src/utils/api-key-validation');
const { validateServiceKey } = require('../src/utils/service-keys');

const KEY = 'made-up-key-of-letters';
const TESTS = [['a provider (GET)', () => validateApiKey('deepseek', KEY)], ['Parallel (POST)', () => validateServiceKey('parallel', KEY)]];
const TIMED_OUT = { valid: false, status: null, error: 'Request timed out' };

let server;
const sockets = new Set();
/** Every request reaches `onSocket(socket)` as raw bytes on a local port. */
async function standIn(onSocket) {
  server = require('net').createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.once('data', () => onSocket(socket));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  for (const verb of ['get', 'request']) {
    jest.spyOn(https, verb).mockImplementation((_url, opts, cb) => http[verb]({ ...opts, host: '127.0.0.1', port: server.address().port }, cb));
  }
}
afterEach(async () => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  for (const s of sockets) { s.destroy(); }
  sockets.clear();
  await new Promise((r) => server.close(r));
});
const soon = (promise) => Promise.race([promise, new Promise((r) => setTimeout(r, 1000, 'never settled'))]);

// Named mutant "UPGRADEHANGS": drop the 'upgrade' listener.
test.each(TESTS)('%s: a 101 with an upgrade is an answer, not a hang', async (_label, probe) => {
  await standIn((s) => s.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n'));
  await expect(soon(probe())).resolves.toEqual({ valid: false, status: 101, error: 'Unexpected response (101)' });
});

// Named mutant "SILENCEONLY": req.setTimeout for the one timer, as it was: it counts silence, and starts again at each byte.
test.each(TESTS)('%s: headers that drip in still end at 10 seconds', async (_label, probe) => {
  let dripping;
  const started = new Promise((r) => { dripping = r; });
  await standIn((s) => { s.write('HTTP/1.1 200 OK\r\nx: '); const t = setInterval(() => { s.write('a'); dripping(); }, 5); s.on('close', () => clearInterval(t)); });
  const real = { setTimeout, clearTimeout };
  const timers = [];
  jest.spyOn(global, 'setTimeout').mockImplementation((fn, ms, ...a) => (ms === 10000 ? timers.push(fn) : real.setTimeout(fn, ms, ...a)));
  const result = probe();
  global.setTimeout.mockRestore();
  await started;
  expect(timers).toHaveLength(1);
  timers[0]();
  await expect(soon(result)).resolves.toEqual(TIMED_OUT);
});

// Named mutant "TIMERLEFT": do not clear the timer when the test settles; it would hold the process open.
test.each(TESTS)('%s: an answer clears the timer', async (_label, probe) => {
  await standIn((s) => s.end('HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'));
  const set = jest.spyOn(global, 'setTimeout');
  const clear = jest.spyOn(global, 'clearTimeout');
  await expect(probe()).resolves.toEqual({ valid: true, status: 200 });
  const mine = set.mock.results.filter((_r, i) => set.mock.calls[i][1] === 10000).map((r) => r.value);
  expect(mine).toHaveLength(1);
  expect(clear.mock.calls.flat()).toContain(mine[0]);
});
