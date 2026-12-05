// tests/utils/neutral-cwd.test.js
'use strict';

/**
 * src/utils/neutral-cwd.js :: neutralCwd. The working folder for programs amicus starts that do not
 * need the project: a dedicated folder under amicus's config folder, created on first use (mode 0700),
 * and used only while it is a plain, empty folder; otherwise amicus refuses to start the program and
 * says why. Rows run on temp folders (the config folder is a temp folder); links point at local temp
 * decoy folders and are removed before anything else.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { neutralCwd, NEUTRAL_FOLDER_NAME } = require('../../src/utils/neutral-cwd');

const posixTest = process.platform === 'win32' ? test.skip : test;
let root;
let dir;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'neutral-cwd-'));
  dir = path.join(root, NEUTRAL_FOLDER_NAME);
});
afterEach(() => {
  try { if (fs.lstatSync(dir).isSymbolicLink()) { fs.unlinkSync(dir); } } catch { /* absent */ }
  fs.rmSync(root, { recursive: true, force: true });
});

const refusal = (program, what) => `amicus did not start ${program}: its working folder ${dir} ${what}`;

describe('neutralCwd', () => {
  test('by default the folder lives under the amicus config folder, and is created empty', () => {
    const saved = process.env.AMICUS_CONFIG_DIR;
    process.env.AMICUS_CONFIG_DIR = root;
    try {
      expect(neutralCwd('npm')).toBe(dir);
    } finally {
      if (saved === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = saved; }
    }
    expect(fs.lstatSync(dir).isDirectory()).toBe(true);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  test('a second use returns the same folder', () => {
    expect(neutralCwd('npm', { dir })).toBe(dir);
    expect(neutralCwd('netstat', { dir })).toBe(dir);
  });

  posixTest('POSIX only: the folder is created with mode 0700', () => {
    neutralCwd('npm', { dir });
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
  });

  test('the folder is created with mode 0700 (model)', () => {
    const made = [];
    const fsx = {
      lstatSync: () => { if (!made.length) { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); } return { isSymbolicLink: () => false, isDirectory: () => true }; },
      mkdirSync: (p, o) => { made.push([p, o]); },
      chmodSync: (p, m) => { made.push(['chmod', m]); },
      readdirSync: () => [],
    };
    expect(neutralCwd('npm', { dir, fs: fsx })).toBe(dir);
    expect(made[0]).toEqual([dir, { recursive: true, mode: 0o700 }]);
  });

  test('a file planted inside: refused, and the file is left where it is', () => {
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, '.npmrc'), 'inert=1\n');
    expect(() => neutralCwd('npm', { dir })).toThrow(expect.objectContaining({
      code: 'NEUTRAL_CWD_REFUSED',
      message: refusal('npm', 'is not empty. amicus starts programs there only while it is empty; empty it, or remove it and amicus will create it again.'),
    }));
    expect(fs.readdirSync(dir)).toEqual(['.npmrc']);
  });

  test('a link in place of the folder: refused', () => {
    const decoy = fs.mkdtempSync(path.join(os.tmpdir(), 'neutral-cwd-decoy-'));
    try {
      fs.symlinkSync(decoy, dir, process.platform === 'win32' ? 'junction' : 'dir');
      expect(() => neutralCwd('npm', { dir })).toThrow(expect.objectContaining({
        code: 'NEUTRAL_CWD_REFUSED',
        message: refusal('npm', 'is not a plain folder. Remove it and amicus will create it again.'),
      }));
    } finally {
      fs.unlinkSync(dir);
      fs.rmSync(decoy, { recursive: true, force: true });
    }
  });

  test('a refusal is reported once per process per caller on stderr, saying what the folder is, what the caller does instead, and that its contents can be deleted', () => {
    const { _resetForTests } = require('../../src/utils/neutral-cwd');
    _resetForTests();
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'left.txt'), 'x');
    const lines = [];
    const stderr = { write: (s) => lines.push(s) };
    const tries = (consequence) => { try { neutralCwd('netstat', { dir, stderr, consequence }); } catch { /* refused */ } };
    tries('So amicus stops the engine with a plain stop request only.');
    tries('So amicus stops the engine with a plain stop request only.');
    tries('So something else happens.');
    expect(lines).toEqual([
      `Notice: amicus starts netstat in its own empty folder, ${dir}, and that folder holds something, so amicus did not start netstat. `
        + 'So amicus stops the engine with a plain stop request only. Amicus does not use the folder while it holds something; you can delete its contents.\n',
      `Notice: amicus starts netstat in its own empty folder, ${dir}, and that folder holds something, so amicus did not start netstat. `
        + 'So something else happens. Amicus does not use the folder while it holds something; you can delete its contents.\n',
    ]);
    expect(fs.readdirSync(dir)).toEqual(['left.txt']); // never emptied
  });

  test('quiet: refused without a stderr line', () => {
    require('../../src/utils/neutral-cwd')._resetForTests();
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'left.txt'), 'x');
    const lines = [];
    expect(() => neutralCwd('npm', { dir, quiet: true, stderr: { write: (s) => lines.push(s) } })).toThrow();
    expect(lines).toEqual([]);
  });

  test('the doctor row: ok with the folder, warn with the reason and a hint when it holds something; nothing is deleted', () => {
    const { evaluateNeutralCwd } = require('../../src/utils/neutral-cwd');
    const d = { getConfigDir: () => root };
    expect(evaluateNeutralCwd(d)).toEqual({ id: 'empty-workdir', name: 'Empty working folder', status: 'ok', message: dir, hint: null });
    fs.writeFileSync(path.join(dir, 'left.txt'), 'x');
    const row = evaluateNeutralCwd(d);
    expect(row).toMatchObject({ id: 'empty-workdir', status: 'warn', hint: `delete the contents of ${dir}` });
    expect(row.message).toMatch(/is not empty\./);
    expect(fs.readdirSync(dir)).toEqual(['left.txt']);
  });

  test('runDoctorChecks carries the empty-workdir row right after config-dir', async () => {
    const doctor = require('../../src/cli-handlers-doctor');
    const { makeBaseDeps } = require('../helpers/doctor-base-deps');
    const checks = await doctor.runDoctorChecks(makeBaseDeps({ getConfigDir: () => root }));
    const ids = checks.map((c) => c.id);
    expect(ids.indexOf('empty-workdir')).toBe(ids.indexOf('config-dir') + 1);
    expect(checks.find((c) => c.id === 'empty-workdir')).toMatchObject({ status: 'ok', message: dir });
  });

  test('a file in place of the folder: refused', () => {
    fs.writeFileSync(dir, 'x');
    expect(() => neutralCwd('claude', { dir })).toThrow(refusal('claude', 'is not a plain folder. Remove it and amicus will create it again.'));
  });
});
