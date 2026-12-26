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

// jest.config.js drops the pin for the integration rails, judged from the command line. A unit file whose name merely
// ends the same way must keep it: passed by name, it once ran the whole run against the real ~/.config/amicus.
describe('jest.config.js: which command lines drop the hermetic pin', () => {
  const { execFileSync } = require('child_process');
  /** The config's setup files for `jest <arg>`, evaluated in a child node process (no jest run). */
  const setupFor = (arg) => JSON.parse(execFileSync(process.execPath, ['-e',
    `process.argv = ['node', 'jest', ${JSON.stringify(arg)}];
     const c = require(${JSON.stringify(path.join(__dirname, '..', 'jest.config.js'))});
     console.log(JSON.stringify([c.setupFiles || null, c.setupFilesAfterEnv || null]));`], { encoding: 'utf-8' }));
  const PINNED = [['<rootDir>/tests/setup/hermetic-config-dir.js'], ['<rootDir>/tests/setup/no-real-signal.js']];

  // Named mutant NODOT: match `integration.test.js` without its leading dot.
  test.each([
    ['tests/mcp-discovery-integration.test.js'],
    ['tests\\mcp-discovery-integration.test.js'],
    ['tests/hermetic-baseline.test.js'],
  ])('%s keeps it', (arg) => { expect(setupFor(arg)).toEqual(PINNED); });

  // Named mutant NEVERINTEGRATION: never drop it.
  test.each([
    ['--testMatch=**/tests/**/*.integration.test.js'],
    ['tests/shared-server-e2e.integration.test.js'],
  ])('%s drops it', (arg) => { expect(setupFor(arg)).toEqual([null, null]); });
});
