// tests/utils/same-name-notice.test.js
'use strict';

/**
 * src/utils/same-name-notice.js and program-path.js :: findProgram. The matcher and the notice run
 * on models everywhere (platform, folder listing and stderr are parameters); the "Windows only:"
 * row uses the real platform default on a real temp folder (tests/helpers/decoy-project.js).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const sn = require('../../src/utils/same-name-notice');
const { findProgram } = require('../../src/utils/program-path');
const { plantDecoys } = require('../helpers/decoy-project');

const winTest = process.platform === 'win32' ? test : test.skip;
const DEFAULT_EXT = '.COM;.EXE;.BAT;.CMD';
const LINE = (names) => `Notice: a file in this folder is named like a program amicus uses (${names}). `
  + 'amicus starts the installed program; check that the file is one you expect.';
const listing = (entries) => ({ readdirSync: () => entries });
function recorder() {
  const lines = [];
  return { lines, stderr: { write: (s) => { lines.push(s); } } };
}

beforeEach(() => { sn._resetForTests(); });

describe('sameNamePrograms', () => {
  test('matches a program name with any PATHEXT extension or none, in any letter case', () => {
    expect(sn.sameNamePrograms(['GIT.EXE', 'opencode.cmd', 'npm', 'powershell.bat', 'node.exe', 'readme.md'], DEFAULT_EXT))
      .toEqual(['npm', 'git', 'powershell']);
  });

  test('an extension outside PATHEXT, a longer name, or a name inside another is no match', () => {
    expect(sn.sameNamePrograms(['claude.ps1', 'taskkill.exe.txt', 'nodemon.cmd', 'Node.js', 'package.json'], DEFAULT_EXT))
      .toEqual([]);
  });

  test('PATHEXT decides the extensions (.JS listed: Git.js matches)', () => {
    expect(sn.sameNamePrograms(['Git.js'], `${DEFAULT_EXT};.JS`)).toEqual(['git']);
  });

  test('the programs Windows looks up by name for amicus: npm and claude (its own lookup), git, powershell and taskkill (started by name); not the engine, whose file stops the start instead', () => {
    expect(sn.PROGRAM_NAMES).toEqual(['npm', 'claude', 'git', 'powershell', 'taskkill']);
  });
});

describe('noticeSameNamePrograms', () => {
  test('win32: one stderr line naming the programs, once per folder per process', () => {
    const r = recorder();
    const deps = { platform: 'win32', env: { PATHEXT: DEFAULT_EXT }, fs: listing(['npm.cmd', 'git.bat']), stderr: r.stderr };
    expect(sn.noticeSameNamePrograms('/p1', deps)).toBe(LINE('npm, git'));
    expect(sn.noticeSameNamePrograms('/p1', deps)).toBeNull();
    expect(sn.noticeSameNamePrograms('/p2', deps)).toBe(LINE('npm, git'));
    expect(sn.noticeSameNamePrograms('/p2', deps)).toBeNull();
    expect(r.lines).toEqual([`${LINE('npm, git')}\n`, `${LINE('npm, git')}\n`]);
  });

  test('win32: a folder with no such file prints nothing, and a later folder still can', () => {
    const r = recorder();
    const base = { platform: 'win32', env: { PATHEXT: DEFAULT_EXT }, stderr: r.stderr };
    expect(sn.noticeSameNamePrograms('/clean', { ...base, fs: listing(['src', 'package.json']) })).toBeNull();
    expect(sn.noticeSameNamePrograms('/other', { ...base, fs: listing(['claude.exe']) })).toBe(LINE('claude'));
    expect(r.lines).toHaveLength(1);
  });

  test.each(['linux', 'darwin'])('%s: nothing is read or printed', (platform) => {
    const r = recorder();
    const fsx = { readdirSync: jest.fn(() => ['npm']) };
    expect(sn.noticeSameNamePrograms('/p', { platform, fs: fsx, stderr: r.stderr })).toBeNull();
    expect(fsx.readdirSync).not.toHaveBeenCalled();
    expect(r.lines).toEqual([]);
  });

  test('a folder that cannot be read: no notice, no throw', () => {
    const fsx = { readdirSync: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); } };
    expect(sn.noticeSameNamePrograms('/locked', { platform: 'win32', fs: fsx, stderr: recorder().stderr })).toBeNull();
  });

  test('a stderr that throws never throws out of the notice', () => {
    const deps = { platform: 'win32', env: { PATHEXT: DEFAULT_EXT }, fs: listing(['npm.cmd']), stderr: { write: () => { throw new Error('EPIPE'); } } };
    expect(sn.noticeSameNamePrograms('/p', deps)).toBe(LINE('npm'));
  });

  test('the line names only the program, never a file name as the folder spells it', () => {
    const r = recorder();
    const names = ['NPM.CMD', `npm${String.fromCodePoint(0x202e)}.cmd`, `node${String.fromCodePoint(0x1b)}[31m.cmd`];
    sn.noticeSameNamePrograms('/h', { platform: 'win32', env: { PATHEXT: DEFAULT_EXT }, fs: listing(names), stderr: r.stderr });
    expect(r.lines).toEqual([`${LINE('npm')}\n`]);
  });
});

describe('the troubleshooting page', () => {
  test('quotes the notice as amicus prints it', () => {
    const page = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'troubleshooting.md'), 'utf8');
    expect(page).toContain('`Notice: a file in this folder is named like a program amicus uses`');
  });
});

describe('findProgram', () => {
  test('gives the notice for the working folder, then resolves on PATH only', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'find-program-'));
    try {
      fs.writeFileSync(path.join(dir, 'npm.cmd'), 'rem inert\r\n');
      const r = recorder();
      const file = findProgram('npm', { cwd: dir, platform: 'win32', env: { PATH: '', PATHEXT: DEFAULT_EXT }, stderr: r.stderr });
      expect(file).toBeNull();
      expect(r.lines).toEqual([`${LINE('npm')}\n`]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  winTest('Windows only: with the platform default, a planted npm.cmd in the working folder is mentioned once and not run', () => {
    const d = plantDecoys([['npm', '.cmd']]);
    try {
      const r = recorder();
      const file = findProgram('npm', { cwd: d.dir, stderr: r.stderr });
      expect(r.lines).toEqual([`${LINE('npm')}\n`]);
      expect(path.dirname(file).toLowerCase()).not.toBe(d.dir.toLowerCase());
      expect(d.ran()).toEqual([]);
    } finally {
      d.cleanup();
    }
  });
});
