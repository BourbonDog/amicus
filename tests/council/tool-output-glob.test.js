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
const { engineToolOutputGlob, engineHomeDir, sealedExternalDirectory } = require('../../src/council/tool-output-glob');

const homeForm = () => path.join(os.homedir(), '.local', 'share', 'opencode', 'tool-output', '*');

describe('engineToolOutputGlob', () => {
  test('with XDG_DATA_HOME set: <XDG_DATA_HOME>/opencode/tool-output/*', () => {
    const xdg = path.join(os.tmpdir(), 'tog-xdg');
    expect(engineToolOutputGlob({ XDG_DATA_HOME: xdg })).toBe(path.join(xdg, 'opencode', 'tool-output', '*'));
  });

  test('with XDG_DATA_HOME unset: falls back to <home>/.local/share, the same folder Node\'s os.homedir() gives for this env', () => {
    const { XDG_DATA_HOME: _dropped, ...withoutXdg } = process.env;
    expect(engineToolOutputGlob(withoutXdg)).toBe(homeForm());
  });

  test('with XDG_DATA_HOME empty: falls back, as the engine\'s || does', () => {
    expect(engineToolOutputGlob({ XDG_DATA_HOME: '', USERPROFILE: os.homedir(), HOME: os.homedir() })).toBe(homeForm());
  });

  // 5c fix round 1 (review m1 + the measurement): the home folder comes from the env given, as
  // libuv reads it — USERPROFILE on win32, HOME elsewhere (measured: the engine used USERPROFILE
  // when HOME differed). Named mutant HOMEFROMPROCESS: reading os.homedir() instead.
  test('a synthetic env: the home fallback is read from that env, USERPROFILE on win32 and HOME elsewhere (HOMEFROMPROCESS)', () => {
    const env = { HOME: path.join(os.tmpdir(), 'tog-H'), USERPROFILE: path.join(os.tmpdir(), 'tog-U') };
    expect(engineToolOutputGlob(env, 'win32')).toBe(path.join(env.USERPROFILE, '.local', 'share', 'opencode', 'tool-output', '*'));
    expect(engineToolOutputGlob(env, 'linux')).toBe(path.join(env.HOME, '.local', 'share', 'opencode', 'tool-output', '*'));
    expect(engineHomeDir(env, 'darwin')).toBe(env.HOME);
  });

  test('a synthetic env without the home variable falls back to the account profile', () => {
    expect(engineHomeDir({}, 'win32')).toBe(os.userInfo().homedir);
    expect(engineHomeDir({ HOME: '/elsewhere' }, 'win32')).toBe(os.userInfo().homedir);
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

// 5c fix round 1 (review I1): the launch check's refusal for a re-added tool-output allow is its
// own sentence — both folder patterns, the real causes, no opencode.json blame, no --agent.
// Named mutant TOOLOUTPUTGENERICMSG: run-seat-tools.js routing this case to renderMismatch.
describe('validateSeatToolsAgainstEngine: a re-added tool-output allow gets its own refusal', () => {
  const { validateSeatToolsAgainstEngine } = require('../../src/council/run-seat-tools');
  const { buildCouncilAgents } = require('../../src/council/seat-tools');
  let tmp;
  beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tog-validate-')); });
  afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });
  const base = [
    { permission: '*', pattern: '*', action: 'deny' },
    { permission: 'edit', pattern: '*', action: 'deny' },
    { permission: 'bash', pattern: '*', action: 'deny' },
    { permission: 'webfetch', pattern: '*', action: 'deny' },
    { permission: 'external_directory', pattern: '*', action: 'deny' },
  ];
  const run = (extra) => {
    const env = { XDG_DATA_HOME: path.join(tmp, 'amicus-data') };
    const o = { councilAgents: buildCouncilAgents({ tools: [], env }), seatTools: [], runDir: path.join(tmp, 'run'), project: tmp };
    const lister = async () => ([
      { name: 'council-seat', mode: 'primary', permission: [...base, ...extra] },
      { name: 'council-support', mode: 'primary', permission: [...base, ...extra] },
    ]);
    return { env, result: validateSeatToolsAgainstEngine(o, null, { listEngineAgentsFn: lister }) };
  };

  test('the 4.18.0 rendering [* deny, <glob> allow] refuses with the tool-output sentence and both folder patterns (TOOLOUTPUTGENERICMSG)', async () => {
    const engineAllowed = path.join(tmp, 'engine-data', 'opencode', 'tool-output', '*');
    const { env, result } = run([{ permission: 'external_directory', pattern: engineAllowed, action: 'allow' }]);
    const { error } = await result;
    expect(error.code).toBe('BAD_ARGS');
    expect(error.message.startsWith('Error: the engine re-added access to its tool-output folder, so the seat is not confined; amicus refused the run')).toBe(true);
    expect(error.message).toContain(`amicus denied the folder pattern ${engineToolOutputGlob(env)}`);
    expect(error.message).toContain(`the engine allowed ${engineAllowed}`);
    expect(error.message).toContain('XDG_DATA_HOME');
    expect(error.message).toContain('HOME and USERPROFILE');
    expect(error.message).toContain('engine version');
    expect(error.message).not.toContain('--agent');
    expect(error.message).not.toContain('opencode.json');
  });

  test('a non-tool-output external_directory allow gets the loaded-config sentence, not the tool-output one', async () => {
    const { result } = run([{ permission: 'external_directory', pattern: path.join(tmp, 'secrets', '*'), action: 'allow' }]);
    const { error } = await result;
    expect(error.message).toContain("an opencode.json the engine loaded gives amicus's council-seat agent an external_directory entry that allows or asks");
    expect(error.message).not.toContain('re-added access to its tool-output folder');
  });

  test('a clean sealed rendering passes', async () => {
    const { env, result } = run([{ permission: 'external_directory', pattern: path.join(tmp, 'x'), action: 'deny' }]);
    expect(env).toBeTruthy();
    expect(await result).toEqual({ error: null });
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

describe('final wave item 4: no home folder known at all', () => {
  const { validateSeatToolsAgainstEngine } = require('../../src/council/run-seat-tools');
  const { buildCouncilAgents } = require('../../src/council/seat-tools');
  let spy;
  beforeEach(() => { spy = jest.spyOn(os, 'userInfo').mockImplementation(() => { throw new Error('ENOENT: no passwd entry'); }); });
  afterEach(() => { spy.mockRestore(); });

  test('engineHomeDir and the glob do not throw: the glob is relative, so it can never equal the engine\'s', () => {
    expect(engineHomeDir({}, 'linux')).toBe('');
    expect(engineHomeDir({}, 'win32')).toBe('');
    const glob = engineToolOutputGlob({}, 'linux');
    expect(path.isAbsolute(glob)).toBe(false);
    expect(() => buildCouncilAgents({ tools: ['read'], env: {} })).not.toThrow();
  });

  test('the launch check then refuses with the tool-output refusal when the engine appends its own allow (fails closed)', async () => {
    const agents = buildCouncilAgents({ tools: [], env: {} });
    const sealed = Object.keys(agents['council-seat'].permission.external_directory)[1];
    const engineAllowed = path.join(os.tmpdir(), 'engine-home', '.local', 'share', 'opencode', 'tool-output', '*');
    const rules = [
      { permission: '*', pattern: '*', action: 'deny' },
      { permission: 'external_directory', pattern: '*', action: 'deny' },
      { permission: 'external_directory', pattern: sealed, action: 'deny' },
      { permission: 'external_directory', pattern: engineAllowed, action: 'allow' },
    ];
    const lister = async () => ([{ name: 'council-seat', mode: 'primary', permission: rules }, { name: 'council-support', mode: 'primary', permission: rules }]);
    const o = { councilAgents: agents, seatTools: [], runDir: path.join(os.tmpdir(), 'tog-nohome-run'), project: os.tmpdir() };
    const { error } = await validateSeatToolsAgainstEngine(o, null, { listEngineAgentsFn: lister });
    expect(error.message.startsWith('Error: the engine re-added access to its tool-output folder')).toBe(true);
  });
});
