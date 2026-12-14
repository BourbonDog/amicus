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
 * `"<name>": "file:"` entry with one). So every case compares the whole package.json npm leaves with the one expected.
 * The last case puts the engine folder inside a parent whose package.json lists it in `workspaces`: npm must still
 * install into the engine folder and leave the parent alone (NPM_ARGS's --no-workspaces).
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
const FOLDER_MODULE = path.resolve(__dirname, '../src/utils/engine-prepare-folder.js');
const MARKER_MODULE = path.resolve(__dirname, '../src/utils/engine-prepare-marker.js');
const PROGRAM_PATH_MODULE = path.resolve(__dirname, '../src/utils/program-path.js');
const PLUGIN = '@opencode-ai/plugin';
const MARK = 'ENGINE_PREPARE_SAVE_TYPES_RESULT ';
const ROOT_PKG = '{"name":"ws-root","private":true,"workspaces":["engine"]}\n';

const ONLY_PLUGIN = (v) => ({ dependencies: { [PLUGIN]: v } });
/**
 * Each case: the user .npmrc text, and `want(version)`, the whole package.json npm must leave. `control` also runs the
 * positive control; `seed(version)` is the folder's package.json before preparation; `wsRoot` puts the folder in a
 * workspace root's `workspaces`.
 */
const CASES = [
  { name: 'save-dev=true', npmrc: 'save-dev=true\n', control: true, want: ONLY_PLUGIN },
  { name: 'save-peer=true', npmrc: 'save-peer=true\n', want: ONLY_PLUGIN },
  { name: 'save-optional=true', npmrc: 'save-optional=true\n', want: ONLY_PLUGIN },
  { name: 'save-prod=true', npmrc: 'save-prod=true\n', want: ONLY_PLUGIN },
  { name: 'save=false', npmrc: 'save=false\n', want: ONLY_PLUGIN },
  // declarePlugin moves the plugin and keeps the (now empty) devDependencies key; npm changes nothing more (measured)
  { name: 'the plugin already in devDependencies', npmrc: '', seed: (v) => ({ name: 'engine', devDependencies: { [PLUGIN]: v } }),
    want: (v) => ({ name: 'engine', devDependencies: {}, dependencies: { [PLUGIN]: v } }) },
  { name: 'the engine folder listed in a parent workspace root', npmrc: '', wsRoot: true, want: ONLY_PLUGIN },
];

const NPM_INSTALL_TIMEOUT_MS = 120000; // a pinned npm's download and install, by the machine's npm
const VERSION_TIMEOUT_MS = 20000; // the harness's `npm --version`
const CONTROL_TIMEOUT_MS = 60000; // the harness's positive control: one plugin install
const PREPARE_TIMEOUT_MS = 60000; // runNpmInstall's own limit: a slow npm ends with its cause, not a killed harness
const EXEC_MARGIN_MS = 40000; // npm exec's own start, node's start and the harness's reads
const CASE_TIMEOUT_MS = VERSION_TIMEOUT_MS + CONTROL_TIMEOUT_MS + PREPARE_TIMEOUT_MS + EXEC_MARGIN_MS; // 180 s
// Every spawn's own limit, summed (24 min). The body is synchronous (spawnSync), so jest's timer cannot fire before it
// returns: the spawn limits are the real bounds, and this keeps the stated jest limit from being below their sum.
const JEST_TIMEOUT_MS = NPM_INSTALL_TIMEOUT_MS + CASES.length * CASE_TIMEOUT_MS + 60000;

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
const { isFolderComplete, MARKER_FILE } = require(${JSON.stringify(MARKER_MODULE)});
const { commandFor } = require(${JSON.stringify(PROGRAM_PATH_MODULE)});

function npm(args, cwd, timeout) {
  const cmd = commandFor('npm', args);
  if (!cmd) { return { status: null, stdout: '', output: 'npm was not found on PATH' }; }
  const r = spawnSync(cmd.command, cmd.args, { cwd, shell: cmd.shell, encoding: 'utf8', env: process.env, timeout });
  const stdout = String(r.stdout || '');
  return { status: r.status, stdout, output: (stdout + String(r.stderr || '') + (r.error ? r.error.message : '')).slice(-4000) };
}
function readPkg(dir) { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { return null; } }

const npmVersion = npm(['--version'], process.cwd(), ${VERSION_TIMEOUT_MS}).stdout.trim();
let controlOut = null;
if (${JSON.stringify(Boolean(control))}) {
  // Today's (pre-4.22.0) shape: a package spec and --save, with the user's save type in force.
  const raw = npm(['install', '--prefix', '.', '--save', '--ignore-scripts', '--no-audit', '--no-fund', ${JSON.stringify(spec)}], ${JSON.stringify(scratch)}, ${CONTROL_TIMEOUT_MS});
  const pkg = readPkg(${JSON.stringify(scratch)});
  controlOut = { status: raw.status, output: raw.output, dependencies: (pkg && pkg.dependencies) || {}, devDependencies: (pkg && pkg.devDependencies) || {} };
}
runNpmInstall(${JSON.stringify(folder)}, { version: ${JSON.stringify(version)}, timeoutMs: ${PREPARE_TIMEOUT_MS} }).then((result) => {
  console.log(${JSON.stringify(MARK)} + JSON.stringify({
    npmVersion, control: controlOut, result, pkg: readPkg(${JSON.stringify(folder)}),
    prepared: isFolderPrepared(${JSON.stringify(folder)}),
    complete: isFolderComplete(${JSON.stringify(folder)}),
    marker: fs.existsSync(path.join(${JSON.stringify(folder)}, MARKER_FILE)),
    pluginFiles: fs.existsSync(path.join(${JSON.stringify(folder)}, 'node_modules', ${JSON.stringify(PLUGIN)}, 'package.json')),
  }));
});
`;
}

/**
 * Installs npm@pin into a sandbox prefix with the machine's npm, its HOME, USERPROFILE and user config moved to an empty
 * sandbox home (no .npmrc there), and returns the pinned npm-cli.js.
 */
function installPinned(machineNpmCli, pin, pinned, work, env) {
  const home = path.join(work, 'home');
  fs.mkdirSync(home, { recursive: true });
  const bootEnv = { ...env, HOME: home, USERPROFILE: home, npm_config_userconfig: path.join(home, '.npmrc') };
  const boot = spawnSync(process.execPath, [machineNpmCli, 'install', '--prefix', pinned, `npm@${pin}`, '--no-audit', '--no-fund'], {
    cwd: work, encoding: 'utf8', timeout: NPM_INSTALL_TIMEOUT_MS, env: bootEnv,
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
  const root = c.wsRoot ? path.join(sandbox, `ws-root${index}`) : null;
  const folder = root ? path.join(root, 'engine') : path.join(sandbox, `engine-folder${index}`);
  const scratch = path.join(sandbox, `control${index}`);
  const work = path.join(sandbox, `work${index}`);
  for (const d of [home, folder, scratch, work]) { fs.mkdirSync(d, { recursive: true }); }
  const npmrc = path.join(home, '.npmrc');
  fs.writeFileSync(npmrc, c.npmrc);
  if (root) { fs.writeFileSync(path.join(root, 'package.json'), ROOT_PKG); }
  if (c.control) { fs.writeFileSync(path.join(scratch, 'package.json'), '{"name":"scratch","version":"1.0.0"}\n'); }
  if (c.seed) { fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify(c.seed(version))); }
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
  return { out: JSON.parse(line.slice(MARK.length)), log, root };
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
        const { out, log, root } = runCase({ pin, pinnedCli, pinned, sandbox, env, version, c, index });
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
        // The whole package.json: the plugin in dependencies and nowhere else, and nothing foreign (no name added, no
        // `file:` self entry, R-E6); the plugin's own files in the folder's node_modules. Complete by the one readiness
        // rule (engine-prepare-marker.js :: isFolderComplete), and the unfinished-preparation marker gone: this real
        // npm's verified success removed it (B-ENG-10 (a)), not merely a later package-lock.json superseding it.
        expect({ case: c.name, ok: out.result.ok, prepared: out.prepared, complete: out.complete, marker: out.marker, pluginFiles: out.pluginFiles, pkg: out.pkg })
          .toStrictEqual({ case: c.name, ok: true, prepared: true, complete: true, marker: false, pluginFiles: true, pkg: c.want(version) });
        if (root) {
          // the workspace root is left alone: its package.json byte for byte, and no node_modules or lock of npm's
          expect({
            case: c.name,
            rootPkg: fs.readFileSync(path.join(root, 'package.json'), 'utf8'),
            rootNodeModules: fs.existsSync(path.join(root, 'node_modules')),
            rootLock: fs.existsSync(path.join(root, 'package-lock.json')),
          }).toStrictEqual({ case: c.name, rootPkg: ROOT_PKG, rootNodeModules: false, rootLock: false });
        }
      });
    } finally {
      fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 3 });
    }
  }, JEST_TIMEOUT_MS);
});
