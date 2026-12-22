/**
 * Crash Handler Tests
 *
 * Tests for installCrashHandler: updates metadata.json to status 'error'
 * when the spawned sidecar process crashes with an uncaught exception.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const { SessionPaths } = require('../../src/sidecar/session-utils');
const { installCrashHandler } = require('../../src/sidecar/crash-handler');

describe('Crash Handler', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crash-handler-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('writes error status to metadata on crash', () => {
    const taskId = 'task-crash-001';
    const sessionDir = SessionPaths.sessionDir(tmpDir, taskId);
    fs.mkdirSync(sessionDir, { recursive: true });

    const metadata = {
      taskId,
      status: 'running',
      model: 'test-model',
      createdAt: new Date().toISOString()
    };
    fs.writeFileSync(
      SessionPaths.metadataFile(sessionDir),
      JSON.stringify(metadata, null, 2)
    );

    const handler = installCrashHandler(taskId, tmpDir);
    handler(new Error('something broke'));

    const updated = JSON.parse(
      fs.readFileSync(SessionPaths.metadataFile(sessionDir), 'utf-8')
    );
    expect(updated.status).toBe('error');
    expect(updated.reason).toBe('something broke');
    expect(updated.errorAt).toBeDefined();
    // Verify errorAt is a valid ISO date
    expect(new Date(updated.errorAt).toISOString()).toBe(updated.errorAt);
  });

  it('does nothing if metadata does not exist', () => {
    const taskId = 'task-nonexistent-999';
    const handler = installCrashHandler(taskId, tmpDir);

    // Should not throw
    expect(() => handler(new Error('crash'))).not.toThrow();
  });

  it('does nothing if status is already complete', () => {
    const taskId = 'task-complete-002';
    const sessionDir = SessionPaths.sessionDir(tmpDir, taskId);
    fs.mkdirSync(sessionDir, { recursive: true });

    const metadata = {
      taskId,
      status: 'complete',
      model: 'test-model',
      createdAt: new Date().toISOString(),
      completedAt: new Date().toISOString()
    };
    fs.writeFileSync(
      SessionPaths.metadataFile(sessionDir),
      JSON.stringify(metadata, null, 2)
    );

    const handler = installCrashHandler(taskId, tmpDir);
    handler(new Error('late crash'));

    const updated = JSON.parse(
      fs.readFileSync(SessionPaths.metadataFile(sessionDir), 'utf-8')
    );
    expect(updated.status).toBe('complete');
    expect(updated.reason).toBeUndefined();
    expect(updated.errorAt).toBeUndefined();
  });

  describe('who holds the session lock', () => {
    const OTHER = 4242;
    const LEFT = 'Error: Session already active (session task-lock-003 is in use by another amicus process and was left as it is)\n';
    let sessionDir; let lockPath; let before; let kill; let stderr;
    const crash = (lock) => {
      fs.writeFileSync(lockPath, lock);
      installCrashHandler('task-lock-003', tmpDir)(new Error('Session already active'));
      return JSON.parse(fs.readFileSync(SessionPaths.metadataFile(sessionDir), 'utf-8')).status;
    };
    const lockOf = (pid) => JSON.stringify({ pid, timestamp: new Date().toISOString(), hostname: 'h', mode: 'headless' });

    beforeEach(() => {
      sessionDir = SessionPaths.sessionDir(tmpDir, 'task-lock-003');
      fs.mkdirSync(sessionDir, { recursive: true });
      before = JSON.stringify({ taskId: 'task-lock-003', status: 'running' });
      fs.writeFileSync(SessionPaths.metadataFile(sessionDir), before);
      lockPath = path.join(sessionDir, 'session.lock');
      kill = jest.spyOn(process, 'kill').mockImplementation(() => true); // every pid looks alive
      stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    });
    afterEach(() => { kill.mockRestore(); stderr.mockRestore(); });

    it('another live process: neither the metadata nor the lock changes', () => {
      const lock = lockOf(OTHER);
      expect(crash(lock)).toBe('running');
      expect(fs.readFileSync(SessionPaths.metadataFile(sessionDir), 'utf-8')).toBe(before);
      expect(fs.readFileSync(lockPath, 'utf-8')).toBe(lock);
      expect(stderr.mock.calls).toEqual([[LEFT]]); // the handler's only report
    });

    it('this process: the session is marked and the lock removed', () => {
      expect(crash(lockOf(process.pid))).toBe('error');
      expect(fs.existsSync(lockPath)).toBe(false);
    });

    it('a dead process, or a lock that does not parse: the session is marked and the lock removed', () => {
      kill.mockImplementation(() => { throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' }); });
      expect(crash(lockOf(OTHER))).toBe('error');
      expect(fs.existsSync(lockPath)).toBe(false);
      fs.writeFileSync(SessionPaths.metadataFile(sessionDir), before);
      expect(crash('not json')).toBe('error');
      expect(fs.existsSync(lockPath)).toBe(false);
    });

    it('a lock that cannot be read may be live: nothing changes', () => {
      const real = fs.openSync;
      const open = jest.spyOn(fs, 'openSync').mockImplementation((p, ...r) => {
        if (p === lockPath) { throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); }
        return real.call(fs, p, ...r);
      });
      try { expect(crash(lockOf(OTHER))).toBe('running'); } finally { open.mockRestore(); }
      expect(fs.existsSync(lockPath)).toBe(true);
      expect(stderr.mock.calls).toEqual([[LEFT]]);
    });
  });
});
