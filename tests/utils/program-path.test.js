// tests/utils/program-path.test.js
'use strict';

/**
 * src/utils/program-path.js. The rows on a model of PATH, PATHEXT and a file list run everywhere
 * (the platform is a parameter). The "Windows only:" rows use the real PATH and real files in a
 * temp folder standing in for a project (tests/helpers/decoy-project.js).
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const pp = require('../../src/utils/program-path');
const { plantDecoys } = require('../helpers/decoy-project');

const winTest = process.platform === 'win32' ? test : test.skip;

/** statSync/accessSync over a file list; case-insensitive when `win`; `noExec` files lack execute permission. */
function modelFs(files, { win = false, noExec = [] } = {}) {
  const key = (p) => (win ? p.toLowerCase() : p);
  const present = new Set(files.map(key));
  const blocked = new Set(noExec.map(key));
  return {
    statSync: (p) => {
      if (!present.has(key(p))) { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); }
      return { isFile: () => true };
    },
    accessSync: (p) => {
      if (blocked.has(key(p))) { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); }
    },
  };
}
const WIN = (env, files) => ({ platform: 'win32', env, fs: modelFs(files, { win: true }) });

/** process.env without the guard variable and with PATH replaced by `pathValue` (any letter case of the key). */
function envWith(pathValue) {
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([k]) => !['PATH', 'NODEFAULTCURRENTDIRECTORYINEXEPATH'].includes(k.toUpperCase())));
  env.PATH = pathValue;
  return env;
}

describe('resolveOnPath on a model of PATH (any platform)', () => {
  test('Windows: PATH folders in order; the first folder with a match wins', () => {
    expect(pp.resolveOnPath('npm', WIN({ Path: 'C:\\a;C:\\b', PATHEXT: '.EXE;.CMD' }, ['C:\\b\\npm.exe', 'C:\\a\\npm.cmd'])))
      .toBe('C:\\a\\npm.CMD');
  });

  test('Windows: within one folder, PATHEXT order', () => {
    expect(pp.resolveOnPath('npm', WIN({ PATH: 'C:\\a', PATHEXT: '.CMD;.EXE' }, ['C:\\a\\npm.exe', 'C:\\a\\npm.cmd'])))
      .toBe('C:\\a\\npm.CMD');
  });

  test('Windows: . , empty, relative and drive-less entries are never searched; a quoted folder is', () => {
    const files = ['.\\npm.cmd', 'npm.cmd', 'sub\\npm.cmd', '\\rooted\\npm.cmd', 'C:\\q d\\npm.cmd'];
    expect(pp.resolveOnPath('npm', WIN({ PATH: '.;;sub;\\rooted;"C:\\q d"', PATHEXT: '.CMD' }, files)))
      .toBe('C:\\q d\\npm.CMD');
  });

  test('Windows: a PATH of only . and empty entries finds nothing, even with the file in the current folder', () => {
    expect(pp.resolveOnPath('npm', WIN({ PATH: '.;;', PATHEXT: '.CMD' }, ['npm.cmd', '.\\npm.cmd']))).toBeNull();
  });

  test('Windows: an extensionless file is never a match', () => {
    expect(pp.resolveOnPath('npm', WIN({ PATH: 'C:\\a', PATHEXT: '.CMD' }, ['C:\\a\\npm']))).toBeNull();
  });

  test('Windows: a name that already carries a PATHEXT extension is tried as written', () => {
    expect(pp.resolveOnPath('npm.cmd', WIN({ PATH: 'C:\\a', PATHEXT: '.CMD' }, ['C:\\a\\npm.cmd']))).toBe('C:\\a\\npm.cmd');
  });

  test('Windows: a network folder on PATH is searched', () => {
    expect(pp.resolveOnPath('npm', WIN({ PATH: '\\\\srv\\share\\bin', PATHEXT: '.CMD' }, ['\\\\srv\\share\\bin\\npm.cmd'])))
      .toBe('\\\\srv\\share\\bin\\npm.CMD');
  });

  test('POSIX: empty, . and relative entries are never searched', () => {
    const deps = { platform: 'linux', env: { PATH: ':.:bin:/usr/sbin:' }, fs: modelFs(['lsof', './lsof', 'bin/lsof', '/usr/sbin/lsof']) };
    expect(pp.resolveOnPath('lsof', deps)).toBe('/usr/sbin/lsof');
    expect(pp.resolveOnPath('lsof', { ...deps, env: { PATH: '.::' } })).toBeNull();
  });

  test('POSIX: a file without execute permission is skipped', () => {
    const deps = { platform: 'linux', env: { PATH: '/a:/b' }, fs: modelFs(['/a/lsof', '/b/lsof'], { noExec: ['/a/lsof'] }) };
    expect(pp.resolveOnPath('lsof', deps)).toBe('/b/lsof');
  });

  test.each(['./npm', 'bin/npm', 'C:\\x\\npm', '', null])('a name with a folder part, or no name (%j), resolves to null', (name) => {
    expect(pp.resolveOnPath(name, WIN({ PATH: 'C:\\a', PATHEXT: '.CMD' }, ['C:\\a\\npm.cmd']))).toBeNull();
  });
});

describe('the other helpers (any platform)', () => {
  test('system32Exe names the System32 program from SystemRoot, else windir, else C:\\Windows', () => {
    expect(pp.system32Exe('netstat', { SystemRoot: 'D:\\WIN' })).toBe('D:\\WIN\\System32\\netstat.exe');
    expect(pp.system32Exe('netstat', { windir: 'E:\\W' })).toBe('E:\\W\\System32\\netstat.exe');
    expect(pp.system32Exe('netstat', {})).toBe('C:\\Windows\\System32\\netstat.exe');
  });

  test('needsShell: a .cmd or .bat on win32 only', () => {
    expect(pp.needsShell('C:\\n\\npm.CMD', 'win32')).toBe(true);
    expect(pp.needsShell('C:\\n\\x.bat', 'win32')).toBe(true);
    expect(pp.needsShell('C:\\n\\claude.exe', 'win32')).toBe(false);
    expect(pp.needsShell('/usr/bin/npm.cmd', 'linux')).toBe(false);
  });

  test('shellLine: the absolute path in double quotes, then the fixed words', () => {
    expect(pp.shellLine('C:\\Program Files\\nodejs\\npm.cmd', ['root', '-g'])).toBe('"C:\\Program Files\\nodejs\\npm.cmd" root -g');
    expect(pp.shellLine('C:\\a b&c(d)^e\\tool.cmd', ['install', '-g', 'amicus@latest']))
      .toBe('"C:\\a b&c(d)^e\\tool.cmd" install -g amicus@latest');
  });

  test.each([
    ['C:\\a%PATH%b\\npm.cmd', ['root']],
    ['C:\\a!x!\\npm.cmd', ['root']],
    ['C:\\a\\npm.cmd', ['a&b']],
    ['C:\\a\\npm.cmd', ['two words']],
    ['C:\\a\\npm.cmd', ['%PATH%']],
  ])('shellLine refuses %j with %j (null)', (file, args) => {
    expect(pp.shellLine(file, args)).toBeNull();
  });

  test('commandFor: a .cmd becomes one shell line with no args array; an .exe or a POSIX file is started directly', () => {
    expect(pp.commandFor('npm', ['root', '-g'], { platform: 'win32', resolve: () => 'C:\\Program Files\\nodejs\\npm.cmd' }))
      .toEqual({ command: '"C:\\Program Files\\nodejs\\npm.cmd" root -g', args: [], shell: true });
    expect(pp.commandFor('claude', ['mcp'], { platform: 'win32', resolve: () => 'C:\\u\\claude.exe' }))
      .toEqual({ command: 'C:\\u\\claude.exe', args: ['mcp'], shell: false });
    expect(pp.commandFor('npm', ['root', '-g'], { platform: 'linux', resolve: () => '/usr/bin/npm' }))
      .toEqual({ command: '/usr/bin/npm', args: ['root', '-g'], shell: false });
  });

  test('commandFor: nothing on PATH, or a path that cannot be quoted, is null', () => {
    expect(pp.commandFor('npm', ['root'], { platform: 'win32', resolve: () => null })).toBeNull();
    expect(pp.commandFor('npm', ['root'], { platform: 'win32', resolve: () => 'C:\\a%b\\npm.cmd' })).toBeNull();
  });

  test('program-path names no working folder: neutral-cwd.js :: neutralCwd does', () => {
    expect(pp.NEUTRAL_CWD).toBeUndefined();
  });
});

describe('on the real PATH, from a folder holding planted program scripts', () => {
  winTest('Windows only: npm resolves to an absolute path outside the working folder, also with . and an empty entry first on PATH', () => {
    const d = plantDecoys([['npm', '.cmd'], ['npm', '.bat'], ['npm', '']]);
    const saved = process.cwd();
    try {
      process.chdir(d.dir);
      for (const env of [process.env, envWith(`.;;${process.env.PATH}`)]) {
        const file = pp.resolveOnPath('npm', { env });
        expect(file).not.toBeNull();
        expect(path.isAbsolute(file)).toBe(true);
        expect(path.dirname(file).toLowerCase()).not.toBe(d.dir.toLowerCase());
      }
    } finally {
      process.chdir(saved);
      d.cleanup();
    }
  });

  winTest('Windows only: the commandFor line for npm runs the installed npm from a folder holding a planted npm.bat', () => {
    const d = plantDecoys([['npm', '.bat']]); // .BAT comes before .CMD in the default PATHEXT
    try {
      const c = pp.commandFor('npm', ['--version']);
      const r = spawnSync(c.command, c.args, { shell: c.shell, cwd: d.dir, env: envWith(process.env.PATH), encoding: 'utf8', timeout: 60000 });
      expect(String(r.stdout).trim()).toMatch(/^\d+\.\d+\.\d+/);
      expect(d.ran()).toEqual([]);
    } finally {
      d.cleanup();
    }
  });

  winTest('Windows only: a .cmd under a folder name with spaces and & ( ) ^ receives exactly the fixed words', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shell-line-'));
    try {
      const dir = path.join(root, 'a b&c(d)^e');
      fs.mkdirSync(dir);
      const marker = path.join(root, 'args.txt');
      fs.writeFileSync(path.join(dir, 'tool.cmd'), `@echo %*>"${marker}"\r\n`);
      const line = pp.shellLine(path.join(dir, 'tool.cmd'), ['root', '-g']);
      spawnSync(line, { shell: true, cwd: require('../../src/utils/neutral-cwd').neutralCwd('npm'), encoding: 'utf8', timeout: 60000 });
      expect(fs.readFileSync(marker, 'utf8').trim()).toBe('root -g');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
