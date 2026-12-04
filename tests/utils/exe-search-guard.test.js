// tests/utils/exe-search-guard.test.js
'use strict';

/**
 * src/utils/exe-search-guard.js :: applyExeSearchGuard. The unit rows run everywhere on a plain
 * object. The "Windows only:" rows start a child Node process whose env lacks the variable; the
 * child applies the guard, then starts `npm --version` through cmd.exe from a folder holding a
 * planted npm script (tests/helpers/decoy-project.js). The real npm answers; the decoy never runs.
 * Those rows deliberately run the real `npm --version`: they are the unit suite's only check that
 * the command shell itself honours the variable, which no model or recording can show.
 */
const { execFileSync } = require('child_process');
const path = require('path');
const { applyExeSearchGuard, EXE_SEARCH_VAR } = require('../../src/utils/exe-search-guard');
const { plantDecoys } = require('../helpers/decoy-project');

const GUARD = path.join(__dirname, '..', '..', 'src', 'utils', 'exe-search-guard.js');
const winTest = process.platform === 'win32' ? test : test.skip;

/** A child Node process, the variable removed from its env, applies the guard and runs `npm --version` from `cwd`. */
function npmVersionFrom(cwd) {
  const script = [
    `require(${JSON.stringify(GUARD)}).applyExeSearchGuard();`,
    `const r = require('child_process').spawnSync('npm --version', { shell: true, cwd: ${JSON.stringify(cwd)}, encoding: 'utf8' });`,
    'process.stdout.write(String(r.stdout).trim());',
  ].join('\n');
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([k]) => k.toLowerCase() !== EXE_SEARCH_VAR.toLowerCase()));
  return execFileSync(process.execPath, ['-e', script], { env, encoding: 'utf8', timeout: 60000 });
}

describe('applyExeSearchGuard', () => {
  test('on win32 it sets NoDefaultCurrentDirectoryInExePath=1 and says so', () => {
    const env = {};
    expect(applyExeSearchGuard(env, 'win32')).toBe(true);
    expect(env).toEqual({ NoDefaultCurrentDirectoryInExePath: '1' });
    expect(EXE_SEARCH_VAR).toBe('NoDefaultCurrentDirectoryInExePath');
  });

  test('on win32 a value already present is replaced by 1', () => {
    const env = { NoDefaultCurrentDirectoryInExePath: '0' };
    applyExeSearchGuard(env, 'win32');
    expect(env.NoDefaultCurrentDirectoryInExePath).toBe('1');
  });

  test.each(['linux', 'darwin'])('on %s it changes nothing', (platform) => {
    const env = { PATH: '/usr/bin' };
    expect(applyExeSearchGuard(env, platform)).toBe(false);
    expect(env).toEqual({ PATH: '/usr/bin' });
  });

  winTest.each(['.bat', '.cmd'])('Windows only: with the guard applied, a planted npm%s in the working folder is not run; the installed npm answers', (ext) => {
    const d = plantDecoys([['npm', ext]]);
    try {
      expect(npmVersionFrom(d.dir)).toMatch(/^\d+\.\d+\.\d+/);
      expect(d.ran()).toEqual([]);
    } finally {
      d.cleanup();
    }
  });
});
