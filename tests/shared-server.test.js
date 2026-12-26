'use strict';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('SharedServerManager', () => {
  let SharedServerManager;

  beforeAll(() => {
    ({ SharedServerManager } = require('../src/utils/shared-server'));
  });

  describe('construction', () => {
    test('constructs with default options', () => {
      const mgr = new SharedServerManager();
      expect(mgr.maxSessions).toBe(20);
      expect(mgr.server).toBeNull();
      expect(mgr.sessionCount).toBe(0);
    });

    test('respects AMICUS_MAX_SESSIONS env var', () => {
      const orig = process.env.AMICUS_MAX_SESSIONS;
      process.env.AMICUS_MAX_SESSIONS = '10';
      const mgr = new SharedServerManager();
      expect(mgr.maxSessions).toBe(10);
      if (orig === undefined) { delete process.env.AMICUS_MAX_SESSIONS; }
      else { process.env.AMICUS_MAX_SESSIONS = orig; }
    });

    test('legacy SIDECAR_MAX_SESSIONS is ignored (review finding absence pin) — falls back to default', () => {
      const origA = process.env.AMICUS_MAX_SESSIONS;
      const origS = process.env.SIDECAR_MAX_SESSIONS;
      delete process.env.AMICUS_MAX_SESSIONS;
      process.env.SIDECAR_MAX_SESSIONS = '10';
      const mgr = new SharedServerManager();
      expect(mgr.maxSessions).toBe(20);
      if (origA === undefined) { delete process.env.AMICUS_MAX_SESSIONS; }
      else { process.env.AMICUS_MAX_SESSIONS = origA; }
      if (origS === undefined) { delete process.env.SIDECAR_MAX_SESSIONS; }
      else { process.env.SIDECAR_MAX_SESSIONS = origS; }
    });

    test('disabled when AMICUS_SHARED_SERVER=0', () => {
      const orig = process.env.AMICUS_SHARED_SERVER;
      process.env.AMICUS_SHARED_SERVER = '0';
      const mgr = new SharedServerManager();
      expect(mgr.enabled).toBe(false);
      if (orig === undefined) { delete process.env.AMICUS_SHARED_SERVER; }
      else { process.env.AMICUS_SHARED_SERVER = orig; }
    });

    test('legacy SIDECAR_SHARED_SERVER=0 is ignored (#19 absence pin) — stays enabled', () => {
      const origA = process.env.AMICUS_SHARED_SERVER;
      const origS = process.env.SIDECAR_SHARED_SERVER;
      delete process.env.AMICUS_SHARED_SERVER;
      process.env.SIDECAR_SHARED_SERVER = '0';
      const mgr = new SharedServerManager();
      expect(mgr.enabled).toBe(true);
      if (origA === undefined) { delete process.env.AMICUS_SHARED_SERVER; }
      else { process.env.AMICUS_SHARED_SERVER = origA; }
      if (origS === undefined) { delete process.env.SIDECAR_SHARED_SERVER; }
      else { process.env.SIDECAR_SHARED_SERVER = origS; }
    });
  });

  describe('session tracking', () => {
    let mgr;

    beforeEach(() => {
      mgr = new SharedServerManager();
      mgr.server = { url: 'http://localhost:4096', close: jest.fn() };
      mgr.client = {};
      mgr._serverWatchdog = { cancel: jest.fn(), start: jest.fn() };
    });

    test('addSession increments count and creates watchdog', () => {
      mgr.addSession('session-1');
      expect(mgr.sessionCount).toBe(1);
      expect(mgr._sessionWatchdogs.has('session-1')).toBe(true);
    });

    test('removeSession decrements count', () => {
      mgr.addSession('session-1');
      mgr.removeSession('session-1');
      expect(mgr.sessionCount).toBe(0);
    });

    test('removeSession starts server watchdog when no sessions remain', () => {
      const startFn = jest.fn();
      mgr._serverWatchdog = { cancel: jest.fn(), start: startFn };
      mgr.addSession('session-1');
      mgr.removeSession('session-1');
      expect(startFn).toHaveBeenCalled();
    });

    test('addSession cancels server watchdog', () => {
      const cancelFn = jest.fn();
      mgr._serverWatchdog = { cancel: cancelFn, start: jest.fn() };
      mgr.addSession('session-1');
      expect(cancelFn).toHaveBeenCalled();
    });

    test('addSession rejects when at max capacity', () => {
      mgr.maxSessions = 2;
      mgr.addSession('s1');
      mgr.addSession('s2');
      expect(() => mgr.addSession('s3')).toThrow(/max.*sessions/i);
    });

    test('getSessionWatchdog returns watchdog for session', () => {
      mgr.addSession('session-1');
      const wd = mgr.getSessionWatchdog('session-1');
      expect(wd).toBeDefined();
      expect(wd.state).toBe('IDLE');
    });
  });

  describe('ensureServer', () => {
    test('starts server on first call', async () => {
      const mgr = new SharedServerManager();
      const mockServer = { url: 'http://localhost:4096', close: jest.fn(), goPid: 123 };
      const mockClient = { session: {} };
      mgr._doStartServer = jest.fn().mockResolvedValue({ server: mockServer, client: mockClient });
      const { server } = await mgr.ensureServer();
      expect(server.url).toBe('http://localhost:4096');
      expect(mgr._doStartServer).toHaveBeenCalledTimes(1);
    });

    test('reuses server on subsequent calls', async () => {
      const mgr = new SharedServerManager();
      const mockServer = { url: 'http://localhost:4096', close: jest.fn(), goPid: 123 };
      const mockClient = { session: {} };
      mgr._doStartServer = jest.fn().mockResolvedValue({ server: mockServer, client: mockClient });
      await mgr.ensureServer();
      await mgr.ensureServer();
      expect(mgr._doStartServer).toHaveBeenCalledTimes(1);
    });

    test('deduplicates concurrent ensureServer calls', async () => {
      const mgr = new SharedServerManager();
      const mockServer = { url: 'http://localhost:4096', close: jest.fn(), goPid: 123 };
      const mockClient = { session: {} };
      mgr._doStartServer = jest.fn().mockResolvedValue({ server: mockServer, client: mockClient });
      const [r1, r2] = await Promise.all([mgr.ensureServer(), mgr.ensureServer()]);
      expect(r1.server).toBe(r2.server);
      expect(mgr._doStartServer).toHaveBeenCalledTimes(1);
    });
  });

  describe('readyForCurrentKeys (issue 374)', () => {
    let generation;
    let mgr;

    beforeEach(() => {
      generation = 0;
      mgr = new SharedServerManager({ credentialGeneration: () => generation });
      mgr._doStartServer = jest.fn(async () => ({ server: { url: 'http://localhost:4096', close: jest.fn() }, client: {} }));
    });
    afterEach(() => mgr.shutdown());

    test('is true with no server', () => {
      generation = 3;
      expect(mgr.readyForCurrentKeys()).toBe(true);
    });

    test('is true, and keeps the server, while the keys are the ones it started with', async () => {
      generation = 2;
      const { server } = await mgr.ensureServer();
      expect(mgr.readyForCurrentKeys()).toBe(true);
      expect(server.close).not.toHaveBeenCalled();
      expect(mgr.server).toBe(server);
    });

    test('closes an idle server started with old keys, and the next start gets a new one', async () => {
      const { server: old } = await mgr.ensureServer();
      generation = 1;
      expect(mgr.readyForCurrentKeys()).toBe(true);
      expect(old.close).toHaveBeenCalledTimes(1);
      const { server: next } = await mgr.ensureServer();
      expect(next).not.toBe(old);
      expect(mgr.readyForCurrentKeys()).toBe(true);
      expect(next.close).not.toHaveBeenCalled();
    });

    test('is false, and leaves the server alone, while a session is on it', async () => {
      const { server } = await mgr.ensureServer();
      mgr.addSession('s1');
      generation = 1;
      expect(mgr.readyForCurrentKeys()).toBe(false);
      expect(server.close).not.toHaveBeenCalled();
      expect(mgr.server).toBe(server);
      expect(mgr.sessionCount).toBe(1);
    });

    test('is false while a start that began with old keys is in flight, and that server is then retired', async () => {
      const starting = mgr.ensureServer();
      generation = 1;
      expect(mgr.readyForCurrentKeys()).toBe(false);
      const { server } = await starting;
      expect(server.close).not.toHaveBeenCalled();
      expect(mgr.readyForCurrentKeys()).toBe(true);
      expect(server.close).toHaveBeenCalledTimes(1);
    });

    // Named mutant CRASHEDISBUSY: count sessions without asking whether there is a server.
    test('is true after a crash, with a session still registered and the restart pending: there is no engine to keep', async () => {
      await mgr.ensureServer();
      mgr.addSession('s1');
      mgr._onServerCrash(1);
      expect(mgr.sessionCount).toBe(1);
      expect(mgr._restartTimer).not.toBeNull();
      generation = 1;
      expect(mgr.readyForCurrentKeys()).toBe(true);
    });

    test('reads the real generation from env-loader by default', async () => {
      const envLoader = require('../src/utils/env-loader');
      const real = new SharedServerManager();
      real._doStartServer = mgr._doStartServer;
      const { server } = await real.ensureServer();
      const spy = jest.spyOn(envLoader, 'credentialGeneration').mockReturnValue(envLoader.credentialGeneration() + 1);
      expect(real.readyForCurrentKeys()).toBe(true);
      expect(server.close).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    });
  });

  describe('supervisor', () => {
    test('_handleRestart restarts server', async () => {
      const mgr = new SharedServerManager();
      let startCount = 0;
      mgr._doStartServer = jest.fn().mockImplementation(() => {
        startCount++;
        return Promise.resolve({
          server: { url: 'http://localhost:4096', close: jest.fn() },
          client: { session: {} },
        });
      });
      await mgr.ensureServer();
      expect(startCount).toBe(1);
      mgr.server = null;
      mgr.client = null;
      mgr._starting = null;
      await mgr._handleRestart();
      expect(startCount).toBe(2);
    });

    test('wires crash listener so a server exit triggers _onServerCrash', async () => {
      const { EventEmitter } = require('events');
      const mgr = new SharedServerManager();
      const proc = new EventEmitter();
      const mockServer = { url: 'http://localhost:4096', close: jest.fn(), process: proc };
      mgr._doStartServer = jest.fn().mockResolvedValue({
        server: mockServer,
        client: { session: {} },
      });
      const crashSpy = jest.spyOn(mgr, '_onServerCrash');
      await mgr.ensureServer();
      // Simulate the underlying process exiting unexpectedly.
      proc.emit('exit', 1);
      expect(crashSpy).toHaveBeenCalledWith(1);
    });

    test('server exit schedules a restart via the backoff timer', async () => {
      const { EventEmitter } = require('events');
      const mgr = new SharedServerManager();
      const proc = new EventEmitter();
      let startCount = 0;
      mgr._doStartServer = jest.fn().mockImplementation(() => {
        startCount++;
        return Promise.resolve({
          server: { url: 'http://localhost:4096', close: jest.fn(), process: proc },
          client: { session: {} },
        });
      });
      await mgr.ensureServer();
      expect(startCount).toBe(1);
      proc.emit('exit', 1);
      // _onServerCrash schedules _handleRestart after RESTART_BACKOFF.
      await jest.advanceTimersByTimeAsync(2000);
      expect(startCount).toBe(2);
    });

    test('crash listener is wired only once per server handle', async () => {
      const { EventEmitter } = require('events');
      const mgr = new SharedServerManager();
      const proc = new EventEmitter();
      const mockServer = { url: 'http://localhost:4096', close: jest.fn(), process: proc };
      mgr._doStartServer = jest.fn().mockResolvedValue({
        server: mockServer,
        client: { session: {} },
      });
      await mgr.ensureServer();
      // ensureServer returns cached handle without re-wiring.
      await mgr.ensureServer();
      expect(proc.listenerCount('exit')).toBe(1);
    });

    test('stops restarting after MAX_RESTARTS in window', async () => {
      const mgr = new SharedServerManager();
      mgr._doStartServer = jest.fn().mockResolvedValue({
        server: { url: 'http://localhost:4096', close: jest.fn() },
        client: { session: {} },
      });
      const now = Date.now();
      mgr._restartTimestamps = [now - 1000, now - 500, now - 100];
      const result = await mgr._handleRestart();
      expect(result).toBe(false);
    });
  });

  describe('shutdown', () => {
    test('clears all sessions and closes server', () => {
      const closeFn = jest.fn();
      const mgr = new SharedServerManager();
      mgr.server = { url: 'http://localhost:4096', close: closeFn };
      mgr.client = {};
      mgr._serverWatchdog = { cancel: jest.fn(), start: jest.fn() };
      mgr.addSession('s1');
      mgr.addSession('s2');
      mgr.shutdown();
      expect(mgr.sessionCount).toBe(0);
      expect(mgr.server).toBeNull();
      expect(closeFn).toHaveBeenCalled();
    });
  });
});
