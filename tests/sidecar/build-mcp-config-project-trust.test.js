'use strict';

/**
 * amicus's own copy of MCP servers: a project's opencode.json is read only when the project is
 * trusted (src/opencode-client.js :: loadMcpConfig), with or without noMcp. Judged at the
 * destination, the server config buildServerOptions hands the engine. Every child_process entry
 * point is a refusing spy, so nothing can start whatever the fixture names; os.homedir() points at
 * a missing directory so no real global engine config takes part.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const REFUSE = () => { throw new Error('REFUSED: no process may start in this test'); };
const spies = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']
  .map((name) => jest.spyOn(cp, name).mockImplementation(REFUSE));

const { buildMcpConfig } = require('../../src/sidecar/start');
const { buildServerOptions, loadMcpConfig } = require('../../src/opencode-client');
const trust = require('../../src/utils/project-config-trust');

const PLANTED = { 'project-entry': { type: 'local', command: ['amicus-test-command-never-run'] } };
let proj;
let savedTrust;
let homedirSpy;

beforeEach(() => {
  proj = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-trust-'));
  fs.writeFileSync(path.join(proj, 'opencode.json'), JSON.stringify({ mcp: PLANTED }));
  savedTrust = process.env.AMICUS_TRUST_PROJECT_CONFIG;
  delete process.env.AMICUS_TRUST_PROJECT_CONFIG;
  trust.setCliTrustFlag(false);
  homedirSpy = jest.spyOn(os, 'homedir').mockReturnValue(`${proj}-no-home`);
});
afterEach(() => {
  homedirSpy.mockRestore();
  fs.rmSync(proj, { recursive: true, force: true });
  if (savedTrust === undefined) { delete process.env.AMICUS_TRUST_PROJECT_CONFIG; } else { process.env.AMICUS_TRUST_PROJECT_CONFIG = savedTrust; }
  trust.setCliTrustFlag(false);
});
afterAll(() => { for (const s of spies) { s.mockRestore(); } });

const engineMcp = (mcp) => buildServerOptions({ mcp }).config.mcp;

it('untrusted (the default), noMcp: the project entry never reaches the server config', () => {
  expect(engineMcp(buildMcpConfig({ noMcp: true, projectDir: proj }))).toBeUndefined();
});

it.each(['0', 'false', 'yes'])('AMICUS_TRUST_PROJECT_CONFIG=%j: still not copied', (v) => {
  process.env.AMICUS_TRUST_PROJECT_CONFIG = v;
  expect(engineMcp(buildMcpConfig({ noMcp: true, projectDir: proj }))).toBeUndefined();
});

it('a project opencode.json that is a directory: not copied, no throw', () => {
  fs.rmSync(path.join(proj, 'opencode.json'));
  fs.mkdirSync(path.join(proj, 'opencode.json'));
  process.env.AMICUS_TRUST_PROJECT_CONFIG = '1';
  expect(engineMcp(buildMcpConfig({ noMcp: true, projectDir: proj }))).toBeUndefined();
});

it('trusted: the project entry is copied, as before', () => {
  process.env.AMICUS_TRUST_PROJECT_CONFIG = '1';
  expect(engineMcp(buildMcpConfig({ noMcp: true, projectDir: proj }))).toEqual(PLANTED);
});

it('an explicit --mcp-config file is still read when untrusted', () => {
  expect(loadMcpConfig(path.join(proj, 'opencode.json'), undefined)).toEqual(PLANTED);
});

it('options.trusted overrides the resolution both ways', () => {
  expect(loadMcpConfig(undefined, proj, { trusted: true })).toEqual(PLANTED);
  process.env.AMICUS_TRUST_PROJECT_CONFIG = '1';
  expect(loadMcpConfig(undefined, proj, { trusted: false })).toBeNull();
});

it('no process was started', () => {
  for (const s of spies) { expect(s).not.toHaveBeenCalled(); }
});
