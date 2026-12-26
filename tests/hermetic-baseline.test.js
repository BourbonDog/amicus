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
