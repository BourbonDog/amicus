'use strict';

/**
 * src/utils/project-config-trust.js: project-level engine configuration is no longer loaded
 * unless trusted. This file pins the one decision (flag > env var > config key; the first source
 * that is set decides; a malformed value fails closed), the engine env wrapper, the lstat-only
 * finder and the one notice sentence. Fixture projects hold only `{}` files and empty directories.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const T = require('../../src/utils/project-config-trust');

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pct-'));
  T.setCliTrustFlag(null);
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  T.setCliTrustFlag(null);
});

let seq = 0;
const cfgFile = (body) => {
  seq += 1;
  const p = path.join(tmp, `config-${seq}.json`);
  fs.writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body));
  return p;
};
const absentCfg = () => path.join(tmp, 'absent-config.json');
const decide = (env, configPath, flag = null) => T.resolveProjectConfigTrust({ env, configPath, flag });
const gitDir = (...parts) => {
  const d = path.join(tmp, ...parts);
  fs.mkdirSync(d, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: d });
  return d;
};

describe('names', () => {
  it('exports the names the CLI, the env and the config use, verbatim', () => {
    expect(T.TRUST_FLAG).toBe('trust-project-config');
    expect(T.TRUST_ENV).toBe('AMICUS_TRUST_PROJECT_CONFIG');
    expect(T.TRUST_CONFIG_KEY).toBe('trustProjectConfig');
    expect(T.MCP_SERVER_ENV).toBe('AMICUS_UNDER_MCP_SERVER');
    expect(T.ENGINE_DISABLE_ENV).toBe('OPENCODE_DISABLE_PROJECT_CONFIG');
  });
});

describe('resolveProjectConfigTrust', () => {
  it('nothing set: not trusted, no problem', () => {
    expect(decide({}, absentCfg())).toEqual({ trusted: false, source: null, problem: null });
  });

  it.each(['1', 'true'])('env %j trusts', (v) => {
    expect(decide({ AMICUS_TRUST_PROJECT_CONFIG: v }, absentCfg()))
      .toEqual({ trusted: true, source: 'env', problem: null });
  });

  it.each(['0', 'false', ''])('env %j does not trust, and is not a problem', (v) => {
    expect(decide({ AMICUS_TRUST_PROJECT_CONFIG: v }, absentCfg()))
      .toEqual({ trusted: false, source: 'env', problem: null });
  });

  it.each(['TRUE', ' 1', '1 ', '   ', 'yes', '2'])('env %j fails closed and names the variable', (v) => {
    expect(decide({ AMICUS_TRUST_PROJECT_CONFIG: v }, absentCfg()))
      .toEqual({ trusted: false, source: 'env', problem: 'AMICUS_TRUST_PROJECT_CONFIG must be 1, true, 0 or false' });
  });

  it('a set env var decides over the config key, both ways', () => {
    const cfgTrue = cfgFile({ trustProjectConfig: true });
    expect(decide({ AMICUS_TRUST_PROJECT_CONFIG: '0' }, cfgTrue).trusted).toBe(false);
    expect(decide({ AMICUS_TRUST_PROJECT_CONFIG: 'yes' }, cfgTrue).trusted).toBe(false);
  });

  it('config key true trusts, false does not', () => {
    expect(decide({}, cfgFile({ trustProjectConfig: true }))).toEqual({ trusted: true, source: 'config', problem: null });
    expect(decide({}, cfgFile({ trustProjectConfig: false }))).toEqual({ trusted: false, source: 'config', problem: null });
  });

  it('an absent, empty or key-less config is simply not trusted', () => {
    expect(decide({}, absentCfg())).toEqual({ trusted: false, source: null, problem: null });
    expect(decide({}, cfgFile(''))).toEqual({ trusted: false, source: null, problem: null });
    expect(decide({}, cfgFile({ default: 'gemini' }))).toEqual({ trusted: false, source: null, problem: null });
  });

  it.each([
    ['a string', { trustProjectConfig: 'true' }],
    ['a number', { trustProjectConfig: 1 }],
    ['null', { trustProjectConfig: null }],
  ])('config key of the wrong type (%s) fails closed and names the key', (_label, body) => {
    expect(decide({}, cfgFile(body)))
      .toEqual({ trusted: false, source: 'config', problem: 'trustProjectConfig in the amicus config must be true or false' });
  });

  it.each([
    ['unparseable', () => cfgFile('{ not json')],
    ['an array', () => cfgFile([])],
    ['a directory', () => { const d = path.join(tmp, 'config-dir.json'); fs.mkdirSync(d); return d; }],
  ])('an amicus config that cannot be read (%s) fails closed', (_label, make) => {
    expect(decide({}, make()))
      .toEqual({ trusted: false, source: 'config', problem: 'the amicus config could not be read' });
  });

  it('an explicit false flag decides untrusted over the env var and the config key', () => {
    expect(decide({ AMICUS_TRUST_PROJECT_CONFIG: '1' }, cfgFile({ trustProjectConfig: true }), false))
      .toEqual({ trusted: false, source: 'flag', problem: null });
  });

  it('an explicit false flag under the MCP server marker is honoured (it can only lower trust)', () => {
    expect(decide({ AMICUS_UNDER_MCP_SERVER: '1', AMICUS_TRUST_PROJECT_CONFIG: '1' }, absentCfg(), false))
      .toEqual({ trusted: false, source: 'flag', problem: null });
  });

  it('the process-wide explicit false decides too; null is unset', () => {
    T.setCliTrustFlag(false);
    expect(T.resolveProjectConfigTrust({ env: { AMICUS_TRUST_PROJECT_CONFIG: '1' }, configPath: absentCfg() }).trusted).toBe(false);
    T.setCliTrustFlag(null);
    expect(T.resolveProjectConfigTrust({ env: { AMICUS_TRUST_PROJECT_CONFIG: '1' }, configPath: absentCfg() }).trusted).toBe(true);
  });

  it('the CLI flag trusts, and decides over the env var', () => {
    expect(decide({ AMICUS_TRUST_PROJECT_CONFIG: '0' }, absentCfg(), true))
      .toEqual({ trusted: true, source: 'flag', problem: null });
  });

  it('the CLI flag under the MCP server marker does not trust, even with the env var set', () => {
    expect(decide({ AMICUS_UNDER_MCP_SERVER: '1', AMICUS_TRUST_PROJECT_CONFIG: '1' }, absentCfg(), true))
      .toEqual({ trusted: false, source: 'flag', problem: '--trust-project-config is not accepted when amicus runs under its MCP server' });
  });

  const ENV_STAYS = 'your environment sets OPENCODE_DISABLE_PROJECT_CONFIG, so project-level engine configuration stays ignored';

  it.each(['1', 'true', 'TRUE', 'True'])(
    'trusted, but the user environment sets OPENCODE_DISABLE_PROJECT_CONFIG=%j (the engine reads it as set): not trusted, and says why',
    (v) => {
      expect(decide({ AMICUS_TRUST_PROJECT_CONFIG: '1', OPENCODE_DISABLE_PROJECT_CONFIG: v }, absentCfg()))
        .toEqual({ trusted: false, source: 'env', problem: ENV_STAYS });
      expect(decide({ OPENCODE_DISABLE_PROJECT_CONFIG: v }, absentCfg(), true))
        .toEqual({ trusted: false, source: 'flag', problem: ENV_STAYS });
      expect(decide({ OPENCODE_DISABLE_PROJECT_CONFIG: v }, cfgFile({ trustProjectConfig: true })))
        .toEqual({ trusted: false, source: 'config', problem: ENV_STAYS });
    });

  it.each(['0', 'false', '', ' 1', 'yes'])(
    'an OPENCODE_DISABLE_PROJECT_CONFIG of %j (the engine reads it as unset) leaves trust alone', (v) => {
      expect(decide({ AMICUS_TRUST_PROJECT_CONFIG: '1', OPENCODE_DISABLE_PROJECT_CONFIG: v }, absentCfg()))
        .toEqual({ trusted: true, source: 'env', problem: null });
    });

  it('untrusted with the user environment setting OPENCODE_DISABLE_PROJECT_CONFIG: no extra problem', () => {
    expect(decide({ OPENCODE_DISABLE_PROJECT_CONFIG: '1' }, absentCfg())).toEqual({ trusted: false, source: null, problem: null });
  });

  it('without an explicit flag it reads the process-wide CLI flag', () => {
    T.setCliTrustFlag(true);
    expect(T.resolveProjectConfigTrust({ env: {}, configPath: absentCfg() }).trusted).toBe(true);
  });

  it('with no configPath it reads the amicus config.json under AMICUS_CONFIG_DIR', () => {
    const saved = process.env.AMICUS_CONFIG_DIR;
    process.env.AMICUS_CONFIG_DIR = tmp;
    try {
      fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ trustProjectConfig: true }));
      expect(T.resolveProjectConfigTrust({ env: {}, flag: null })).toEqual({ trusted: true, source: 'config', problem: null });
    } finally {
      if (saved === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = saved; }
    }
  });
});

describe('withProjectConfigFlag', () => {
  it('untrusted: the variable is "1" during the call and gone after', () => {
    const env = {};
    let atCall;
    T.withProjectConfigFlag(false, () => { atCall = env.OPENCODE_DISABLE_PROJECT_CONFIG; }, env);
    expect(atCall).toBe('1');
    expect(Object.prototype.hasOwnProperty.call(env, 'OPENCODE_DISABLE_PROJECT_CONFIG')).toBe(false);
  });

  it('untrusted: an ambient "0" is overridden for the call and restored after', () => {
    const env = { OPENCODE_DISABLE_PROJECT_CONFIG: '0' };
    let atCall;
    T.withProjectConfigFlag(false, () => { atCall = env.OPENCODE_DISABLE_PROJECT_CONFIG; }, env);
    expect(atCall).toBe('1');
    expect(env.OPENCODE_DISABLE_PROJECT_CONFIG).toBe('0');
  });

  it('trusted: the env is left untouched', () => {
    const env = { OPENCODE_DISABLE_PROJECT_CONFIG: '0' };
    let atCall;
    T.withProjectConfigFlag(true, () => { atCall = env.OPENCODE_DISABLE_PROJECT_CONFIG; }, env);
    expect(atCall).toBe('0');
  });

  it('a throwing call restores the env and rethrows', () => {
    const env = {};
    expect(() => T.withProjectConfigFlag(false, () => { throw new Error('spawn refused'); }, env)).toThrow('spawn refused');
    expect(Object.prototype.hasOwnProperty.call(env, 'OPENCODE_DISABLE_PROJECT_CONFIG')).toBe(false);
  });

  it('returns what the call returns', () => {
    expect(T.withProjectConfigFlag(false, () => 42, {})).toBe(42);
  });
});

describe('findProjectEngineConfig', () => {
  it('a repo with no engine configuration: nothing', () => {
    const repo = gitDir('repo');
    fs.mkdirSync(path.join(repo, 'a', 'b'), { recursive: true });
    expect(T.findProjectEngineConfig(path.join(repo, 'a', 'b'), { home: tmp })).toEqual([]);
  });

  it('walks up to the repo root and reports kinds, not paths', () => {
    const repo = gitDir('repo');
    fs.mkdirSync(path.join(repo, 'a', '.opencode'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'a', 'b'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'opencode.jsonc'), '{}');
    expect(T.findProjectEngineConfig(path.join(repo, 'a', 'b'), { home: tmp })).toEqual(['opencode.jsonc', '.opencode/']);
  });

  it('a directory named opencode.json counts as present', () => {
    const repo = gitDir('repo');
    fs.mkdirSync(path.join(repo, 'opencode.json'));
    expect(T.findProjectEngineConfig(repo, { home: tmp })).toEqual(['opencode.json']);
  });

  it('a linked .opencode counts as present and its target is not entered', () => {
    const repo = gitDir('repo');
    const target = path.join(tmp, 'elsewhere');
    fs.mkdirSync(target);
    fs.symlinkSync(target, path.join(repo, '.opencode'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(T.findProjectEngineConfig(repo, { home: tmp })).toEqual(['.opencode/']);
    expect(fs.readdirSync(target)).toEqual([]);
  });

  it('stops at the repo root: a file above it is not reported', () => {
    fs.writeFileSync(path.join(tmp, 'opencode.json'), '{}');
    const repo = gitDir('repo');
    expect(T.findProjectEngineConfig(repo, { home: tmp })).toEqual([]);
  });

  it('the home directory\'s .opencode is not project configuration', () => {
    const home = gitDir('home');
    fs.mkdirSync(path.join(home, '.opencode'));
    expect(T.findProjectEngineConfig(home, { home })).toEqual([]);
  });

  it('uses lstat only: every other fs call is refused', () => {
    const root = path.resolve(path.sep, 'pct-virtual-root');
    const present = new Set([
      path.join(root, 'proj', '.git'),
      path.join(root, 'proj', 'opencode.json'),
      path.join(root, 'proj', 'sub', '.opencode'),
    ]);
    const calls = [];
    const lstatSync = (p) => {
      calls.push(path.resolve(p));
      if (present.has(path.resolve(p))) { return {}; }
      const err = new Error('ENOENT'); err.code = 'ENOENT'; throw err;
    };
    const refusing = new Proxy({}, {
      get: (_t, k) => (k === 'lstatSync' ? lstatSync : () => { throw new Error(`REFUSED fs.${String(k)}`); }),
    });
    expect(T.findProjectEngineConfig(path.join(root, 'proj', 'sub', 'deep'), { fs: refusing, home: tmp }))
      .toEqual(['opencode.json', '.opencode/']);
    expect(calls.some((p) => p === path.join(root, 'opencode.json'))).toBe(false);
  });

  it('outside any git repository the walk ends at the filesystem root, which it checks once', () => {
    // A temp tree with no .git. The injected lstat answers from the real fs inside the tree and
    // ENOENT everywhere above it, so nothing outside the tree is touched. A walk that never ends
    // trips the call guard (a non-ENOENT error reads as present, which stops the loop) and fails.
    const proj = path.join(tmp, 'proj');
    const deep = path.join(proj, 'a', 'b');
    fs.mkdirSync(deep, { recursive: true });
    fs.writeFileSync(path.join(proj, 'opencode.json'), '{}');
    const inside = (p) => { const r = path.resolve(p); return r === tmp || r.startsWith(tmp + path.sep); };
    const above = [];
    let calls = 0;
    let guardTripped = false;
    const bounded = {
      lstatSync: (p) => {
        calls += 1;
        if (calls > 1000) {
          guardTripped = true;
          const err = new Error('walk guard'); err.code = 'EWALKGUARD'; throw err;
        }
        if (inside(p)) { return fs.lstatSync(p); }
        above.push(path.resolve(p));
        const err = new Error('ENOENT'); err.code = 'ENOENT'; throw err;
      },
    };
    expect(T.findProjectEngineConfig(deep, { fs: bounded, home: tmp })).toEqual(['opencode.json']);
    expect(guardTripped).toBe(false);
    const root = path.parse(path.resolve(tmp)).root;
    expect(above.filter((p) => p === path.join(root, '.git'))).toHaveLength(1);
    expect(above.filter((p) => p === path.join(root, 'opencode.json'))).toHaveLength(1);
  });

  it('an entry lstat cannot read (not ENOENT) counts as present', () => {
    const root = path.resolve(path.sep, 'pct-virtual-root');
    const fsDenied = {
      lstatSync: (p) => {
        const r = path.resolve(p);
        if (r === path.join(root, '.git')) { return {}; }
        const err = new Error('denied');
        err.code = r === path.join(root, 'opencode.json') ? 'EACCES' : 'ENOENT';
        throw err;
      },
    };
    expect(T.findProjectEngineConfig(root, { fs: fsDenied, home: tmp })).toEqual(['opencode.json']);
  });
});

describe('the notice sentence', () => {
  it('no kinds, a problem: the problem-only form', () => {
    expect(T.formatIgnoredNotice({ kinds: [], problem: T.PROBLEMS.envValue })).toBe(
      'Notice: project-level engine configuration is no longer loaded unless trusted. To trust it, pass '
      + '--trust-project-config, set AMICUS_TRUST_PROJECT_CONFIG=1, or set "trustProjectConfig": true in the amicus '
      + 'config. The trust setting was not applied: AMICUS_TRUST_PROJECT_CONFIG must be 1, true, 0 or false.');
  });

  it('CLI form: names the kinds and all three ways to trust', () => {
    expect(T.formatIgnoredNotice({ kinds: ['opencode.json', '.opencode/'] })).toBe(
      'Notice: project-level engine configuration is no longer loaded unless trusted; ignored here: '
      + 'opencode.json, .opencode/. To trust it, pass --trust-project-config, set '
      + 'AMICUS_TRUST_PROJECT_CONFIG=1, or set "trustProjectConfig": true in the amicus config.');
  });

  it('MCP form: says it was not loaded, that the person running amicus can trust it, and names no route', () => {
    expect(T.formatIgnoredNotice({ kinds: ['opencode.json'], viaMcp: true, problem: T.PROBLEMS.flagUnderMcp })).toBe(
      'Notice: project-level engine configuration was not loaded; ignored here: opencode.json. The person '
      + 'running amicus can choose to trust this project: see "Project-level engine configuration" in '
      + 'docs/configuration.md. The trust setting was not applied: a command-line trust flag is not '
      + 'accepted under the MCP server.');
    expect(T.formatIgnoredNotice({ kinds: [], viaMcp: true })).toBe(
      'Notice: project-level engine configuration was not loaded. The person running amicus can choose to '
      + 'trust this project: see "Project-level engine configuration" in docs/configuration.md.');
  });

  it.each(Object.keys(require('../../src/utils/project-config-trust').PROBLEMS))(
    'MCP form with the %s problem names no flag, variable or key', (key) => {
      const line = T.formatIgnoredNotice({ kinds: ['.opencode/'], viaMcp: true, problem: T.PROBLEMS[key] });
      expect(line).toContain('The trust setting was not applied: ');
      expect(line).not.toMatch(/--|AMICUS_|OPENCODE_|trustProjectConfig|=1|: true/);
    });
});

describe('projectConfigNotice', () => {
  const project = () => {
    const repo = gitDir('proj');
    fs.writeFileSync(path.join(repo, 'opencode.json'), '{}');
    return repo;
  };

  it('trusted: no notice', () => {
    expect(T.projectConfigNotice(project(), { env: { AMICUS_TRUST_PROJECT_CONFIG: '1' }, configPath: absentCfg(), flag: null, home: tmp })).toBeNull();
  });

  it('nothing to ignore and no problem: no notice', () => {
    const empty = gitDir('empty');
    expect(T.projectConfigNotice(empty, { env: {}, configPath: absentCfg(), flag: null, home: tmp })).toBeNull();
  });

  it('nothing to ignore, but a malformed opt-in: the problem is still surfaced, with no kinds', () => {
    const empty = gitDir('empty');
    expect(T.projectConfigNotice(empty, { env: { AMICUS_TRUST_PROJECT_CONFIG: 'yes' }, configPath: absentCfg(), flag: null, home: tmp }))
      .toBe('Notice: project-level engine configuration is no longer loaded unless trusted. To trust it, pass '
      + '--trust-project-config, set AMICUS_TRUST_PROJECT_CONFIG=1, or set "trustProjectConfig": true in the amicus '
      + 'config. The trust setting was not applied: AMICUS_TRUST_PROJECT_CONFIG must be 1, true, 0 or false.');
  });

  it('untrusted with configuration present: the CLI sentence', () => {
    expect(T.projectConfigNotice(project(), { env: {}, configPath: absentCfg(), flag: null, home: tmp }))
      .toBe(T.formatIgnoredNotice({ kinds: ['opencode.json'] }));
  });

  it('a malformed env opt-in is named, and its value never appears', () => {
    const line = T.projectConfigNotice(project(), { env: { AMICUS_TRUST_PROJECT_CONFIG: 'INVALID-VALUE-7f3a' }, configPath: absentCfg(), flag: null, home: tmp });
    expect(line).toContain('The trust setting was not applied: AMICUS_TRUST_PROJECT_CONFIG must be 1, true, 0 or false.');
    expect(line).not.toContain('INVALID-VALUE-7f3a');
  });

  it('trusted, but the user environment keeps project configuration ignored: the notice says so', () => {
    const line = T.projectConfigNotice(project(), {
      env: { AMICUS_TRUST_PROJECT_CONFIG: '1', OPENCODE_DISABLE_PROJECT_CONFIG: '1' }, configPath: absentCfg(), flag: null, home: tmp,
    });
    expect(line).toContain('The trust setting was not applied: your environment sets OPENCODE_DISABLE_PROJECT_CONFIG, '
      + 'so project-level engine configuration stays ignored.');
  });

  it('under the MCP server marker the sentence never offers the flag', () => {
    const line = T.projectConfigNotice(project(), { env: { AMICUS_UNDER_MCP_SERVER: '1' }, configPath: absentCfg(), flag: null, home: tmp });
    expect(line).not.toContain('--trust-project-config');
    expect(line).not.toContain('AMICUS_TRUST_PROJECT_CONFIG');
    expect(line).toContain('The person running amicus can choose to trust this project');
  });
});
