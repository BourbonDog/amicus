'use strict';
/**
 * Two guards on the test run itself (tests/setup/run-isolation.js, wired by jest.config.js globalSetup and
 * globalTeardown):
 *
 * 1. git's own variables (GIT_DIR, GIT_CONFIG_PARAMETERS, ...) are removed before any worker starts. In a
 *    linked worktree the pre-push hook runs with an absolute GIT_DIR, and every suite that ran git with the
 *    default environment then wrote into the REAL repository: on 2026-12-11 that set core.bare = true (no
 *    checkout worked), added an include.path to a temp file and created a tag 1234. tests/setup-hooks.test.js
 *    already stripped these variables for its own git calls; the other suites did not.
 * 2. The hermetic config folder is keyed by run as well as by worker (BACKLOG B-CI-19). It used to be
 *    os.tmpdir()/amicus-hermetic-w<N>, shared by every checkout, so two full suites at once emptied each
 *    other's folders at the start of each file (EPERM, ENOENT).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const CHILD = path.join(__dirname, 'fixtures', 'run-isolation-child.js');
const isGitVar = (k) => k.toUpperCase().startsWith('GIT_');
// Built here rather than taken from the module under test, so these git calls never depend on it.
const CLEAN_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !isGitVar(k)));
const git = (args, cwd) => execFileSync('git', args, { cwd, env: CLEAN_ENV, encoding: 'utf8' }).trim();
const iso = () => require('./setup/run-isolation');

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-iso-test-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

describe('git variables never reach a test', () => {
  test('scrubGitEnv removes every GIT_ variable in any case and keeps the rest', () => {
    const env = { GIT_DIR: '/r/.git', GIT_CONFIG_PARAMETERS: "'credential.helper='", git_work_tree: '/r', PATH: '/bin', MYGIT_DIR: 'kept', AMICUS_X: '1' };
    expect(iso().scrubGitEnv(env).sort()).toEqual(['GIT_CONFIG_PARAMETERS', 'GIT_DIR', 'git_work_tree']);
    expect(env).toEqual({ PATH: '/bin', MYGIT_DIR: 'kept', AMICUS_X: '1' });
  });

  test('after the global setup, git with the default environment uses its own repository, not an exported GIT_DIR', () => {
    const sentinel = path.join(tmp, 'sentinel');
    const own = path.join(tmp, 'own');
    const bare = path.join(tmp, 'bare.git');
    git(['init', '-q', sentinel], tmp);
    git(['init', '-q', own], tmp);
    const r = spawnSync(process.execPath, [CHILD, own, bare], {
      env: { ...CLEAN_ENV, GIT_DIR: path.join(sentinel, '.git'), GIT_CONFIG_PARAMETERS: "'credential.helper='" },
      encoding: 'utf8',
    });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.gitVars).toEqual([]);
    expect(out.gitDir).toBe(git(['rev-parse', '--absolute-git-dir'], own));
    // The damage seen on 2026-12-11: `git init --bare` with a leaked GIT_DIR re-initialises THAT repository as bare.
    expect(git(['config', '--get', 'core.bare'], sentinel)).toBe('false');
    expect(git(['rev-parse', '--is-bare-repository'], bare)).toBe('true');
    // The run folder exists between setup and teardown, and teardown removes it.
    expect(out.runDirExisted).toBe(true);
    expect(out.runDirAfterTeardown).toBe(false);
  });

  test('no GIT_ variable is in this test file\'s environment', () => {
    expect(Object.keys(process.env).filter(isGitVar)).toEqual([]);
  });
});

test('a search variable exported in the shell never reaches a test file (#376)', () => {
  const NAMES = ['OPENCODE_ENABLE_PARALLEL', 'OPENCODE_EXPERIMENTAL_PARALLEL', 'OPENCODE_ENABLE_EXA', 'OPENCODE_EXPERIMENTAL_EXA',
    'OPENCODE_EXPERIMENTAL', 'OPENCODE_WEBSEARCH_PROVIDER'];
  const script = 'require(process.argv[1]); process.stdout.write(JSON.stringify(process.argv.slice(2).filter((n) => n in process.env)))';
  const r = spawnSync(process.execPath, ['-e', script, path.join(__dirname, 'setup', 'hermetic-config-dir.js'), ...NAMES], {
    encoding: 'utf8', env: { ...process.env, AMICUS_HERMETIC_RUN_DIR: tmp, ...Object.fromEntries(NAMES.map((n) => [n, '1'])) },
  });
  expect(r.stderr).toBe('');
  expect(JSON.parse(r.stdout)).toEqual([]);
});

describe('the hermetic config folder is keyed by run (B-CI-19)', () => {
  test('this file\'s config folder is w<worker> inside this run\'s own folder', () => {
    const runDir = process.env.AMICUS_HERMETIC_RUN_DIR;
    expect(typeof runDir).toBe('string');
    expect(path.basename(runDir)).toMatch(/^amicus-hermetic-run-/);
    expect(path.dirname(process.env.AMICUS_CONFIG_DIR)).toBe(runDir);
    expect(path.basename(process.env.AMICUS_CONFIG_DIR)).toBe(`w${process.env.JEST_WORKER_ID || '0'}`);
  });

  test('two runs get two different folders', () => {
    const a = iso().createRunScratch({ root: tmp });
    const b = iso().createRunScratch({ root: tmp });
    expect(a).not.toBe(b);
    for (const d of [a, b]) {
      expect(fs.statSync(d).isDirectory()).toBe(true);
      expect(path.dirname(d)).toBe(tmp);
      expect(path.basename(d)).toMatch(/^amicus-hermetic-run-/);
    }
  });

  test('pruning removes run folders older than a day and leaves fresh ones and other folders alone', () => {
    const old = iso().createRunScratch({ root: tmp });
    const fresh = iso().createRunScratch({ root: tmp });
    const legacy = path.join(tmp, 'amicus-hermetic-w1');
    fs.mkdirSync(legacy);
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    fs.utimesSync(old, twoDaysAgo, twoDaysAgo);
    fs.utimesSync(legacy, twoDaysAgo, twoDaysAgo);
    iso().pruneStaleRunScratch({ root: tmp });
    expect(fs.existsSync(old)).toBe(false);
    expect(fs.existsSync(fresh)).toBe(true);
    expect(fs.existsSync(legacy)).toBe(true); // an older checkout may still be using it
  });

  test('removing a run folder takes its contents and tolerates a missing or unset one', () => {
    const d = iso().createRunScratch({ root: tmp });
    fs.mkdirSync(path.join(d, 'w1'));
    fs.writeFileSync(path.join(d, 'w1', 'config.json'), '{}');
    iso().removeRunScratch(d);
    expect(fs.existsSync(d)).toBe(false);
    expect(() => iso().removeRunScratch(d)).not.toThrow();
    expect(() => iso().removeRunScratch(undefined)).not.toThrow();
  });

  test('a run folder that cannot be removed (a file still open on Windows) does not fail the run: its code is returned', () => {
    const busy = { rmSync: () => { const e = new Error('resource busy or locked'); e.code = 'EBUSY'; throw e; } };
    let out;
    expect(() => { out = iso().removeRunScratch(path.join(tmp, 'held'), { fs: busy }); }).not.toThrow();
    expect(out).toBe('EBUSY');
    expect(iso().removeRunScratch(iso().createRunScratch({ root: tmp }))).toBeNull();
  });

  test('the teardown says which folder it left behind and that a later run removes it, instead of failing a green run', async () => {
    const writes = [];
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation((s) => { writes.push(String(s)); return true; });
    const saved = process.env.AMICUS_HERMETIC_RUN_DIR;
    process.env.AMICUS_HERMETIC_RUN_DIR = path.join(tmp, 'held');
    try {
      let teardown;
      jest.isolateModules(() => {
        jest.doMock('./setup/run-isolation', () => ({ ...jest.requireActual('./setup/run-isolation'), removeRunScratch: () => 'EBUSY' }));
        teardown = require('./setup/global-teardown');
      });
      await expect(teardown()).resolves.toBeUndefined();
    } finally {
      process.env.AMICUS_HERMETIC_RUN_DIR = saved;
      spy.mockRestore();
      jest.dontMock('./setup/run-isolation');
    }
    expect(writes.join('')).toBe(`amicus tests: could not remove this run's folder ${path.join(tmp, 'held')} (EBUSY); a later run removes it after a day.\n`);
  });
});

test('a unit run turns engine preparation off, so no CLI child a test starts can prepare a real engine folder', () => {
  // tests/setup/global-setup.js; the integration canary keeps it on (src/utils/engine-prepare.js :: preparationDisabled).
  expect(process.env.AMICUS_ENGINE_PREPARE).toBe('0');
});

test('jest.config.js runs the setup and teardown on unit and integration runs alike', () => {
  const expected = { globalSetup: '<rootDir>/tests/setup/global-setup.js', globalTeardown: '<rootDir>/tests/setup/global-teardown.js' };
  const unit = require('../jest.config.js');
  expect(unit).toMatchObject(expected);
  const argv = process.argv;
  let integration;
  process.argv = [...argv, '--testMatch=**/tests/**/*.integration.test.js'];
  try { jest.isolateModules(() => { integration = require('../jest.config.js'); }); } finally { process.argv = argv; }
  expect(integration.setupFiles).toBeUndefined(); // the integration shape (no hermetic pin)
  expect(integration).toMatchObject(expected);
});
