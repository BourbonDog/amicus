// tests/npm-command-sites.test.js
'use strict';

/**
 * npm runs from its installed location with the OS temp folder as its working folder at both
 * amicus sites that start it: utils/updater.js :: performUpdate (`npm install -g amicus@latest`;
 * child_process is a recording spy here, nothing is installed) and utils/engine-install-scan.js ::
 * resolveNpmRootG (`npm root -g`; the "Windows only:" rows run it in a child Node process, from a
 * folder holding a planted npm script, with a stand-in npm.cmd first on the child's PATH, so the
 * real npm is never started; both are tests/helpers/decoy-project.js scripts).
 */
const { execFileSync } = require('child_process');
const EventEmitter = require('events');
const path = require('path');
const { plantDecoys } = require('./helpers/decoy-project');

const winTest = process.platform === 'win32' ? test : test.skip;
const SCAN = path.join(__dirname, '..', 'src', 'utils', 'engine-install-scan.js');
const NOT_STARTED = 'npm could not be started from its installed location; run `npm install -g amicus@latest` yourself.';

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

  test('the command program-path builds is the one spawned, with the OS temp folder as the working folder', async () => {
    const calls = [];
    jest.doMock('child_process', () => ({ spawn: jest.fn((cmd, args, opts) => { calls.push({ cmd, args, opts }); return fakeProc(); }) }));
    jest.doMock('../src/utils/program-path', () => ({
      ...jest.requireActual('../src/utils/program-path'),
      commandFor: jest.fn(() => ({ command: '"C:\\nodejs\\npm.cmd" install -g amicus@latest', args: [], shell: true })),
    }));
    const { NEUTRAL_CWD, commandFor } = require('../src/utils/program-path');
    const result = await require('../src/utils/updater').performUpdate();
    expect(result).toEqual({ success: true });
    expect(commandFor).toHaveBeenCalledWith('npm', ['install', '-g', 'amicus@latest']);
    expect(calls).toEqual([{
      cmd: '"C:\\nodejs\\npm.cmd" install -g amicus@latest',
      args: [],
      opts: { stdio: ['ignore', 'pipe', 'pipe'], shell: true, cwd: NEUTRAL_CWD },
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
  test('without an injected command it runs the one program-path builds, from the OS temp folder', () => {
    const { resolveNpmRootG } = require('../src/utils/engine-install-scan');
    const { commandFor, NEUTRAL_CWD } = require('../src/utils/program-path');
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
    expect(calls[0].opts.cwd).toBe(NEUTRAL_CWD);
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
