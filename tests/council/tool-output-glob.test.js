// tests/council/tool-output-glob.test.js
'use strict';

/**
 * #307 step 3a, Task 5c: the engine's tool-output glob, built the way opencode 1.18.15 builds
 * it, and the seat's object-form `external_directory` that denies it by name (measured: the
 * engine then skips appending its own allow). Named mutants pinned here:
 *   GLOBREALPATH    — the glob is realpath'ed (the engine never does): 'a data folder reached
 *                     through a link is returned as typed, not resolved'.
 *   GLOBENVMISMATCH — the glob is built from another env than the one the engine is spawned
 *                     with (the SDK spreads process.env into the spawn): 'preflightSeatTools
 *                     registers the seat with the glob of the env the engine gets'.
 *   TOOLOUTPUTALLOWED — the seat omits the second deny: 'the seat denies exactly * and the
 *                     tool-output glob, in that order' (and seat-tools.test.js).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { engineToolOutputGlob, sealedExternalDirectory } = require('../../src/council/tool-output-glob');

const homeForm = () => path.join(os.homedir(), '.local', 'share', 'opencode', 'tool-output', '*');

describe('engineToolOutputGlob', () => {
  test('with XDG_DATA_HOME set: <XDG_DATA_HOME>/opencode/tool-output/*', () => {
    const xdg = path.join(os.tmpdir(), 'tog-xdg');
    expect(engineToolOutputGlob({ XDG_DATA_HOME: xdg })).toBe(path.join(xdg, 'opencode', 'tool-output', '*'));
  });

  test('with XDG_DATA_HOME unset: falls back to <home>/.local/share', () => {
    expect(engineToolOutputGlob({})).toBe(homeForm());
  });

  test('with XDG_DATA_HOME empty: falls back, as the engine\'s || does', () => {
    expect(engineToolOutputGlob({ XDG_DATA_HOME: '' })).toBe(homeForm());
  });

  test('ends with the platform separator and *', () => {
    expect(engineToolOutputGlob({}).endsWith(`${path.sep}*`)).toBe(true);
    expect(engineToolOutputGlob({ XDG_DATA_HOME: os.tmpdir() }).endsWith(`${path.sep}*`)).toBe(true);
  });

  test('defaults to process.env', () => {
    const original = process.env.XDG_DATA_HOME;
    const xdg = path.join(os.tmpdir(), 'tog-default-env');
    try {
      process.env.XDG_DATA_HOME = xdg;
      expect(engineToolOutputGlob()).toBe(path.join(xdg, 'opencode', 'tool-output', '*'));
    } finally {
      if (original === undefined) { delete process.env.XDG_DATA_HOME; } else { process.env.XDG_DATA_HOME = original; }
    }
  });

  test('a data folder reached through a link is returned as typed, not resolved (GLOBREALPATH)', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tog-link-'));
    try {
      const target = path.join(tmp, 'real');
      fs.mkdirSync(path.join(target, 'opencode', 'tool-output'), { recursive: true });
      const link = path.join(tmp, 'link');
      fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
      expect(engineToolOutputGlob({ XDG_DATA_HOME: link })).toBe(path.join(link, 'opencode', 'tool-output', '*'));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('sealedExternalDirectory', () => {
  test('the seat denies exactly * and the tool-output glob, in that order (TOOLOUTPUTALLOWED)', () => {
    const env = { XDG_DATA_HOME: path.join(os.tmpdir(), 'tog-sealed') };
    const sealed = sealedExternalDirectory(env);
    expect(Object.entries(sealed)).toEqual([['*', 'deny'], [engineToolOutputGlob(env), 'deny']]);
  });

  test('each call returns a fresh object', () => {
    expect(sealedExternalDirectory({})).not.toBe(sealedExternalDirectory({}));
  });
});

describe('the seat is registered with the glob of the env the engine is spawned with', () => {
  // src/opencode-client.js :: startServer -> @opencode-ai/sdk createOpencodeServer spawns the
  // engine with `env: { ...process.env, ... }`; amicus never sets XDG_DATA_HOME on that spawn.
  test('preflightSeatTools registers the seat with the glob of the env the engine gets (GLOBENVMISMATCH)', () => {
    const { preflightSeatTools } = require('../../src/council/run-seat-tools');
    const original = process.env.XDG_DATA_HOME;
    const xdg = path.join(os.tmpdir(), 'tog-engine-env');
    try {
      process.env.XDG_DATA_HOME = xdg;
      const res = preflightSeatTools({ tools: ['webfetch'], runDir: path.join(os.tmpdir(), 'tog-run'), project: os.tmpdir() });
      expect(res.error).toBeNull();
      const want = path.join(xdg, 'opencode', 'tool-output', '*');
      expect(Object.entries(res.councilAgents['council-seat'].permission.external_directory)).toEqual([['*', 'deny'], [want, 'deny']]);
      expect(Object.entries(res.councilAgents['council-support'].permission.external_directory)).toEqual([['*', 'deny'], [want, 'deny']]);
    } finally {
      if (original === undefined) { delete process.env.XDG_DATA_HOME; } else { process.env.XDG_DATA_HOME = original; }
    }
  });
});
