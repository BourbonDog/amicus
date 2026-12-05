// tests/utils/path-hygiene.test.js
'use strict';

/**
 * PATH hygiene (src/utils/path-setup.js, src/sidecar/interactive-process.js), on models of package
 * folders and PATH strings (any platform): only a parent folder named node_modules is a hoisted
 * root, and no PATH amicus builds has an empty element (on POSIX an empty entry means the current
 * folder).
 */
const path = require('path');
const { opencodeRoots, ensureNodeModulesBinInPath } = require('../../src/utils/path-setup');
const { buildElectronEnv } = require('../../src/sidecar/interactive-process');

describe('opencodeRoots: only a parent folder named node_modules is a hoisted root', () => {
  test('a source checkout (its parent is an ordinary folder): the nested root only', () => {
    const pkgDir = path.join(path.sep, 'code', 'amicus');
    expect(opencodeRoots({ pkgDir })).toEqual([path.join(pkgDir, 'node_modules')]);
  });

  test.each([
    ['npx', ['npx', 'cache', 'node_modules', 'amicus']],
    ['pnpm', ['x', '.pnpm', 'amicus@4', 'node_modules', 'amicus']],
    ['another letter case', ['g', 'Node_Modules', 'amicus']],
  ])('%s: nested, then the node_modules holding amicus', (_label, parts) => {
    const pkgDir = path.join(path.sep, ...parts);
    expect(opencodeRoots({ pkgDir })).toEqual([path.join(pkgDir, 'node_modules'), path.dirname(pkgDir)]);
  });
});

describe('PATH strings never gain an empty element', () => {
  let saved;
  beforeAll(() => { saved = process.env.PATH; });
  afterAll(() => { process.env.PATH = saved; });

  test.each([['empty', ''], ['absent', undefined]])('ensureNodeModulesBinInPath on an %s PATH', (_label, value) => {
    if (value === undefined) { delete process.env.PATH; } else { process.env.PATH = value; }
    ensureNodeModulesBinInPath({ nodeModulesRoot: path.join(path.sep, 'nm') });
    const parts = process.env.PATH.split(path.delimiter);
    expect(parts).not.toContain('');
    expect(parts).toContain(path.join(path.sep, 'nm', '.bin'));
  });

  test('buildElectronEnv with an empty existing PATH: just the bin folder', () => {
    const bin = path.join(path.sep, 'nm', '.bin');
    expect(buildElectronEnv('t1', 'm', path.sep, bin, '', {}).PATH).toBe(bin);
  });

  test('buildElectronEnv with an existing PATH: the bin folder, then that PATH', () => {
    const bin = path.join(path.sep, 'nm', '.bin');
    expect(buildElectronEnv('t1', 'm', path.sep, bin, `A${path.delimiter}B`, {}).PATH).toBe(`${bin}${path.delimiter}A${path.delimiter}B`);
  });
});
