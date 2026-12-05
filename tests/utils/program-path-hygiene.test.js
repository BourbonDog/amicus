// tests/utils/program-path-hygiene.test.js
'use strict';

/**
 * Smaller guarantees of the PATH-only lookup (src/utils/program-path.js) and its users, on models
 * (any platform): the System32 helper takes only an absolute Windows folder; a plain-object env
 * holding both `Path` and `PATH` is read the way Node's spawn reads it and written with one key;
 * a PATH entry inside the working folder is not used (the folder a program is started from is
 * not a source of programs), except when that folder is a filesystem root, the home folder or a
 * folder above it; and the same-name notice says once that such an entry was not used.
 */
const path = require('path');
const pp = require('../../src/utils/program-path');
const sn = require('../../src/utils/same-name-notice');
const { withEngineFirstOnPath } = require('../../src/utils/engine-path-first');
const { buildElectronEnv } = require('../../src/sidecar/interactive-process');

function modelFs(files, win) {
  const key = (p) => (win ? p.toLowerCase() : p);
  const present = new Set(files.map(key));
  return {
    statSync: (p) => {
      if (!present.has(key(p))) { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); }
      return { isFile: () => true };
    },
    accessSync: () => {},
    readdirSync: () => [],
  };
}
const pathKeys = (env) => Object.keys(env).filter((k) => k.toUpperCase() === 'PATH');

describe('system32Exe', () => {
  test.each(['Windows', 'D:', 'D:Windows', '\\Windows', '%SystemRoot%', '.'])('a Windows folder that is not absolute (%j): null', (root) => {
    expect(pp.system32Exe('netstat', { SystemRoot: root })).toBeNull();
  });

  test('an absolute drive folder or a network folder is used', () => {
    expect(pp.system32Exe('netstat', { SystemRoot: 'D:\\WIN' })).toBe('D:\\WIN\\System32\\netstat.exe');
    expect(pp.system32Exe('netstat', { SystemRoot: '\\\\srv\\win' })).toBe('\\\\srv\\win\\System32\\netstat.exe');
  });
});

describe('a plain-object env holding both Path and PATH', () => {
  test("the lookup reads the key Node's spawn uses (the first in sorted order: PATH)", () => {
    const env = { Path: 'C:\\other', PATH: 'C:\\a', PATHEXT: '.CMD' };
    expect(pp.envPathKey(env, 'win32')).toBe('PATH');
    expect(pp.resolveOnPath('npm', { platform: 'win32', env, cwd: 'C:\\w', fs: modelFs(['C:\\a\\npm.cmd', 'C:\\other\\npm.cmd'], true) }))
      .toBe('C:\\a\\npm.CMD');
  });

  test('setEnvPath leaves exactly one PATH key on Windows; on POSIX only PATH itself is written', () => {
    const win = pp.setEnvPath({ Path: 'x', PATH: 'y', A: '1' }, 'C:\\n', 'win32');
    expect(pathKeys(win)).toEqual(['PATH']);
    expect(win).toEqual({ PATH: 'C:\\n', A: '1' });
    expect(pp.setEnvPath({ Path: 'x', A: '1' }, '/n', 'linux')).toEqual({ Path: 'x', PATH: '/n', A: '1' });
  });

  // Windows reads one variable whatever its letter case; POSIX keeps Path and PATH apart (setEnvPath above).
  test('buildElectronEnv over an env holding both keys: one PATH key on Windows; on POSIX PATH is set and Path kept', () => {
    jest.replaceProperty(process, 'env', { Path: 'C:\\old', PATH: 'C:\\a', HOME: 'h' });
    try {
      const env = buildElectronEnv('t1', 'm', path.sep, 'C:\\nm\\.bin', 'C:\\a', {});
      if (process.platform === 'win32') {
        expect(pathKeys(env)).toHaveLength(1);
        expect(env[pathKeys(env)[0]]).toBe(`C:\\nm\\.bin${path.delimiter}C:\\a`);
      } else {
        expect(env.PATH).toBe(`C:\\nm\\.bin${path.delimiter}C:\\a`);
        expect(env.Path).toBe('C:\\old');
      }
    } finally {
      jest.restoreAllMocks();
    }
  });

  test('withEngineFirstOnPath on an env holding only Path writes through Path and restores it exactly', () => {
    const env = { Path: 'C:\\a' };
    let inside;
    withEngineFirstOnPath(() => { inside = { ...env }; }, { env, platform: 'win32', findProgram: () => 'C:\\eng\\bin\\opencode.cmd' });
    expect(inside).toEqual({ Path: 'C:\\eng\\bin;C:\\a' });
    expect(env).toEqual({ Path: 'C:\\a' });
  });
});

describe('a PATH entry inside the working folder is not used', () => {
  const W = (cwd, PATH, files, home = 'C:\\Users\\u') => ({ platform: 'win32', cwd, home, env: { PATH, PATHEXT: '.CMD' }, fs: modelFs(files, true) });

  test('Windows: entries inside the working folder (any letter case), and the folder itself, are skipped', () => {
    const files = ['C:\\proj\\node_modules\\.bin\\npm.cmd', 'C:\\proj\\npm.cmd', 'C:\\nodejs\\npm.cmd'];
    expect(pp.resolveOnPath('npm', W('C:\\proj', 'C:\\PROJ\\node_modules\\.bin;C:\\proj;C:\\nodejs', files))).toBe('C:\\nodejs\\npm.CMD');
    expect(pp.resolveOnPath('npm', W('C:\\proj', 'C:\\proj\\node_modules\\.bin', files))).toBeNull();
  });

  test('Windows: a sibling folder whose name starts like the working folder is used', () => {
    expect(pp.resolveOnPath('npm', W('C:\\proj', 'C:\\proj2\\bin', ['C:\\proj2\\bin\\npm.cmd']))).toBe('C:\\proj2\\bin\\npm.CMD');
  });

  test.each([
    ['the home folder', 'C:\\Users\\u'],
    ['a folder above the home folder', 'C:\\Users'],
    ['a drive root', 'C:\\'],
  ])('Windows: started from %s, entries inside it are used', (_label, cwd) => {
    expect(pp.resolveOnPath('npm', W(cwd, 'C:\\Users\\u\\AppData\\Roaming\\npm', ['C:\\Users\\u\\AppData\\Roaming\\npm\\npm.cmd'])))
      .toBe('C:\\Users\\u\\AppData\\Roaming\\npm\\npm.CMD');
  });

  test('POSIX: an entry inside the working folder is skipped; from / or the home folder it is used', () => {
    const deps = (cwd) => ({ platform: 'linux', cwd, home: '/home/u', env: { PATH: '/proj/bin:/home/u/.local/bin:/usr/bin' }, fs: modelFs(['/proj/bin/lsof', '/home/u/.local/bin/lsof', '/usr/bin/lsof'], false) });
    expect(pp.resolveOnPath('lsof', deps('/proj'))).toBe('/home/u/.local/bin/lsof');
    expect(pp.resolveOnPath('lsof', deps('/home/u'))).toBe('/proj/bin/lsof');
    expect(pp.resolveOnPath('lsof', deps('/'))).toBe('/proj/bin/lsof');
  });

  test('pathEntriesInside lists the skipped entries', () => {
    expect(pp.pathEntriesInside({ PATH: 'C:\\proj\\a;C:\\x;C:\\Proj' }, { platform: 'win32', cwd: 'C:\\proj', home: 'C:\\Users\\u' }))
      .toEqual(['C:\\proj\\a', 'C:\\Proj']);
  });
});

describe('the same-name notice mentions a skipped PATH entry once', () => {
  beforeEach(() => { sn._resetForTests(); });
  const PATHLINE = 'Notice: a PATH entry inside this folder was not used to find the programs amicus uses.';

  test('win32: one line for the skipped entry, once per folder; none when nothing is skipped', () => {
    const lines = [];
    const deps = { platform: 'win32', home: 'C:\\Users\\u', env: { PATH: 'C:\\proj\\bin;C:\\x', PATHEXT: '.CMD' }, fs: { readdirSync: () => [] }, stderr: { write: (s) => lines.push(s) } };
    expect(sn.noticeSameNamePrograms('C:\\proj', deps)).toBe(PATHLINE);
    expect(sn.noticeSameNamePrograms('C:\\proj', deps)).toBeNull();
    expect(sn.noticeSameNamePrograms('C:\\other', deps)).toBeNull();
    expect(lines).toEqual([`${PATHLINE}\n`]);
  });

  test("win32: no line for an entry inside amicus's own install folders (a local install's node_modules)", () => {
    const lines = [];
    const base = { platform: 'win32', home: 'C:\\Users\\u', fs: { readdirSync: () => [] }, stderr: { write: (s) => lines.push(s) }, ownRoots: ['C:\\proj\\node_modules'] };
    expect(sn.noticeSameNamePrograms('C:\\proj', { ...base, env: { PATH: 'C:\\proj\\node_modules\\.bin;C:\\x' } })).toBeNull();
    expect(sn.noticeSameNamePrograms('C:\\proj2', { ...base, env: { PATH: 'C:\\proj2\\tools;C:\\x' } })).toBe(PATHLINE);
    expect(lines).toEqual([`${PATHLINE}\n`]);
  });

  // The default own folders are this checkout's real location: a Windows path only on Windows. The notice is
  // Windows-only, so on POSIX the same calls (with this host's platform) bring no line at all.
  test('by default, run from this source checkout, its own node_modules entries bring no line (win32); POSIX brings none', () => {
    const root = path.join(__dirname, '..', '..');
    const win = process.platform === 'win32';
    const deps = { platform: process.platform, home: win ? 'Z:\\nohome' : '/amicus-no-home', fs: { readdirSync: () => [] }, stderr: { write: () => {} } };
    expect(sn.noticeSameNamePrograms(root, { ...deps, env: { PATH: path.join(root, 'node_modules', '.bin') } })).toBeNull();
    expect(sn.noticeSameNamePrograms(path.join(root, 'tests'), { ...deps, env: { PATH: path.join(root, 'tests', 'bin') } })).toBe(win ? PATHLINE : null);
  });

  test('win32: with a same-named file too, both lines', () => {
    const lines = [];
    const deps = { platform: 'win32', home: 'C:\\Users\\u', env: { PATH: 'C:\\proj\\bin', PATHEXT: '.CMD' }, fs: { readdirSync: () => ['npm.cmd'] }, stderr: { write: (s) => lines.push(s) } };
    sn.noticeSameNamePrograms('C:\\proj', deps);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe(`${PATHLINE}\n`);
  });
});
