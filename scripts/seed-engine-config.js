#!/usr/bin/env node
/**
 * Test and CI tooling (not shipped): mark an EMPTY engine config folder as already
 * holding the engine's plugin package, so the engine does not install it on start.
 *
 * Why (BACKLOG B-CL-32, measured 2026-12-07 on opencode-ai 1.18.15): at config load
 * the engine installs `@opencode-ai/plugin` into every config folder it can write to,
 * by running npm's installer inside its own process. With an empty folder that took
 * about 100 s on a GitHub runner and a session could wait for all of it (9 of 9 probe
 * runs took 121-139 s; 3 of 3 runs with this marker took 36 s); once the engine grew
 * to 14 GB and the runner died. The engine skips the install when the folder has a
 * `node_modules` folder and a `package-lock.json` whose root entry lists every
 * dependency `package.json` names. This writes exactly that and nothing else.
 *
 * The marker installs nothing: a sandbox seeded this way has no plugin package, which
 * only matters to a config folder that holds custom tools or plugins. So a folder that
 * already has a `package.json`, a lock file or a `node_modules` is left untouched.
 *
 * CLI: node scripts/seed-engine-config.js [<config home>]   (default: $XDG_CONFIG_HOME, else ~/.config)
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const PLUGIN = '@opencode-ai/plugin';

/**
 * @param {string} configHome the folder that holds `opencode/` (an XDG config home)
 * @returns {{dir: string, seeded: boolean, why?: string}} what was done
 */
function seedEngineConfigDir(configHome) {
  return seedEngineFolder(path.join(configHome, 'opencode'));
}

/**
 * The same mark on any engine config folder (~/.opencode, OPENCODE_CONFIG_DIR, a project's .opencode).
 * @param {string} dir
 * @returns {{dir: string, seeded: boolean, why?: string}} what was done
 */
function seedEngineFolder(dir) {
  try {
    const present = ['package.json', 'package-lock.json', 'node_modules'].find((n) => fs.existsSync(path.join(dir, n)));
    if (present) { return { dir, seeded: false, why: `${present} already exists` }; }
    const version = require('../package.json').dependencies['opencode-ai'];
    const dependencies = { [PLUGIN]: version };
    fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify({ dependencies }, null, 2)}\n`);
    fs.writeFileSync(path.join(dir, 'package-lock.json'),
      `${JSON.stringify({ lockfileVersion: 3, packages: { '': { dependencies } } }, null, 2)}\n`);
    return { dir, seeded: true };
  } catch (err) {
    // best effort: an unseeded folder is the slow path, never a wrong result
    return { dir, seeded: false, why: err.message };
  }
}

if (require.main === module) {
  const home = process.argv[2] || process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  const r = seedEngineConfigDir(path.resolve(home));
  process.stdout.write(`seed-engine-config: ${r.dir} ${r.seeded ? 'seeded' : `left as it is (${r.why})`}\n`);
}

module.exports = { seedEngineConfigDir, seedEngineFolder, PLUGIN };
