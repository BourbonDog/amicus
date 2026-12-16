// tests/scripts/run-integration-keyless.test.js
'use strict';
/**
 * Tests for scripts/run-integration-keyless.js's anti-spend sandbox (I-1,
 * whole-branch review of the v4.1.1 patch release).
 *
 * buildKeylessEnv() sandboxed only HOME/USERPROFILE. But
 * src/utils/auth-json.js's resolveAuthJsonPath() resolves the credentials
 * path from env.XDG_DATA_HOME FIRST, and falls back to env.APPDATA on win32
 * -- neither is rooted at the home directory, so os.homedir() sandboxing
 * does not contain them. A developer with either var set in their real
 * environment (XDG_DATA_HOME is common on Nix/home-manager and several Linux
 * distros; APPDATA is always set on Windows) escapes the sandbox entirely:
 * `tests/fanout-e2e.integration.test.js` calls loadCredentials() at module
 * scope and can pick up a REAL key there, billing a live wave. This was
 * reproduced for real during this release -- an early keyless-test attempt
 * leaked a live key and billed a real 2-model wave.
 *
 * Each test below plants a fake credential at the UNSANDBOXED location a
 * given root would resolve to, builds the keyless env from a source env that
 * has that root set (simulating a developer's real environment), and proves
 * -- via a spawned child process, mirroring exactly how the wrapper itself
 * launches jest as a child that only inherits `env` -- that neither
 * resolveAuthJsonPath() nor loadCredentials() can see outside the sandbox.
 *
 * The HOME/USERPROFILE case is included as a control: it was never broken
 * (buildKeylessEnv already repointed it), so it must pass before and after
 * this fix. XDG_DATA_HOME and APPDATA are the doors this pins shut.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { buildKeylessEnv, ENGINE_CREDENTIAL_ENV, isCredentialName, credentialNamesPresent, sandboxSubdirs } = require('../../scripts/run-integration-keyless');

const AUTH_JSON_MODULE = require.resolve('../../src/utils/auth-json');
const ENV_LOADER_MODULE = require.resolve('../../src/utils/env-loader');

/**
 * Spawn a fresh child node process under `env` (no inheritance from this
 * test's own process.env) that resolves the auth.json path and loads
 * credentials, exactly as a jest worker spawned by the real wrapper would.
 * @param {NodeJS.ProcessEnv} env
 * @param {{forceWin32?: boolean}} [opts]
 * @returns {{resolvedAuthPath: string, openrouterKey: string|null}}
 */
function probeInChild(env, { forceWin32 = false } = {}) {
  const script = `
    ${forceWin32 ? "Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });" : ''}
    const { resolveAuthJsonPath } = require(${JSON.stringify(AUTH_JSON_MODULE)});
    const { loadCredentials } = require(${JSON.stringify(ENV_LOADER_MODULE)});
    const resolvedAuthPath = resolveAuthJsonPath();
    loadCredentials();
    process.stdout.write(JSON.stringify({
      resolvedAuthPath,
      openrouterKey: process.env.OPENROUTER_API_KEY || null,
    }));
  `;
  const result = spawnSync(process.execPath, ['-e', script], { env, encoding: 'utf-8' });
  if (result.status !== 0) {
    throw new Error(`probe child exited ${result.status}: ${result.stderr}`);
  }
  return JSON.parse(result.stdout);
}

/** Plant a fake OpenCode auth.json (with a fake OpenRouter key) under `dir`/opencode/. */
function plantFakeAuthJson(dir, fakeKey) {
  const authDir = path.join(dir, 'opencode');
  fs.mkdirSync(authDir, { recursive: true });
  const authPath = path.join(authDir, 'auth.json');
  fs.writeFileSync(authPath, JSON.stringify({ openrouter: { key: fakeKey } }), 'utf-8');
  return authPath;
}

describe('buildKeylessEnv sandboxes every credential-path root (I-1)', () => {
  let workDir;
  let sandboxHome;

  beforeEach(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amicus-keyless-test-'));
    sandboxHome = path.join(workDir, 'sandbox-home');
    fs.mkdirSync(sandboxHome, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  test('XDG_DATA_HOME is rewritten to a sandbox-rooted path, not left at its real value', () => {
    const built = buildKeylessEnv({ XDG_DATA_HOME: path.join(workDir, 'real-xdg-data-home') }, sandboxHome);
    expect(built.XDG_DATA_HOME).toBe(path.join(sandboxHome, '.local', 'share'));
  });

  test('XDG_CONFIG_HOME is rewritten to a sandbox-rooted path', () => {
    const built = buildKeylessEnv({ XDG_CONFIG_HOME: path.join(workDir, 'real-xdg-config-home') }, sandboxHome);
    expect(built.XDG_CONFIG_HOME).toBe(path.join(sandboxHome, '.config'));
  });

  test('APPDATA is rewritten to a sandbox-rooted path, not left at its real value', () => {
    const built = buildKeylessEnv({ APPDATA: path.join(workDir, 'real-appdata') }, sandboxHome);
    expect(built.APPDATA).toBe(path.join(sandboxHome, 'AppData', 'Roaming'));
  });

  // Council release round 4.23.0, A3: the engine reads and refreshes its model list under XDG_CACHE_HOME, so an
  // exported one would let a probe's engine read or rewrite the developer's real cache. Named mutant "CACHENOTSANDBOXED":
  // drop the env.XDG_CACHE_HOME line from buildKeylessEnv.
  test('XDG_CACHE_HOME is rewritten to a sandbox-rooted path, the same place its home fallback names', () => {
    const exported = buildKeylessEnv({ XDG_CACHE_HOME: path.join(workDir, 'real-xdg-cache-home') }, sandboxHome);
    expect(exported.XDG_CACHE_HOME).toBe(path.join(sandboxHome, '.cache'));
    const unset = buildKeylessEnv({}, sandboxHome);
    expect(unset.XDG_CACHE_HOME).toBe(path.join(sandboxHome, '.cache'));
  });

  test('a fake key planted under a real XDG_DATA_HOME is unreachable through the sandboxed env', () => {
    const realXdgDataHome = path.join(workDir, 'real-xdg-data-home');
    fs.mkdirSync(realXdgDataHome, { recursive: true });
    const plantedPath = plantFakeAuthJson(realXdgDataHome, 'sk-or-v1-FAKEKEY-xdg');

    const sourceEnv = { XDG_DATA_HOME: realXdgDataHome, HOME: workDir, USERPROFILE: workDir };
    const built = buildKeylessEnv(sourceEnv, sandboxHome);
    const probe = probeInChild(built);

    expect(probe.resolvedAuthPath).not.toBe(plantedPath);
    expect(probe.resolvedAuthPath.startsWith(sandboxHome)).toBe(true);
    expect(probe.openrouterKey).toBeNull();
  });

  test('a fake key planted under a real %APPDATA% is unreachable through the sandboxed env (win32)', () => {
    const realAppData = path.join(workDir, 'real-appdata');
    fs.mkdirSync(realAppData, { recursive: true });
    const plantedPath = plantFakeAuthJson(realAppData, 'sk-or-v1-FAKEKEY-appdata');

    const sourceEnv = { APPDATA: realAppData, HOME: workDir, USERPROFILE: workDir };
    const built = buildKeylessEnv(sourceEnv, sandboxHome);
    const probe = probeInChild(built, { forceWin32: true });

    expect(probe.resolvedAuthPath).not.toBe(plantedPath);
    expect(probe.resolvedAuthPath.startsWith(sandboxHome)).toBe(true);
    expect(probe.openrouterKey).toBeNull();
  });

  // The engine's own credential/config channels — all five named by the
  // whole-branch final review of #218 PR 1.
  // Directory sandboxing cannot contain these: OPENCODE_AUTH_CONTENT and
  // OPENCODE_CONFIG_CONTENT carry their document in the variable itself, and
  // OPENCODE_CONFIG/_DIR can name a provider block (with its key) from anywhere
  // on disk.
  test.each(ENGINE_CREDENTIAL_ENV)('%s is deleted, not carried through', (name) => {
    const built = buildKeylessEnv({ [name]: 'PLANTED-engine-credential' }, sandboxHome);
    expect(built[name]).toBeUndefined();
    expect(Object.keys(built)).not.toContain(name);
  });

  test('ENGINE_CREDENTIAL_ENV names exactly the five engine channels plus the database location and the two model-list overrides the probe gate asserts', () => {
    expect(ENGINE_CREDENTIAL_ENV).toEqual([
      'OPENCODE_AUTH_CONTENT',
      'OPENCODE_API_KEY',
      'OPENCODE_CONFIG',
      'OPENCODE_CONFIG_DIR',
      'OPENCODE_CONFIG_CONTENT',
      'OPENCODE_DB',
      'OPENCODE_MODELS_PATH',
      'OPENCODE_MODELS_URL',
    ]);
  });

  // Council release round 4.23.0, A2: an alternate model list would decide the prices and output ceilings a probe
  // reads (probe-price-list.js's control and both priced cases), while the workflow step it measures writes nothing
  // when either is set. Named mutant "MODELLISTNOTSCRUBBED": drop both names from ENGINE_CREDENTIAL_ENV.
  test('an exported OPENCODE_MODELS_PATH or OPENCODE_MODELS_URL never reaches the sandbox', () => {
    const built = buildKeylessEnv({ OPENCODE_MODELS_PATH: path.join(workDir, 'models.json'),
      OPENCODE_MODELS_URL: 'https://example.invalid/api.json' }, sandboxHome);
    expect(Object.prototype.hasOwnProperty.call(built, 'OPENCODE_MODELS_PATH')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(built, 'OPENCODE_MODELS_URL')).toBe(false);
  });

  // Council PR 365 round 2, C1: an exported ABSOLUTE OPENCODE_DB is used as given by the engine, so a probe that
  // starts its engine through the SDK directly would otherwise open the developer's real database. Named mutant
  // "DBNOTSCRUBBED": drop 'OPENCODE_DB' from ENGINE_CREDENTIAL_ENV.
  test('an exported OPENCODE_DB never reaches the sandbox', () => {
    const built = buildKeylessEnv({ OPENCODE_DB: path.join(workDir, 'real-user.db') }, sandboxHome);
    expect(Object.prototype.hasOwnProperty.call(built, 'OPENCODE_DB')).toBe(false);
  });

  // Council release round 4.23.0, round 2, C3: opencode 1.19.6 reads 138 more provider key names than 1.18.15, and the
  // engine's provider catalogue declares 324 credential and setting names. Named mutant "NOSUFFIXSCRUB": delete the
  // 2c loop in buildKeylessEnv → the secret cases below go red. The fixture is every secret the catalogue declared on
  // 2026-12-15 outside `*_API_KEY`, one sample of that suffix, the binary's own extras, and a lower-case spelling.
  const CATALOGUE_SECRETS = ['GROQ_API_KEY', 'ABLIT_KEY', 'AICORE_SERVICE_KEY', 'AWS_ACCESS_KEY_ID', 'AWS_BEARER_TOKEN_BEDROCK',
    'AWS_SECRET_ACCESS_KEY', 'BAILING_API_TOKEN', 'CLOUDFLARE_API_TOKEN', 'COPILOT_GITHUB_TOKEN', 'DATABRICKS_TOKEN',
    'DIGITALOCEAN_ACCESS_TOKEN', 'FRIENDLI_TOKEN', 'GITLAB_TOKEN', 'GOOGLE_APPLICATION_CREDENTIALS', 'HF_TOKEN',
    'MODAL_PROXY_TOKEN', 'NEON_AI_GATEWAY_TOKEN', 'RUNINFRA_GATEWAY_KEY', 'SNOWFLAKE_CORTEX_PAT', 'SUBMODEL_INSTAGEN_ACCESS_KEY',
    'WATSONX_AI_APIKEY', 'ZENIFRA_AI_KEY', 'AWS_SESSION_TOKEN', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_ADMIN_KEY',
    'OPENCODE_SERVER_PASSWORD', 'groq_api_key'];
  const CATALOGUE_SETTINGS = ['AWS_REGION', 'AZURE_RESOURCE_NAME', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_GATEWAY_ID',
    'DATABRICKS_HOST', 'GOOGLE_VERTEX_LOCATION', 'GOOGLE_VERTEX_PROJECT', 'NEON_AI_GATEWAY_BASE_URL', 'SNOWFLAKE_ACCOUNT',
    'WATSONX_AI_PROJECT_ID', 'PATH', 'Path', 'NODE_OPTIONS'];

  test.each(CATALOGUE_SECRETS)('a provider credential the engine can read, %s, never reaches the sandbox', (name) => {
    const built = buildKeylessEnv({ [name]: 'PLANTED-provider-secret' }, sandboxHome);
    expect(Object.prototype.hasOwnProperty.call(built, name)).toBe(false);
    expect(isCredentialName(name)).toBe(true);
  });

  test.each(CATALOGUE_SETTINGS)('a setting that is not a secret, %s, is carried through', (name) => {
    const built = buildKeylessEnv({ [name]: 'kept-value' }, sandboxHome);
    expect(built[name]).toBe('kept-value');
    expect(isCredentialName(name)).toBe(false);
  });

  test("the probes' gates read the same rule the scrub applies (credentialNamesPresent)", () => {
    expect(credentialNamesPresent({ GROQ_API_KEY: 'x', AWS_REGION: 'us-east-1', HF_TOKEN: 'y', UNSET_TOKEN: undefined }).sort())
      .toEqual(['GROQ_API_KEY', 'HF_TOKEN']);
    const built = buildKeylessEnv({ GROQ_API_KEY: 'x', HF_TOKEN: 'y', AWS_REGION: 'us-east-1' }, sandboxHome);
    expect(credentialNamesPresent(built)).toEqual([]);
  });

  // Round 2, D3: run() creates every folder sandboxSubdirs() names, and buildKeylessEnv() points the env at the same ones.
  test('every sandbox folder the env names is one sandboxSubdirs() lists, the cache folder included', () => {
    const dirs = sandboxSubdirs(sandboxHome);
    const built = buildKeylessEnv({}, sandboxHome);
    expect(Object.values(dirs).sort()).toEqual([built.XDG_DATA_HOME, built.XDG_CONFIG_HOME, built.APPDATA, built.XDG_CACHE_HOME].sort());
  });

  test('control: a fake key planted under the real HOME was already unreachable (HOME/USERPROFILE sandboxing predates this fix)', () => {
    const realHome = path.join(workDir, 'real-home');
    const plantedPath = plantFakeAuthJson(path.join(realHome, '.local', 'share'), 'sk-or-v1-FAKEKEY-home');

    const sourceEnv = { HOME: realHome, USERPROFILE: realHome };
    const built = buildKeylessEnv(sourceEnv, sandboxHome);
    const probe = probeInChild(built);

    expect(probe.resolvedAuthPath).not.toBe(plantedPath);
    expect(probe.resolvedAuthPath.startsWith(sandboxHome)).toBe(true);
    expect(probe.openrouterKey).toBeNull();
  });
});

describe('run() orders jest args caller-first (#218 PR 2 pre-push)', () => {
  /**
   * run() spawns jest via spawnSync and inherits process.argv, so it cannot be
   * driven directly in a unit test -- this is a textual pin on the source
   * instead of a behavioural one. jest's --testMatch is an array option: a
   * positional file argument (e.g. `npm run test:integration -- tests/foo.js`)
   * passed AFTER --testMatch would be swallowed as a second glob rather than
   * selecting one file, silently running the whole rail. Pinning the caller
   * args ahead of --testMatch keeps a single-file selection working.
   *
   * Mutant this catches: ARGVLAST -- move the `...process.argv.slice(2)`
   * spread after the `--testMatch=` literal in run()'s args array.
   */
  test('the ...process.argv.slice(2) spread appears before the --testMatch= literal inside run()', () => {
    const scriptPath = require.resolve('../../scripts/run-integration-keyless');
    const source = fs.readFileSync(scriptPath, 'utf-8');

    const runMatch = source.match(/function run\(\)\s*{[\s\S]*?\n}\n/);
    expect(runMatch).not.toBeNull();

    const argsMatch = runMatch[0].match(/const args = \[[\s\S]*?\];/);
    expect(argsMatch).not.toBeNull();

    const argsLiteral = argsMatch[0];
    const spreadIndex = argsLiteral.indexOf('...process.argv.slice(2)');
    const testMatchIndex = argsLiteral.indexOf('--testMatch=');

    expect(spreadIndex).toBeGreaterThan(-1);
    expect(testMatchIndex).toBeGreaterThan(-1);
    expect(spreadIndex).toBeLessThan(testMatchIndex);
  });
});
