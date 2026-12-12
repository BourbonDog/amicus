'use strict';
/**
 * Inside a test run, the process-record and machine-token writers refuse the REAL user's default
 * folders, whatever the overrides say (src/utils/test-write-guard.js, which reuses the key store's
 * detection in src/utils/env-write-guard.js). Every case here uses a FAKE "real home" under the temp
 * folder, so nothing can reach a real folder even if the guard were broken.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');

const guard = require('../src/utils/test-write-guard');
const rec = require('../src/utils/process-record');
const mt = require('../src/utils/machine-token');

let fakeHome;
beforeEach(() => { fakeHome = tempRoot('twg-home-'); });
afterEach(() => { fs.rmSync(fakeHome, { recursive: true, force: true }); });

const realDefaults = () => guard.realDefaultFolders({ homedir: () => fakeHome });

describe('the real default folders', () => {
  test.each([
    ['win32', path.join('AppData', 'Local', 'amicus')],
    ['darwin', path.join('Library', 'Application Support', 'amicus')],
    ['linux', path.join('.local', 'state', 'amicus')],
  ])('%s: the config folder and the token folder, from the account home', (platform, tok) => {
    const d = guard.realDefaultFolders({ homedir: () => fakeHome, platform });
    expect(d.config).toBe(path.join(fakeHome, '.config', 'amicus'));
    expect(d.token).toBe(path.join(fakeHome, tok));
  });
});

describe('a write under the test runner', () => {
  test('into the real config folder (where records live) or the real token folder: refused', () => {
    const d = realDefaults();
    expect(guard.isTestWriteToRealUserFolder(path.join(d.config, 'process-records'), { homedir: () => fakeHome })).toBe(true);
    expect(guard.isTestWriteToRealUserFolder(d.token, { homedir: () => fakeHome })).toBe(true);
    expect(guard.isTestWriteToRealUserFolder(path.join(fakeHome, 'elsewhere'), { homedir: () => fakeHome })).toBe(false);
  });

  test('outside a test run: never refused', () => {
    const d = realDefaults();
    expect(guard.isTestWriteToRealUserFolder(d.token, { homedir: () => fakeHome, env: {} })).toBe(false);
  });

  test('recordProcess refuses to create the real record folder, even when AMICUS_CONFIG_DIR names it', () => {
    const saved = process.env.AMICUS_CONFIG_DIR;
    process.env.AMICUS_CONFIG_DIR = realDefaults().config;
    try {
      const ok = rec.recordProcess({ kind: 'session', id: 's1', project: fakeHome, pid: 4242 },
        { kill: () => true, readStart: () => null, token: () => 'a'.repeat(32), realHomedir: () => fakeHome });
      expect(ok).toBe(false);
      expect(fs.existsSync(realDefaults().config)).toBe(false);
    } finally { process.env.AMICUS_CONFIG_DIR = saved; }
  });

  test('machineToken refuses to create the real token folder, even when the override names it', () => {
    const dir = realDefaults().token;
    expect(mt.machineToken({ env: { AMICUS_MACHINE_TOKEN_DIR: dir, JEST_WORKER_ID: '1' }, realHomedir: () => fakeHome })).toBeNull();
    expect(fs.existsSync(dir)).toBe(false);
  });
});

describe('the unit setup pins every folder unconditionally', () => {
  test('config, record and token folders are the per-worker scratch folders', () => {
    const scratch = path.dirname(process.env.AMICUS_MACHINE_TOKEN_DIR);
    // w<worker> inside this run's own folder (tests/setup/run-isolation.js, B-CI-19).
    expect(path.basename(scratch)).toMatch(/^w\d+$/);
    expect(path.basename(path.dirname(scratch))).toMatch(/^amicus-hermetic-run-/);
    expect(process.env.AMICUS_CONFIG_DIR).toBe(scratch);
    expect(rec.recordsDir()).toBe(path.join(scratch, 'process-records'));
    expect(process.env.AMICUS_MACHINE_TOKEN_DIR).toBe(path.join(scratch, 'machine-token'));
    const src = fs.readFileSync(path.join(__dirname, 'setup', 'hermetic-config-dir.js'), 'utf8');
    expect(src).not.toMatch(/if \(!process\.env\.AMICUS_CONFIG_DIR\)/);
    expect(src).not.toMatch(/if \(!process\.env\.AMICUS_MACHINE_TOKEN_DIR\)/);
  });
});

describe('the real folders of the account running the suite (evaluated, never written)', () => {
  test('the guard recognises them under the test runner', () => {
    const { realHomedir } = require('../src/utils/env-write-guard');
    const home = realHomedir();
    if (!home) { return; } // no account record: the guard declines, as the key store's does
    const d = guard.realDefaultFolders();
    expect(guard.isTestWriteToRealUserFolder(path.join(d.config, 'process-records'))).toBe(true);
    expect(guard.isTestWriteToRealUserFolder(path.join(d.token, mt.TOKEN_FILE))).toBe(true);
  });
});

describe('m-e: a redirected LOCALAPPDATA', () => {
  test('Windows: the token folder under the current LOCALAPPDATA is refused too', () => {
    const local = path.join(fakeHome, 'Elsewhere', 'Local');
    const deps = { env: { JEST_WORKER_ID: '1', LOCALAPPDATA: local }, homedir: () => fakeHome, platform: 'win32' };
    expect(guard.isTestWriteToRealUserFolder(path.join(local, 'amicus', mt.TOKEN_FILE), deps)).toBe(true);
  });
});
