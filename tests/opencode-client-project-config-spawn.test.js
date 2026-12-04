'use strict';

/**
 * Project-level engine configuration is no longer loaded unless trusted: the REAL SDK spawn (fake
 * engine on PATH; no engine, no network, keyless env as the integration rail builds it) carries
 * OPENCODE_DISABLE_PROJECT_CONFIG=1 unless the project is trusted
 * (src/utils/project-config-trust.js :: resolveProjectConfigTrust). This is the destination the
 * engine reads, so every opt-in value is judged here, at the spawn.
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildKeylessEnv } = require('../scripts/run-integration-keyless');

const CHILD = path.join(__dirname, 'helpers', 'project-config-spawn-child.js');
const CLEARED = ['AMICUS_TRUST_PROJECT_CONFIG', 'AMICUS_UNDER_MCP_SERVER', 'OPENCODE_DISABLE_PROJECT_CONFIG',
  'OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX', 'ANTHROPIC_BASE_URL', 'PC_CHILD_CLI_FLAG'];

function runChild({ config = {}, env: extra = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-spawn-'));
  const out = path.join(dir, 'seen.json');
  fs.writeFileSync(path.join(dir, 'config.json'), typeof config === 'string' ? config : JSON.stringify(config));
  const env = buildKeylessEnv(process.env, dir);
  for (const k of CLEARED) { delete env[k]; }
  Object.assign(env, { AMICUS_CONFIG_DIR: dir, AMICUS_ENV_DIR: dir, FAKE_ENGINE_OUT: out }, extra);
  try {
    return JSON.parse(execFileSync(process.execPath, [CHILD], { env, encoding: 'utf8', timeout: 60000 }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('the engine spawn does not load project-level configuration unless trusted', () => {
  test('default: spawned with OPENCODE_DISABLE_PROJECT_CONFIG=1', () => {
    const seen = runChild();
    expect(seen.args[0]).toBe('serve');
    expect(seen.disableProjectConfig).toBe('1');
    expect(seen.trusted).toBe(false);
  });

  test('an ambient OPENCODE_DISABLE_PROJECT_CONFIG=0 does not reach the spawn', () => {
    expect(runChild({ env: { OPENCODE_DISABLE_PROJECT_CONFIG: '0' } }).disableProjectConfig).toBe('1');
  });

  test.each(['1', 'true'])('AMICUS_TRUST_PROJECT_CONFIG=%j: spawned without the variable', (v) => {
    const seen = runChild({ env: { AMICUS_TRUST_PROJECT_CONFIG: v } });
    expect(seen.disableProjectConfig).toBeNull();
    expect(seen.trusted).toBe(true);
  });

  test.each(['yes', 'TRUE', ' 1'])('AMICUS_TRUST_PROJECT_CONFIG=%j is malformed: spawned with the variable', (v) => {
    expect(runChild({ env: { AMICUS_TRUST_PROJECT_CONFIG: v } }).disableProjectConfig).toBe('1');
  });

  test('"trustProjectConfig": true in the amicus config: spawned without the variable', () => {
    expect(runChild({ config: { trustProjectConfig: true } }).disableProjectConfig).toBeNull();
  });

  test.each([
    ['a string', { trustProjectConfig: 'true' }],
    ['an unparseable config', '{ not json'],
  ])('a config opt-in that is %s: spawned with the variable', (_label, config) => {
    expect(runChild({ config }).disableProjectConfig).toBe('1');
  });

  test('the CLI flag outside the MCP server: spawned without the variable', () => {
    expect(runChild({ env: { PC_CHILD_CLI_FLAG: '1' } }).disableProjectConfig).toBeNull();
  });

  test('the CLI flag on a process under the MCP server marker: spawned with the variable', () => {
    const seen = runChild({ env: { PC_CHILD_CLI_FLAG: '1', AMICUS_UNDER_MCP_SERVER: '1' } });
    expect(seen.disableProjectConfig).toBe('1');
    expect(seen.trusted).toBe(false);
  });
});
