'use strict';
/**
 * The machine token (src/utils/machine-token.js): a random id amicus creates once per machine and user,
 * in a per-user LOCAL folder that file sync and roaming do not normally carry, never in the amicus config
 * folder (which a user may sync). The unit suite pins its folder with AMICUS_MACHINE_TOKEN_DIR
 * (tests/setup/hermetic-config-dir.js), separate from AMICUS_CONFIG_DIR.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');

const mt = require('../src/utils/machine-token');
const { getConfigDir } = require('../src/utils/config');

let root;
beforeEach(() => { root = tempRoot('mtok-'); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });
// Every platform default also points into the temp root, so even code that ignored the override would write there, never the real folder.
const at = (dir) => ({ env: { AMICUS_MACHINE_TOKEN_DIR: dir, LOCALAPPDATA: path.join(root, 'fallback'), XDG_STATE_HOME: path.join(root, 'fallback') }, homedir: () => path.join(root, 'fallback-home') });

describe('where the token lives', () => {
  test('the unit suite pins it to a hermetic folder, not the config folder and not the real local folder', () => {
    const dir = mt.tokenDir();
    expect(process.env.AMICUS_MACHINE_TOKEN_DIR).toBeTruthy();
    expect(dir).toBe(path.resolve(process.env.AMICUS_MACHINE_TOKEN_DIR));
    expect(dir.startsWith(os.tmpdir())).toBe(true);
    expect(dir).not.toBe(getConfigDir());
    expect(dir).not.toBe(mt.tokenDir({ env: {}, platform: process.platform }));
  });

  test.each([
    ['win32', { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, path.join('C:\\Users\\u\\AppData\\Local', 'amicus')],
    ['darwin', {}, path.join('/home/u', 'Library', 'Application Support', 'amicus')],
    ['linux', { XDG_STATE_HOME: '/home/u/.xstate' }, path.join('/home/u/.xstate', 'amicus')],
    ['linux', {}, path.join('/home/u', '.local', 'state', 'amicus')],
  ])('%s default with %p', (platform, env, want) => {
    expect(mt.tokenDir({ env, platform, homedir: () => '/home/u' })).toBe(want);
  });

  test('the config-folder override does not move it', () => {
    const d = { env: { AMICUS_CONFIG_DIR: path.join(root, 'synced') }, platform: 'linux', homedir: () => '/home/u' };
    expect(mt.tokenDir(d)).toBe(path.join('/home/u', '.local', 'state', 'amicus'));
  });
});

describe('create once, then read', () => {
  test('created with at least 128 random bits, read back unchanged, never rewritten', () => {
    const dir = path.join(root, 'tok');
    const t1 = mt.machineToken(at(dir));
    expect(t1).toMatch(/^[0-9a-f]{32,}$/);
    const file = path.join(dir, mt.TOKEN_FILE);
    const before = fs.statSync(file).mtimeMs;
    expect(mt.machineToken(at(dir))).toBe(t1);
    expect(fs.statSync(file).mtimeMs).toBe(before);
    expect(mt.machineToken(at(path.join(root, 'other')))).not.toBe(t1);
  });

  (process.platform === 'win32' ? test.skip : test)('POSIX: folder 0700, file 0600', () => {
    const dir = path.join(root, 'tok');
    mt.machineToken(at(dir));
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    expect(fs.statSync(path.join(dir, mt.TOKEN_FILE)).mode & 0o777).toBe(0o600);
  });

  test('a wrong-shaped token file: no token, and the file is not rewritten', () => {
    const dir = path.join(root, 'tok'); fs.mkdirSync(dir, { mode: 0o700 });
    fs.writeFileSync(path.join(dir, mt.TOKEN_FILE), 'short', { mode: 0o600 });
    expect(mt.machineToken(at(dir))).toBeNull();
    expect(fs.readFileSync(path.join(dir, mt.TOKEN_FILE), 'utf-8')).toBe('short');
  });

  test('a token file that is a link (a hard link here): no token', () => {
    const dir = path.join(root, 'tok');
    const t = mt.machineToken(at(dir));
    fs.linkSync(path.join(dir, mt.TOKEN_FILE), path.join(root, 'twin'));
    expect(t).toBeTruthy();
    expect(mt.machineToken(at(dir))).toBeNull();
  });

  test('a token folder that is a link (a junction on Windows): no token', () => {
    const real = path.join(root, 'real'); mt.machineToken(at(real));
    const link = path.join(root, 'linked');
    fs.symlinkSync(real, link, 'junction');
    try { expect(mt.machineToken(at(link))).toBeNull(); } finally { fs.unlinkSync(link); }
  });

  test('a folder that cannot be created (a file is in the way): no token', () => {
    fs.writeFileSync(path.join(root, 'blocker'), 'x');
    expect(mt.machineToken(at(path.join(root, 'blocker', 'tok')))).toBeNull();
  });
});

describe('healing and hardening', () => {
  const old = (file) => { const t = (Date.now() - 60_000) / 1000; fs.utimesSync(file, t, t); };

  test('an empty token file older than a few seconds (a crash between create and write) is replaced', () => {
    const dir = path.join(root, 'tok'); fs.mkdirSync(dir, { mode: 0o700 });
    const file = path.join(dir, mt.TOKEN_FILE);
    fs.writeFileSync(file, '', { mode: 0o600 }); old(file);
    const t = mt.machineToken(at(dir));
    expect(t).toMatch(/^[0-9a-f]{32}$/);
    expect(fs.readFileSync(file, 'utf-8')).toBe(t);
  });

  test('a fresh ill-shaped file (possibly another process mid-create) is left alone: no token this time', () => {
    const dir = path.join(root, 'tok'); fs.mkdirSync(dir, { mode: 0o700 });
    fs.writeFileSync(path.join(dir, mt.TOKEN_FILE), '', { mode: 0o600 });
    expect(mt.machineToken(at(dir))).toBeNull();
    expect(fs.readFileSync(path.join(dir, mt.TOKEN_FILE), 'utf-8')).toBe('');
  });

  test('the token is published whole: no temp file is left, and the file has one name', () => {
    const dir = path.join(root, 'tok');
    mt.machineToken(at(dir));
    expect(fs.readdirSync(dir)).toEqual([mt.TOKEN_FILE]);
    expect(fs.statSync(path.join(dir, mt.TOKEN_FILE)).nlink).toBe(1);
  });

  test('a relative override is refused: no folder, no token', () => {
    expect(mt.tokenDir({ env: { AMICUS_MACHINE_TOKEN_DIR: 'rel/tok' } })).toBeNull();
    expect(mt.machineToken({ env: { AMICUS_MACHINE_TOKEN_DIR: 'rel/tok' } })).toBeNull();
  });

  (process.platform === 'win32' ? test.skip : test)('POSIX: a loose token folder this user owns is tightened to 0700', () => {
    const dir = path.join(root, 'tok'); fs.mkdirSync(dir, { mode: 0o755 }); fs.chmodSync(dir, 0o755);
    expect(mt.machineToken(at(dir))).toMatch(/^[0-9a-f]{32}$/);
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
  });
});
