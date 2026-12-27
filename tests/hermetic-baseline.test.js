'use strict';

const os = require('os');
const path = require('path');
const fs = require('fs');
const { getConfigDir } = require('../src/utils/config');
const { getEnvPath } = require('../src/utils/api-key-store');

// Proves the global setupFiles hermetic baseline (tests/setup/hermetic-config-dir.js):
// with NO per-test env setup, every config/keys read must resolve into an os.tmpdir()
// scratch dir, never the real ~/.config/amicus. If this suite fails, a test run can
// read or clobber the developer's real config and API keys.
describe('hermetic test baseline (global setupFiles)', () => {
  const tmpReal = fs.realpathSync(os.tmpdir());
  const isUnderTmp = (p) => {
    const rel = path.relative(tmpReal, fs.realpathSync(p));
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  };

  test('AMICUS_CONFIG_DIR and AMICUS_ENV_DIR are pinned under os.tmpdir()', () => {
    expect(process.env.AMICUS_CONFIG_DIR).toBeTruthy();
    expect(process.env.AMICUS_ENV_DIR).toBeTruthy();
    expect(isUnderTmp(process.env.AMICUS_CONFIG_DIR)).toBe(true);
    expect(isUnderTmp(process.env.AMICUS_ENV_DIR)).toBe(true);
  });

  test('getConfigDir() and getEnvPath() resolve inside os.tmpdir(), not real home', () => {
    expect(isUnderTmp(getConfigDir())).toBe(true);
    expect(isUnderTmp(path.dirname(getEnvPath()))).toBe(true);
    const realHome = process.env.HOME || process.env.USERPROFILE;
    if (realHome) {
      const realConfig = path.join(realHome, '.config', 'amicus');
      expect(getConfigDir().startsWith(realConfig)).toBe(false);
    }
  });

  test('the pinned config dir holds no real config.json (a fresh, empty sandbox)', () => {
    expect(fs.existsSync(path.join(process.env.AMICUS_CONFIG_DIR, 'config.json'))).toBe(false);
  });
});

// jest.config.js drops the pin, and tests/setup/global-setup.js leaves engine preparation on, for the integration rails,
// judged from the command line. A unit file whose name merely ends the same way must get neither: passed by name, it
// once ran the whole run against the real ~/.config/amicus.
describe('which command lines are an integration run', () => {
  const { execFileSync } = require('child_process');
  /** What the config and the global setup do for `jest <arg>`, in a child node process: no jest run, no scratch folder. */
  const setupFor = (arg) => JSON.parse(execFileSync(process.execPath, ['-e',
    `process.argv = ['node', 'jest', ${JSON.stringify(arg)}];
     delete process.env.AMICUS_ENGINE_PREPARE;
     const c = require('./jest.config.js');
     Object.assign(require('./tests/setup/run-isolation'), { scrubGitEnv() {}, pruneStaleRunScratch() {}, createRunScratch: () => 'none' });
     require('./tests/setup/global-setup')().then(() => console.log(JSON.stringify({
       setupFiles: c.setupFiles, afterEnv: c.setupFilesAfterEnv, enginePrepare: process.env.AMICUS_ENGINE_PREPARE })));`],
  { encoding: 'utf-8', cwd: path.join(__dirname, '..') }));
  const UNIT = { setupFiles: ['<rootDir>/tests/setup/hermetic-config-dir.js'], afterEnv: ['<rootDir>/tests/setup/no-real-signal.js'], enginePrepare: '0' };

  // Named mutant NODOT: match `integration.test.js` without its leading dot.
  test.each([
    ['tests/mcp-discovery-integration.test.js'],
    ['tests\\mcp-discovery-integration.test.js'],
    ['tests/hermetic-baseline.test.js'],
  ])('%s is not: pinned, engine preparation off', (arg) => { expect(setupFor(arg)).toEqual(UNIT); });

  // Named mutant NEVERINTEGRATION: no command line is one.
  test.each([
    ['--testMatch=**/tests/**/*.integration.test.js'],
    ['tests/shared-server-e2e.integration.test.js'],
  ])('%s is one: neither', (arg) => { expect(setupFor(arg)).toEqual({}); });
});

// The two are decided once for the whole command, so a command that mentions an integration file takes the protection
// away from any unit file it runs too. On 2026-12-26 such a run wrote into the real ~/.config/amicus.
describe('a command that names integration files and could also run unit files is refused', () => {
  const { spawnSync } = require('child_process');
  const { mixedRunRefusal } = require('./setup/integration-run');
  const INTEGRATION = 'tests/shared-server-e2e.integration.test.js';

  // Named mutant ALLOWMIX: never refuse. Every one of these collects unit files; jest reads the last two as all files.
  test.each([
    [['**/tests/**/*.test.js']],
    [['**/tests/**/*.integration.test.js', '**/tests/**/*.test.js']],
    [['**/tests/**/!(*.integration.test.js)']],
    [['**/tests/council?(.integration.test.js|.test.js)']],
    [['!**/*.integration.test.js']],
    [[]],
  ])('refused with testMatch %j', (testMatch) => { expect(mixedRunRefusal(testMatch, true)).toMatch(/separate commands/); });

  // Named mutant REFUSEALL: refuse every integration run.
  test('a rail, whose testMatch collects integration files only, is allowed', () => {
    expect(mixedRunRefusal(['**/tests/**/*.integration.test.js'], true)).toBeNull();
    expect(mixedRunRefusal(['**/tests/**/*.integration.test.js', INTEGRATION], true)).toBeNull(); // --testMatch swallowed a name
  });
  test('a command that names no integration file is allowed', () => {
    expect(mixedRunRefusal(['**/tests/**/*.test.js'], false)).toBeNull();
  });

  test('jest itself stops before any test file runs', () => {
    const r = spawnSync(process.execPath, [require.resolve('jest/bin/jest'), 'tests/utils/monotonic-clock.test.js', INTEGRATION],
      { encoding: 'utf-8', cwd: path.join(__dirname, '..') });
    expect(r.stderr).toMatch(/separate commands/);
    expect(r.stderr).toMatch(/--testMatch='\*\*\/<name>\.integration\.test\.js'/); // the paid form: the keyless command skips a paid file
    expect(r.stderr).not.toMatch(/PASS|FAIL/);
    expect(r.status).toBe(1);
  }, 60000);
});
