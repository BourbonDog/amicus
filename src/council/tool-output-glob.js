// src/council/tool-output-glob.js
'use strict';

/**
 * @module council/tool-output-glob
 * #307 step 3a, Task 5c (4.9.8 decision 5, owner ruling 2026-12-07): a council seat refuses the
 * engine's tool-output folder, which holds cut-off tool outputs from the user's other engine
 * sessions. Measured on opencode 1.18.15 (.superpowers/sdd/2026-12-07-307-step3/datadir/
 * findings.md): the engine appends `external_directory` allow `<data>/opencode/tool-output/*`
 * to every agent AFTER the agent's own rules, unless that agent already carries an
 * `external_directory` deny whose pattern is EXACTLY the engine's glob:
 *   if(r[n].permission.some(x=>x.permission==="external_directory"&&x.action==="deny"&&x.pattern===A.GLOB))continue;
 * The engine builds that glob as `path.join(<data>, 'opencode', 'tool-output', '*')`, with
 * `<data>` = `XDG_DATA_HOME || <homedir>/.local/share`: no realpath, no APPDATA, no platform
 * branch. So this module builds the same string, from the env the engine is spawned with.
 * That env is process.env: src/opencode-client.js :: startServer calls the SDK's
 * createOpencodeServer, which spawns the engine with `{ ...process.env, ... }`, and amicus
 * never sets XDG_DATA_HOME on that spawn (it only sets the output-token and project-config
 * flags and moves PATH, around the synchronous call).
 */

const os = require('os');
const path = require('path');

/**
 * The engine's home folder, read from `env` the way libuv's uv_os_homedir does (Node's
 * os.homedir() and, measured, the engine): USERPROFILE on Windows, HOME elsewhere, then the
 * account's profile. Measured 2026-12-07 on opencode 1.18.15 / win32 (5c fix round 1): with
 * HOME and USERPROFILE set to two different folders, the engine's tool-output rule and Node's
 * os.homedir() both used USERPROFILE. Named mutant HOMEFROMPROCESS: reading os.homedir().
 * No home known at all (os.userInfo() throws in a container with no passwd entry): '' rather than a
 * crash. The glob is then relative and can never equal the engine's own, so the engine appends its
 * tool-output allow and the launch check refuses the run with its tool-output refusal: closed, not open.
 * @param {object} env @param {string} platform @returns {string}
 */
function engineHomeDir(env, platform) {
  const named = platform === 'win32' ? env.USERPROFILE : env.HOME;
  if (named) { return named; }
  try { return os.userInfo().homedir || ''; } catch { return ''; }
}

/**
 * The engine's tool-output glob, exactly as the engine renders it (no realpath: named mutant
 * GLOBREALPATH). `||`, not `??`: an empty XDG_DATA_HOME falls back, as the engine's does.
 * A pure function of the env (and platform) it is given.
 * @param {NodeJS.ProcessEnv|object} [env] the env the engine is spawned with
 * @param {string} [platform] the platform the engine runs on
 * @returns {string}
 */
function engineToolOutputGlob(env = process.env, platform = process.platform) {
  const data = env.XDG_DATA_HOME || path.join(engineHomeDir(env, platform), '.local', 'share');
  return path.join(data, 'opencode', 'tool-output', '*');
}

/**
 * A council agent's `external_directory` permission: every outside folder denied, then the
 * engine's tool-output folder denied by name so the engine appends no allow for it. Key order
 * matters (the engine renders keys in order and the last matching rule wins): `'*'` first.
 * A fresh object per call. Named mutant TOOLOUTPUTALLOWED: dropping the second key.
 * @param {NodeJS.ProcessEnv|object} [env] @returns {Record<string, 'deny'>}
 */
function sealedExternalDirectory(env = process.env) {
  return { '*': 'deny', [engineToolOutputGlob(env)]: 'deny' };
}

module.exports = { engineToolOutputGlob, engineHomeDir, sealedExternalDirectory };
