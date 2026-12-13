'use strict';
/**
 * Engine preparation under `npm exec` with an allow-scripts .npmrc.
 *
 * src/utils/engine-prepare-folder.js :: runNpmInstall runs a project-scoped `npm install` into the engine's
 * config folder. When amicus itself runs under `npm exec`, `npx` or `npm run` (the MCP server runs under
 * `npx -y amicus@latest`), npm copies the user's ~/.npmrc `allow-scripts[]=...` list into the child's
 * environment as npm_config_allow_scripts, and npm 11.16 then refuses the project-scoped install
 * (EALLOWSCRIPTS). src/utils/engine-prepare-npm.js :: npmEnv drops that variable. This guards the fix end to
 * end against a real npm and the real registry. Keyless; needs network for npm (registry.npmjs.org), like
 * tests/engine-prepare-canary.integration.test.js, whose budget its timeouts stay within.
 *
 * The refusal is npm 11.16 behaviour: Node 22's bundled npm (10.9, CI's) warns and installs, so on it this test
 * would pass with the fix removed. So the test brings its own npm and proves the hazard before it trusts a pass:
 * 1. The machine's npm installs npm@NPM_PIN into the sandbox. `npm exec` runs with THAT npm, and its .bin folder
 *    leads the child's PATH, so program-path.js :: commandFor('npm'), which runNpmInstall uses, finds it too.
 * 2. A sandbox .npmrc carries `allow-scripts[]=esbuild`; a small harness runs under that `npm exec` and reports:
 *    - npm_config_allow_scripts as it reached the harness (the injection: it must name esbuild);
 *    - `npm --version` of the npm commandFor finds (it must be NPM_PIN);
 *    - the positive control: one raw project-scoped install into a scratch folder WITH npm_config_allow_scripts
 *      kept. It must be refused (EALLOWSCRIPTS); an npm that accepts it makes this guard prove nothing, and the
 *      test fails saying so;
 *    - runNpmInstall's result on an empty engine folder, which must succeed.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { envPathKey, setEnvPath } = require('../src/utils/program-path');

const NPM_PIN = '11.16.0';
const NPM_INSTALL_TIMEOUT_MS = 120000; // the pinned npm's download and install
const SPAWN_TIMEOUT_MS = 120000; // the harness under npm exec: version, control and the plugin install
const JEST_TIMEOUT_MS = NPM_INSTALL_TIMEOUT_MS + SPAWN_TIMEOUT_MS + 60000; // 300 s, within the canary's 420 s
const FOLDER_MODULE = path.resolve(__dirname, '../src/utils/engine-prepare-folder.js');
const PROGRAM_PATH_MODULE = path.resolve(__dirname, '../src/utils/program-path.js');
const PLUGIN = '@opencode-ai/plugin';
const MARK = 'ENGINE_PREPARE_NPM_EXEC_RESULT ';
/** npm 11.16's refusal of a project-scoped install with allow-scripts set (not npm 10's "being ignored" warning). */
const REFUSED = /EALLOWSCRIPTS|allow-scripts is not allowed/i;

/** The machine's npm-cli.js: from npm_execpath when it names one, else the npm installed next to the node binary. */
function findNpmCli() {
  const candidates = [];
  const viaEnv = process.env.npm_execpath;
  if (viaEnv && /npm-cli\.js$/i.test(viaEnv)) { candidates.push(viaEnv); }
  const nodeDir = path.dirname(process.execPath);
  candidates.push(process.platform === 'win32'
    ? path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js')
    : path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error(`npm-cli.js not found (looked in: ${candidates.join(', ')}); this guard cannot run without the real npm, and is never skipped`);
  }
  return found;
}

/** The parent's environment without every inherited npm_* setting, so the injection can only come from the sandbox .npmrc. */
function cleanEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) { if (!/^npm_/i.test(k)) { env[k] = v; } }
  return env;
}

/** The harness `npm exec` runs. It finds npm the way runNpmInstall does (program-path.js :: commandFor, on PATH). */
function harnessSource({ folder, scratch }) {
  return `'use strict';
const { spawnSync } = require('child_process');
const { runNpmInstall, engineVersion } = require(${JSON.stringify(FOLDER_MODULE)});
const { commandFor } = require(${JSON.stringify(PROGRAM_PATH_MODULE)});

function npm(args, cwd) {
  const cmd = commandFor('npm', args);
  if (!cmd) { return { status: null, stdout: '', output: 'npm was not found on PATH' }; }
  const r = spawnSync(cmd.command, cmd.args, { cwd, shell: cmd.shell, encoding: 'utf8', env: process.env, timeout: 60000 });
  const stdout = String(r.stdout || '');
  return { status: r.status, stdout, output: (stdout + String(r.stderr || '') + (r.error ? r.error.message : '')).slice(-4000) };
}

const allowScripts = process.env.npm_config_allow_scripts || '';
const npmVersion = npm(['--version'], process.cwd()).stdout.trim();
// The positive control: a raw project-scoped install, npm_config_allow_scripts kept (process.env as npm exec made it).
const raw = npm(['install', '--prefix', '.', '--no-audit', '--no-fund', 'is-number@7.0.0'], ${JSON.stringify(scratch)});
const control = { status: raw.status, output: raw.output };
const version = engineVersion();
(version ? runNpmInstall(${JSON.stringify(folder)}, { version }) : Promise.resolve({ ok: false, cause: 'engine version unreadable' }))
  .then((result) => { console.log(${JSON.stringify(MARK)} + JSON.stringify({ allowScripts, npmVersion, control, version, result })); });
`;
}

test('engine preparation succeeds under npm exec with an allow-scripts .npmrc, on a pinned npm that refuses the raw install', () => {
  const machineNpmCli = findNpmCli();
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-prepare-npm-exec-'));
  try {
    const home = path.join(sandbox, 'home');
    const work = path.join(sandbox, 'work');
    const folder = path.join(sandbox, 'engine-folder');
    const scratch = path.join(sandbox, 'control');
    const cache = path.join(sandbox, 'npm-cache');
    const pinned = path.join(sandbox, 'npm11');
    for (const d of [home, work, folder, scratch, cache, pinned]) { fs.mkdirSync(d, { recursive: true }); }
    const npmrc = path.join(home, '.npmrc');
    const env = { ...cleanEnv(), HOME: home, USERPROFILE: home, npm_config_userconfig: npmrc, npm_config_cache: cache };

    // 1. The pinned npm, installed by the machine's npm (before the .npmrc exists, so the hazard cannot touch it).
    const boot = spawnSync(process.execPath, [machineNpmCli, 'install', '--prefix', pinned, `npm@${NPM_PIN}`, '--no-audit', '--no-fund'], {
      cwd: work,
      encoding: 'utf8',
      timeout: NPM_INSTALL_TIMEOUT_MS,
      env,
    });
    const pinnedCli = path.join(pinned, 'node_modules', 'npm', 'bin', 'npm-cli.js');
    if (boot.status !== 0 || !fs.existsSync(pinnedCli)) {
      throw new Error(`npm@${NPM_PIN} could not be installed into the sandbox (exit ${boot.status}, signal ${boot.signal}`
        + `${boot.error ? `, ${boot.error.message}` : ''}):\nstdout:\n${boot.stdout}\nstderr:\n${boot.stderr}`);
    }

    // 2. The hazard, and the harness under the pinned npm's `npm exec`, its .bin first on PATH.
    fs.writeFileSync(npmrc, 'allow-scripts[]=esbuild\n');
    const harness = path.join(work, 'harness.js');
    fs.writeFileSync(harness, harnessSource({ folder, scratch }));
    const pathKey = envPathKey(env);
    const bin = path.join(pinned, 'node_modules', '.bin');
    const childEnv = setEnvPath(env, [bin, pathKey && env[pathKey]].filter(Boolean).join(path.delimiter));
    const r = spawnSync(process.execPath, [pinnedCli, 'exec', '--yes', '-c', `node "${harness}"`], {
      cwd: work,
      encoding: 'utf8',
      timeout: SPAWN_TIMEOUT_MS,
      env: childEnv,
    });
    const log = `exit ${r.status}, signal ${r.signal}${r.error ? `, ${r.error.message}` : ''}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`;
    const line = String(r.stdout || '').split(/\r?\n/).find((l) => l.startsWith(MARK));
    if (!line) { throw new Error(`the harness printed no result under npm exec:\n${log}`); }
    const out = JSON.parse(line.slice(MARK.length));

    if (out.npmVersion !== NPM_PIN) {
      throw new Error(`the npm runNpmInstall runs is ${out.npmVersion || 'unknown'}, not the pinned ${NPM_PIN}, so this guard tests the wrong npm.\n${log}`);
    }
    if (!out.allowScripts.includes('esbuild')) {
      throw new Error(`npm exec no longer injects npm_config_allow_scripts (esbuild) from the .npmrc (got "${out.allowScripts}"), so this guard proves nothing; revisit it.\n${log}`);
    }
    if (out.control.status === 0 || !REFUSED.test(out.control.output)) {
      throw new Error(`npm ${out.npmVersion} did not refuse the raw project-scoped install with allow-scripts set (exit ${out.control.status}): `
        + `this npm accepts allow-scripts in a project-scoped install, so the guard proves nothing here.\ncontrol output:\n${out.control.output}\n${log}`);
    }
    if (out.result.ok !== true) {
      throw new Error(`runNpmInstall failed under npm exec (${out.result.cause || 'no cause recorded'}):\n${log}`);
    }
    expect(out.npmVersion).toBe(NPM_PIN);
    expect(out.allowScripts).toContain('esbuild');
    expect(out.control.status).not.toBe(0);
    expect(out.control.output).toMatch(REFUSED);
    expect(out.result.ok).toBe(true);
    const pkg = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
    expect(pkg.dependencies).toHaveProperty(PLUGIN);
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 3 });
  }
}, JEST_TIMEOUT_MS);
