'use strict';
/**
 * Engine preparation under `npm exec` with an allow-scripts .npmrc.
 *
 * src/utils/engine-prepare-folder.js :: runNpmInstall runs a project-scoped `npm install` into the engine's
 * config folder. When amicus itself runs under `npm exec`, `npx` or `npm run` (the MCP server runs under
 * `npx -y amicus@latest`), npm copies the user's ~/.npmrc `allow-scripts[]=...` list into the child's
 * environment as npm_config_allow_scripts, and npm 11.16 then refuses the project-scoped install
 * (EALLOWSCRIPTS). src/utils/engine-prepare-npm.js :: npmEnv drops that variable. This guards the fix end to
 * end against the real npm and the real registry: a sandbox .npmrc carries `allow-scripts[]=esbuild`, a small
 * harness runs under the real `npm exec`, calls runNpmInstall, and prints its result. Keyless; needs network
 * for npm (registry.npmjs.org), like tests/engine-prepare-canary.integration.test.js, whose timeouts it uses.
 *
 * The harness also reports whether npm_config_allow_scripts reached it: the hazard must have been present,
 * or a future npm that stops injecting it would turn this into a test of nothing.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SPAWN_TIMEOUT_MS = 120000;
const JEST_TIMEOUT_MS = 180000;
const FOLDER_MODULE = path.resolve(__dirname, '../src/utils/engine-prepare-folder.js');
const PLUGIN = '@opencode-ai/plugin';
const MARK = 'ENGINE_PREPARE_NPM_EXEC_RESULT ';

/** npm's own npm-cli.js: from npm_execpath when it names one, else the npm installed next to the node binary. */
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

test('engine preparation succeeds under npm exec with an allow-scripts .npmrc', () => {
  const npmCli = findNpmCli();
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-prepare-npm-exec-'));
  try {
    const home = path.join(sandbox, 'home');
    const work = path.join(sandbox, 'work');
    const folder = path.join(sandbox, 'engine-folder');
    const cache = path.join(sandbox, 'npm-cache');
    for (const d of [home, work, folder, cache]) { fs.mkdirSync(d, { recursive: true }); }
    const npmrc = path.join(home, '.npmrc');
    fs.writeFileSync(npmrc, 'allow-scripts[]=esbuild\n');
    const harness = path.join(work, 'harness.js');
    fs.writeFileSync(harness, [
      `const { runNpmInstall, engineVersion } = require(${JSON.stringify(FOLDER_MODULE)});`,
      'const allowScripts = process.env.npm_config_allow_scripts;',
      'const version = engineVersion();',
      `(version ? runNpmInstall(${JSON.stringify(folder)}, { version }) : Promise.resolve({ ok: false, cause: 'engine version unreadable' }))`,
      `  .then((result) => { console.log(${JSON.stringify(MARK)} + JSON.stringify({ allowScripts: allowScripts || '', version, result })); });`,
      '',
    ].join('\n'));

    const r = spawnSync(process.execPath, [npmCli, 'exec', '--yes', '-c', `node "${harness}"`], {
      cwd: work,
      encoding: 'utf8',
      timeout: SPAWN_TIMEOUT_MS,
      env: { ...cleanEnv(), HOME: home, USERPROFILE: home, npm_config_userconfig: npmrc, npm_config_cache: cache },
    });
    const log = `exit ${r.status}, signal ${r.signal}${r.error ? `, ${r.error.message}` : ''}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}`;
    const line = String(r.stdout || '').split(/\r?\n/).find((l) => l.startsWith(MARK));
    if (!line) { throw new Error(`the harness printed no result under npm exec:\n${log}`); }
    const out = JSON.parse(line.slice(MARK.length));

    if (!out.allowScripts) {
      throw new Error(`npm exec no longer injects npm_config_allow_scripts from the .npmrc, so this guard proves nothing; revisit it.\n${log}`);
    }
    if (out.result.ok !== true) {
      throw new Error(`runNpmInstall failed under npm exec (${out.result.cause || 'no cause recorded'}):\n${log}`);
    }
    expect(out.result.ok).toBe(true);
    const pkg = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
    expect(pkg.dependencies).toHaveProperty(PLUGIN);
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
}, JEST_TIMEOUT_MS);
