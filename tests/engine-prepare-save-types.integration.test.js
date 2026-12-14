'use strict';
/**
 * Engine preparation ends prepared whatever save setting the user's .npmrc holds (B-ENG-9), on npm 10.9 and 11.16.
 *
 * Before 4.22.0, src/utils/engine-prepare-folder.js :: runNpmInstall ran `npm install --save @opencode-ai/plugin@V`,
 * so an inherited save-dev=true, save-peer=true or save-optional=true put the plugin in devDependencies,
 * peerDependencies or optionalDependencies, and the engine (which reads `dependencies`) installed it again. Now
 * engine-prepare-manifest.js :: declarePlugin writes it into `dependencies` first and npm runs with no package spec.
 * Per pinned npm this runs one `npm exec` per case (npm copies the user .npmrc into the child's environment when
 * `npm exec` starts, so each case needs its own exec, as the MCP server has under `npx`), against the real registry.
 * Keyless; needs network (registry.npmjs.org), like tests/engine-prepare-npm-exec.integration.test.js, whose
 * sandbox and pinned-npm boot it copies.
 *
 * The positive control runs first, in the save-dev=true case: the OLD command shape into a scratch folder must put
 * the plugin in devDependencies, else the guard proves nothing on that npm and the test says so.
 *
 * It also guards ruling R-E6: with `--prefix .` and no package spec, npm 10.9 on Windows installed the folder into
 * itself (exit 1 "Cannot read properties of undefined (reading 'spec')" for a package.json with no name, a
 * `"<name>": "file:"` entry with one). So every case also asserts that package.json gains nothing but the plugin.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { envPathKey, setEnvPath } = require('../src/utils/program-path');
const { findNpmCli } = require('./helpers/find-npm-cli');
const { engineVersion } = require('../src/utils/engine-prepare-folder');

const NPM_10 = '10.9.11'; // newest 10.9.x (npm view npm@10.9 version, 2026-12-13): Node 22's line, CI's
const NPM_11 = '11.16.0';
const NPM_INSTALL_TIMEOUT_MS = 120000; // a pinned npm's download and install
const CASE_TIMEOUT_MS = 120000; // one harness under npm exec
const JEST_TIMEOUT_MS = 400000;
const FOLDER_MODULE = path.resolve(__dirname, '../src/utils/engine-prepare-folder.js');
const PROGRAM_PATH_MODULE = path.resolve(__dirname, '../src/utils/program-path.js');
const PLUGIN = '@opencode-ai/plugin';
const MARK = 'ENGINE_PREPARE_SAVE_TYPES_RESULT ';

/** Each case: the user .npmrc text; `control` also runs the positive control; `seedDev` starts with the plugin in devDependencies. */
const CASES = [
  { name: 'save-dev=true', npmrc: 'save-dev=true\n', control: true },
  { name: 'save-peer=true', npmrc: 'save-peer=true\n' },
  { name: 'save-optional=true', npmrc: 'save-optional=true\n' },
  { name: 'save-prod=true', npmrc: 'save-prod=true\n' },
  { name: 'save=false', npmrc: 'save=false\n' },
  { name: 'the plugin already in devDependencies', npmrc: '', seedDev: true },
];

/** The parent's environment without every inherited npm_* setting, so only the sandbox .npmrc can set one. */
function cleanEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) { if (!/^npm_/i.test(k)) { env[k] = v; } }
  return env;
}

/** The harness `npm exec` runs: the control (when asked), then runNpmInstall on the engine folder, then what ended up on disk. */
function harnessSource({ folder, scratch, version, control }) {
  const spec = `${PLUGIN}@${version}`;
  return `'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { runNpmInstall, isFolderPrepared } = require(${JSON.stringify(FOLDER_MODULE)});
const { commandFor } = require(${JSON.stringify(PROGRAM_PATH_MODULE)});

function npm(args, cwd) {
  const cmd = commandFor('npm', args);
  if (!cmd) { return { status: null, stdout: '', output: 'npm was not found on PATH' }; }
  const r = spawnSync(cmd.command, cmd.args, { cwd, shell: cmd.shell, encoding: 'utf8', env: process.env, timeout: 90000 });
  const stdout = String(r.stdout || '');
  return { status: r.status, stdout, output: (stdout + String(r.stderr || '') + (r.error ? r.error.message : '')).slice(-4000) };
}
function readPkg(dir) { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { return null; } }

const npmVersion = npm(['--version'], process.cwd()).stdout.trim();
let controlOut = null;
if (${JSON.stringify(Boolean(control))}) {
  // Today's (pre-4.22.0) shape: a package spec and --save, with the user's save type in force.
  const raw = npm(['install', '--prefix', '.', '--save', '--ignore-scripts', '--no-audit', '--no-fund', ${JSON.stringify(spec)}], ${JSON.stringify(scratch)});
  const pkg = readPkg(${JSON.stringify(scratch)});
  controlOut = { status: raw.status, output: raw.output, dependencies: (pkg && pkg.dependencies) || {}, devDependencies: (pkg && pkg.devDependencies) || {} };
}
runNpmInstall(${JSON.stringify(folder)}, { version: ${JSON.stringify(version)} }).then((result) => {
  const pkg = readPkg(${JSON.stringify(folder)}) || {};
  console.log(${JSON.stringify(MARK)} + JSON.stringify({
    npmVersion, control: controlOut, result, name: pkg.name,
    prepared: isFolderPrepared(${JSON.stringify(folder)}),
    dependencies: pkg.dependencies || {}, devDependencies: pkg.devDependencies || {},
    peerDependencies: pkg.peerDependencies || {}, optionalDependencies: pkg.optionalDependencies || {},
  }));
});
`;
}

/** Installs npm@pin into a sandbox prefix with the machine's npm (no .npmrc yet), and returns the pinned npm-cli.js. */
function installPinned(machineNpmCli, pin, pinned, work, env) {
  const boot = spawnSync(process.execPath, [machineNpmCli, 'install', '--prefix', pinned, `npm@${pin}`, '--no-audit', '--no-fund'], {
    cwd: work, encoding: 'utf8', timeout: NPM_INSTALL_TIMEOUT_MS, env,
  });
  const pinnedCli = path.join(pinned, 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (boot.status !== 0 || !fs.existsSync(pinnedCli)) {
    throw new Error(`npm@${pin} could not be installed into the sandbox (exit ${boot.status}, signal ${boot.signal}`
      + `${boot.error ? `, ${boot.error.message}` : ''}):\nstdout:\n${boot.stdout}\nstderr:\n${boot.stderr}`);
  }
  return pinnedCli;
}

/** One case under the pinned npm's `npm exec`; returns the parsed result line (throws, with the log, when there is none). */
function runCase({ pin, pinnedCli, pinned, sandbox, env, version, c, index }) {
  const home = path.join(sandbox, `home${index}`);
  const folder = path.join(sandbox, `engine-folder${index}`);
  const scratch = path.join(sandbox, `control${index}`);
  const work = path.join(sandbox, `work${index}`);
  for (const d of [home, folder, scratch, work]) { fs.mkdirSync(d, { recursive: true }); }
  const npmrc = path.join(home, '.npmrc');
  fs.writeFileSync(npmrc, c.npmrc);
  if (c.control) { fs.writeFileSync(path.join(scratch, 'package.json'), '{"name":"scratch","version":"1.0.0"}\n'); }
  if (c.seedDev) {
    fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ name: 'engine', devDependencies: { [PLUGIN]: version } }));
  }
  const harness = path.join(work, 'harness.js');
  fs.writeFileSync(harness, harnessSource({ folder, scratch, version, control: c.control }));
  const cenv = { ...env, HOME: home, USERPROFILE: home, npm_config_userconfig: npmrc };
  const pathKey = envPathKey(cenv);
  const bin = path.join(pinned, 'node_modules', '.bin');
  const childEnv = setEnvPath(cenv, [bin, pathKey && cenv[pathKey]].filter(Boolean).join(path.delimiter));
  const r = spawnSync(process.execPath, [pinnedCli, 'exec', '--yes', '-c', `node "${harness}"`], {
    cwd: work, encoding: 'utf8', timeout: CASE_TIMEOUT_MS, env: childEnv,
  });
  const log = `npm ${pin}, case "${c.name}": exit ${r.status}, signal ${r.signal}${r.error ? `, ${r.error.message}` : ''}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`;
  const line = String(r.stdout || '').split(/\r?\n/).find((l) => l.startsWith(MARK));
  if (!line) { throw new Error(`the harness printed no result under npm exec:\n${log}`); }
  return { out: JSON.parse(line.slice(MARK.length)), log };
}

describe.each([NPM_10, NPM_11])('every .npmrc save type ends prepared (npm %s)', (pin) => {
  test('the old save-dev hazard reproduces, and each case ends prepared with the plugin in dependencies', () => {
    const machineNpmCli = findNpmCli();
    const version = engineVersion();
    if (!version) { throw new Error('the engine version is unreadable (engine-prepare-manifest.js :: engineVersion)'); }
    const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-prepare-save-types-'));
    try {
      const cache = path.join(sandbox, 'npm-cache');
      const pinned = path.join(sandbox, 'npm-pinned');
      const boot = path.join(sandbox, 'boot');
      for (const d of [cache, pinned, boot]) { fs.mkdirSync(d, { recursive: true }); }
      const env = { ...cleanEnv(), npm_config_cache: cache };
      const pinnedCli = installPinned(machineNpmCli, pin, pinned, boot, env);

      CASES.forEach((c, index) => {
        const { out, log } = runCase({ pin, pinnedCli, pinned, sandbox, env, version, c, index });
        if (out.npmVersion !== pin) {
          throw new Error(`the npm runNpmInstall runs is ${out.npmVersion || 'unknown'}, not the pinned ${pin}, so this guard tests the wrong npm.\n${log}`);
        }
        if (c.control) {
          const dev = out.control && out.control.devDependencies && out.control.devDependencies[PLUGIN];
          if (!dev) {
            throw new Error(`the save-dev hazard does not reproduce on npm ${pin}; this guard proves nothing here.\ncontrol: ${JSON.stringify(out.control)}\n${log}`);
          }
        }
        if (out.result.ok !== true) { throw new Error(`runNpmInstall failed (${out.result.cause || 'no cause recorded'}):\n${log}`); }
        expect({ case: c.name, ok: out.result.ok, prepared: out.prepared, plugin: out.dependencies[PLUGIN] })
          .toEqual({ case: c.name, ok: true, prepared: true, plugin: version });
        for (const other of ['devDependencies', 'peerDependencies', 'optionalDependencies']) {
          expect({ case: c.name, other, plugin: out[other][PLUGIN] }).toEqual({ case: c.name, other, plugin: undefined });
          // R-E6: no `file:` self entry (npm 10.9 installing the folder into itself)
          expect({ case: c.name, other, self: Object.values(out[other]).filter((v) => String(v).startsWith('file:')) })
            .toEqual({ case: c.name, other, self: [] });
        }
        // nothing foreign: dependencies holds the plugin only, and a package.json without a name gains none
        expect({ case: c.name, dependencies: out.dependencies, name: out.name })
          .toEqual({ case: c.name, dependencies: { [PLUGIN]: version }, name: c.seedDev ? 'engine' : undefined });
      });
    } finally {
      fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 3 });
    }
  }, JEST_TIMEOUT_MS);
});
