// tests/npm-command-sites.test.js
'use strict';

/**
 * npm runs from its installed location at all three amicus sites that start it. Two use the amicus empty
 * working folder as npm's working folder: utils/updater.js :: performUpdate (`npm install -g amicus@latest`;
 * child_process is a recording spy here, nothing is installed) and utils/engine-install-scan.js ::
 * resolveNpmRootG (`npm root -g`). The third, utils/engine-prepare-folder.js :: runNpmInstall (the engine's
 * plugin package), uses the ENGINE FOLDER itself (no `--prefix`, R-E6): program-path.js :: commandFor takes only
 * fixed words, so a folder path (a Windows path, a path with a space) cannot be an npm argument, and the engine
 * folder is already a code trust root (the engine loads plugins and tools from it). The "Windows only:" rows run
 * npm in a child Node process, from a folder holding a planted npm script, with a stand-in npm.cmd first on the
 * child's PATH, so the real npm is never started; both are tests/helpers/decoy-project.js scripts.
 */
const { execFileSync } = require('child_process');
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { plantDecoys } = require('./helpers/decoy-project');

const winTest = process.platform === 'win32' ? test : test.skip;
const SCAN = path.join(__dirname, '..', 'src', 'utils', 'engine-install-scan.js');
const PREPARE = path.join(__dirname, '..', 'src', 'utils', 'engine-prepare-folder.js');
const PROGRAM_PATH = path.join(__dirname, '..', 'src', 'utils', 'program-path.js');
const NOT_STARTED = 'npm could not be started from its installed location; run `npm install -g amicus@latest` yourself.';

/** What npm leaves of the plugin itself (H3: exit 0 counts only with it): its own package.json under node_modules. */
function writePlugin(dir) {
  fs.mkdirSync(path.join(dir, 'node_modules', '@opencode-ai', 'plugin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', '@opencode-ai', 'plugin', 'package.json'), '{}');
}

function fakeProc() {
  const proc = new EventEmitter();
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  process.nextTick(() => proc.emit('close', 0));
  return proc;
}

describe('performUpdate starts npm from its installed location', () => {
  beforeEach(() => { jest.resetModules(); });
  afterEach(() => {
    jest.dontMock('child_process');
    jest.dontMock('../src/utils/program-path');
  });

  test('the command program-path builds is the one spawned, with the amicus empty working folder as the working folder', async () => {
    const calls = [];
    jest.doMock('child_process', () => ({ spawn: jest.fn((cmd, args, opts) => { calls.push({ cmd, args, opts }); return fakeProc(); }) }));
    jest.doMock('../src/utils/program-path', () => ({
      ...jest.requireActual('../src/utils/program-path'),
      commandFor: jest.fn(() => ({ command: '"C:\\nodejs\\npm.cmd" install -g amicus@latest', args: [], shell: true })),
    }));
    const { commandFor } = require('../src/utils/program-path');
    const { neutralCwd } = require('../src/utils/neutral-cwd');
    const result = await require('../src/utils/updater').performUpdate();
    expect(result).toEqual({ success: true });
    expect(commandFor).toHaveBeenCalledWith('npm', ['install', '-g', 'amicus@latest']);
    expect(calls).toEqual([{
      cmd: '"C:\\nodejs\\npm.cmd" install -g amicus@latest',
      args: [],
      opts: { stdio: ['ignore', 'pipe', 'pipe'], shell: true, cwd: neutralCwd('npm') },
    }]);
  });

  test('npm that cannot be started from its installed location: a clear failure, nothing spawned', async () => {
    const spawn = jest.fn(() => fakeProc());
    jest.doMock('child_process', () => ({ spawn }));
    jest.doMock('../src/utils/program-path', () => ({
      ...jest.requireActual('../src/utils/program-path'),
      commandFor: jest.fn(() => null),
    }));
    const result = await require('../src/utils/updater').performUpdate();
    expect(result).toEqual({ success: false, error: NOT_STARTED });
    expect(spawn).not.toHaveBeenCalled();
  });

  test('an amicus working folder that is not empty: the update says so and nothing is spawned', async () => {
    const spawn = jest.fn(() => fakeProc());
    jest.doMock('child_process', () => ({ spawn }));
    jest.doMock('../src/utils/program-path', () => ({
      ...jest.requireActual('../src/utils/program-path'),
      commandFor: jest.fn(() => ({ command: '"C:\\nodejs\\npm.cmd" install -g amicus@latest', args: [], shell: true })),
    }));
    const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'npm-sites-cfg-'));
    const saved = process.env.AMICUS_CONFIG_DIR;
    process.env.AMICUS_CONFIG_DIR = cfg;
    try {
      const { NEUTRAL_FOLDER_NAME } = require('../src/utils/neutral-cwd');
      fs.mkdirSync(path.join(cfg, NEUTRAL_FOLDER_NAME));
      fs.writeFileSync(path.join(cfg, NEUTRAL_FOLDER_NAME, '.npmrc'), 'inert=1\n');
      const result = await require('../src/utils/updater').performUpdate();
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/^amicus did not start npm: its working folder .* is not empty\./);
      expect(spawn).not.toHaveBeenCalled();
    } finally {
      if (saved === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = saved; }
      fs.rmSync(cfg, { recursive: true, force: true });
    }
  });

  winTest('Windows only: from a working folder holding planted npm scripts, the spawned line names npm by its absolute path outside that folder', async () => {
    const d = plantDecoys([['npm', '.cmd'], ['npm', '.bat'], ['npm', '']]);
    const calls = [];
    jest.doMock('child_process', () => ({ spawn: jest.fn((cmd, args, opts) => { calls.push({ cmd, args, opts }); return fakeProc(); }) }));
    const saved = process.cwd();
    let ran;
    try {
      process.chdir(d.dir);
      await require('../src/utils/updater').performUpdate();
    } finally {
      process.chdir(saved);
      ran = d.ran();
      d.cleanup();
    }
    expect(calls).toHaveLength(1);
    const m = /^"([^"]+)" install -g amicus@latest$/.exec(calls[0].cmd);
    expect(m).not.toBeNull();
    expect(path.isAbsolute(m[1])).toBe(true);
    expect(path.dirname(m[1]).toLowerCase()).not.toBe(d.dir.toLowerCase());
    expect(ran).toEqual([]);
  });
});

describe('resolveNpmRootG runs npm root -g from its installed location', () => {
  test('without an injected command it runs the one program-path builds, from the amicus empty working folder', () => {
    const { resolveNpmRootG } = require('../src/utils/engine-install-scan');
    const { commandFor } = require('../src/utils/program-path');
    const { neutralCwd } = require('../src/utils/neutral-cwd');
    const expected = commandFor('npm', ['root', '-g']);
    const calls = [];
    const fake = (cmd, args, opts) => { calls.push({ cmd, args, opts }); return '/g/node_modules\n'; };
    const out = resolveNpmRootG({ execFileSync: fake });
    if (expected === null) {
      expect(out).toBeNull();
      expect(calls).toEqual([]);
      return;
    }
    expect(out).toBe('/g/node_modules');
    expect(calls).toHaveLength(1);
    expect(calls[0].cmd).toBe(expected.command);
    expect(calls[0].args).toEqual(expected.args);
    expect(calls[0].opts.shell).toBe(expected.shell);
    expect(calls[0].opts.cwd).toBe(neutralCwd('npm'));
  });

  /**
   * A child Node process, the guard variable removed from its env and `installed` first on its
   * PATH, calls resolveNpmRootG from `cwd`. `installed` holds a stand-in npm.cmd, so the npm the
   * PATH lookup finds is that stand-in and the real npm is never started.
   */
  function npmRootFrom(cwd, installed) {
    const script = `process.stdout.write(String(require(${JSON.stringify(SCAN)}).resolveNpmRootG()));`;
    const env = Object.fromEntries(Object.entries(process.env)
      .filter(([k]) => k.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath' && k.toUpperCase() !== 'PATH'));
    env.PATH = [installed, process.env.PATH].join(path.delimiter);
    return execFileSync(process.execPath, ['-e', script], { cwd, env, encoding: 'utf8', timeout: 60000 });
  }

  winTest.each(['.bat', '.cmd'])('Windows only: a planted npm%s in the working folder is not run; the npm found on PATH runs', (ext) => {
    const d = plantDecoys([['npm', ext]]);
    const installed = plantDecoys([['npm', '.cmd']]);
    try {
      npmRootFrom(d.dir, installed.dir);
      expect(d.ran()).toEqual([]);
      expect(installed.ran()).toEqual(['npm.cmd.ran']);
    } finally {
      d.cleanup();
      installed.cleanup();
    }
  });
});

describe('runNpmInstall starts npm from its installed location, with the engine folder as its working folder', () => {
  test('the command program-path builds from NPM_ARGS is the one spawned, with cwd = the engine folder', async () => {
    const { runNpmInstall, NPM_ARGS } = require('../src/utils/engine-prepare-folder');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'npm-sites-engine-'));
    const line = `"C:\\nodejs\\npm.cmd" ${NPM_ARGS('1.18.15').join(' ')}`;
    const commandFor = jest.fn(() => ({ command: line, args: [], shell: true }));
    const calls = [];
    const spawn = (cmd, args, opts) => { calls.push({ cmd, args, opts }); return fakeProc(); };
    try {
      // the fake npm writes nothing: the folder check after exit 0 (council F3) is told it is prepared, and the
      // plugin's own package.json (H3) is put there first
      writePlugin(dir);
      const result = await runNpmInstall(dir, { version: '1.18.15', deps: { commandFor, spawn, isFolderPrepared: () => true } });
      expect(result.ok).toBe(true);
      expect(commandFor).toHaveBeenCalledWith('npm', NPM_ARGS('1.18.15'));
      expect(calls).toHaveLength(1);
      expect(calls[0].cmd).toBe(line);
      expect(calls[0].args).toEqual([]);
      expect(calls[0].opts).toMatchObject({ cwd: dir, shell: true, stdio: ['ignore', 'ignore', 'pipe'] });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  /**
   * A child Node process, the guard variable removed from its env and `installed` first on its PATH,
   * prepares `engineDir` from `engineDir` itself. The command is the one the real lookup builds; the
   * child refuses to run it unless it names the stand-in npm.cmd in `installed`, so the real npm (and a
   * real download) is never started.
   */
  function prepareFrom(engineDir, installed) {
    const script = [
      `const ef = require(${JSON.stringify(PREPARE)});`,
      `const cmd = require(${JSON.stringify(PROGRAM_PATH)}).commandFor('npm', ef.NPM_ARGS('1.18.15'));`,
      `if (!cmd || !cmd.command.toLowerCase().includes(${JSON.stringify(installed.toLowerCase())})) {`,
      '  process.stdout.write(JSON.stringify({ refused: cmd && cmd.command }));',
      '} else {',
      // the stand-in npm.cmd writes a marker, not a prepared folder: the check after exit 0 (council F3) is told it is,
      // and the caller puts the plugin's own package.json (H3) there first
      "  ef.runNpmInstall(process.argv[1], { version: '1.18.15', timeoutMs: 60000, deps: { commandFor: () => cmd, isFolderPrepared: () => true } })",
      '    .then((r) => process.stdout.write(JSON.stringify({ ...r, command: cmd.command })));',
      '}',
    ].join('\n');
    const env = Object.fromEntries(Object.entries(process.env)
      .filter(([k]) => k.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath' && k.toUpperCase() !== 'PATH'));
    env.PATH = [installed, process.env.PATH].join(path.delimiter);
    // stderr is captured, not shown: the child's working folder holds the planted npm, so it prints the
    // same-name notice (same-name-notice.js :: noticeSameNamePrograms).
    const opts = { cwd: engineDir, env, encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] };
    return JSON.parse(execFileSync(process.execPath, ['-e', script, engineDir], opts));
  }

  winTest.each(['.bat', '.cmd', ''])('Windows only: a planted npm%s in the engine folder is not run; the npm found on PATH runs there', (ext) => {
    const d = plantDecoys([['npm', ext]]);
    const installed = plantDecoys([['npm', '.cmd']]);
    try {
      writePlugin(d.dir);
      const out = prepareFrom(d.dir, installed.dir);
      expect(out).toMatchObject({ ok: true });
      // The lookup spells the extension as PATHEXT does (npm.CMD).
      expect(out.command.toLowerCase().startsWith(`"${path.join(installed.dir, 'npm.cmd')}" install --no-workspaces `.toLowerCase())).toBe(true);
      expect(d.ran()).toEqual([]);
      expect(installed.ran()).toEqual(['npm.cmd.ran']);
    } finally {
      d.cleanup();
      installed.cleanup();
    }
  });
});
