// tests/helpers/find-npm-cli.test.js
'use strict';

/**
 * tests/helpers/find-npm-cli.js :: findNpmCli (ruling R14, council finding C3 on PR 355): where the npm-exec guard
 * (tests/engine-prepare-npm-exec.integration.test.js) finds the machine's npm-cli.js. The file system is a model (a set
 * of paths that exist and the links among them), so no real npm is looked for or run.
 */
const { findNpmCli } = require('./find-npm-cli');

/** A model fs: `files` exist; `links` maps a path to what realpathSync resolves it to. */
function modelFs(files, links = {}) {
  const exists = new Set(files);
  return {
    existsSync: jest.fn((p) => exists.has(p)),
    realpathSync: jest.fn((p) => {
      if (links[p]) { return links[p]; }
      if (exists.has(p)) { return p; }
      throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
    }),
  };
}

const WIN_NODE = 'C:\\Program Files\\nodejs\\node.exe';
const WIN_CLI = 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js';
const POSIX_CLI = '/usr/local/lib/node_modules/npm/bin/npm-cli.js';

describe('findNpmCli (R14)', () => {
  test('npm_execpath first, when it names an npm-cli.js that exists', () => {
    const viaEnv = '/home/u/.nvm/versions/node/v22/lib/node_modules/npm/bin/npm-cli.js';
    const fs = modelFs([viaEnv, POSIX_CLI]);
    const env = { npm_execpath: viaEnv, PATH: '/usr/bin' };
    expect(findNpmCli({ env, platform: 'linux', execPath: '/usr/local/bin/node', fs })).toBe(viaEnv);
  });

  test('an npm_execpath that is not npm\'s own (yarn, pnpm) is passed over', () => {
    const fs = modelFs(['/opt/yarn/bin/yarn.js', POSIX_CLI]);
    const env = { npm_execpath: '/opt/yarn/bin/yarn.js' };
    expect(findNpmCli({ env, platform: 'linux', execPath: '/usr/local/bin/node', fs })).toBe(POSIX_CLI);
  });

  test('next to node, on win32: node_modules\\npm\\bin\\npm-cli.js beside node.exe', () => {
    const fs = modelFs([WIN_CLI]);
    expect(findNpmCli({ env: {}, platform: 'win32', execPath: WIN_NODE, fs })).toBe(WIN_CLI);
  });

  test('next to node, on POSIX: ../lib/node_modules/npm/bin/npm-cli.js from node\'s bin folder', () => {
    const fs = modelFs([POSIX_CLI]);
    expect(findNpmCli({ env: {}, platform: 'linux', execPath: '/usr/local/bin/node', fs })).toBe(POSIX_CLI);
  });

  test('PATH only, a distribution layout: /usr/bin/npm is a link that resolves to /usr/share/nodejs/npm/bin/npm-cli.js', () => {
    const real = '/usr/share/nodejs/npm/bin/npm-cli.js';
    const fs = modelFs(['/usr/bin/npm', real], { '/usr/bin/npm': real });
    const env = { PATH: '/usr/local/sbin:/usr/local/bin:/usr/bin' };
    expect(findNpmCli({ env, platform: 'linux', execPath: '/usr/bin/node', fs })).toBe(real);
    expect(fs.realpathSync).toHaveBeenCalledWith('/usr/bin/npm');
  });

  test('PATH only, POSIX: an npm program that is no link finds npm-cli.js at ../lib/node_modules beside it', () => {
    const cli = '/opt/node/lib/node_modules/npm/bin/npm-cli.js';
    const fs = modelFs(['/opt/node/bin/npm', cli]);
    expect(findNpmCli({ env: { PATH: '/opt/node/bin' }, platform: 'linux', execPath: '/usr/bin/node', fs })).toBe(cli);
  });

  test('PATH only, win32: npm.cmd on Path (any letter case, quoted entries too) finds node_modules\\npm\\bin\\npm-cli.js beside it', () => {
    const cli = 'D:\\tools\\node\\node_modules\\npm\\bin\\npm-cli.js';
    const fs = modelFs(['D:\\tools\\node\\npm.cmd', cli]);
    const env = { Path: 'C:\\Windows\\System32;"D:\\tools\\node"' };
    expect(findNpmCli({ env, platform: 'win32', execPath: 'C:\\elsewhere\\node.exe', fs })).toBe(cli);
  });

  test('nothing found: the error says the guard is never skipped and lists every place it looked', () => {
    const fs = modelFs(['/usr/bin/npm'], { '/usr/bin/npm': '/usr/share/npm/bin/npm' });
    const env = { npm_execpath: '/gone/npm/bin/npm-cli.js', PATH: '/usr/bin:/bin' };
    let thrown;
    try { findNpmCli({ env, platform: 'linux', execPath: '/usr/local/bin/node', fs }); } catch (err) { thrown = err; }
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown.message).toMatch(/^npm-cli\.js not found \(looked in: /);
    expect(thrown.message).toMatch(/this guard cannot run without the real npm, and is never skipped$/);
    for (const looked of ['/gone/npm/bin/npm-cli.js', POSIX_CLI, '/usr/bin/npm', '/usr/share/npm/lib/node_modules/npm/bin/npm-cli.js', '/bin/npm']) {
      expect(thrown.message).toContain(looked);
    }
  });
});
