'use strict';

/**
 * The machine's npm-cli.js, for tests/engine-prepare-npm-exec.integration.test.js (ruling R14). Every input is
 * injectable, so tests/helpers/find-npm-cli.test.js needs no real npm. Looked for, in this order:
 * 1. npm_execpath, when it names an npm-cli.js (set under `npm run`, as `npm run test:integration` sets it);
 * 2. the npm installed next to the node binary: node_modules/npm/bin/npm-cli.js beside node.exe on win32,
 *    ../lib/node_modules/npm/bin/npm-cli.js from node's folder elsewhere;
 * 3. each PATH entry's npm program (npm.cmd on win32, npm elsewhere), followed through links (fs.realpathSync): the
 *    program itself when it resolves to an npm-cli.js (a distribution's /usr/bin/npm -> /usr/share/nodejs/npm/bin/
 *    npm-cli.js), else npm-cli.js at the layout next to it (as in 2, from the program's folder).
 * Nothing found throws, listing every path it looked at: the guard needs the real npm and is never skipped.
 * @param {{env?: object, platform?: string, execPath?: string,
 *   fs?: {existsSync: (p: string) => boolean, realpathSync: (p: string) => string}}} [opts]
 * @returns {string}
 */
function findNpmCli({ env = process.env, platform = process.platform, execPath = process.execPath, fs = require('fs') } = {}) {
  const win = platform === 'win32';
  const p = win ? require('path').win32 : require('path').posix;
  const besideNode = (dir) => (win
    ? p.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js')
    : p.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  const looked = [];
  const hit = (file) => { looked.push(file); return fs.existsSync(file); };

  const viaEnv = env.npm_execpath;
  if (viaEnv && /npm-cli\.js$/i.test(viaEnv) && hit(viaEnv)) { return viaEnv; }
  const nextToNode = besideNode(p.dirname(execPath));
  if (hit(nextToNode)) { return nextToNode; }
  const pathKey = require('../../src/utils/program-path').envPathKey(env, platform);
  const entries = String((pathKey && env[pathKey]) || '').split(p.delimiter).map((e) => e.trim().replace(/^"(.*)"$/, '$1'));
  for (const entry of entries.filter(Boolean)) {
    const program = p.join(entry, win ? 'npm.cmd' : 'npm');
    if (!hit(program)) { continue; }
    let real = program;
    try { real = fs.realpathSync(program); } catch { /* unresolvable: look beside the program itself */ }
    if (/npm-cli\.js$/i.test(real)) {
      if (hit(real)) { return real; }
      continue;
    }
    const layout = besideNode(p.dirname(real));
    if (hit(layout)) { return layout; }
  }
  throw new Error(`npm-cli.js not found (looked in: ${[...new Set(looked)].join(', ')}); this guard cannot run without the real npm, and is never skipped`);
}

module.exports = { findNpmCli };
