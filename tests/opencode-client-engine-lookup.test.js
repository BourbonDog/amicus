// tests/opencode-client-engine-lookup.test.js
'use strict';

/**
 * The engine is started by the SDK by its bare name. amicus puts the folder of the engine it found
 * on PATH first on the PATH the engine is spawned with (src/utils/engine-path-first.js ::
 * withEngineFirstOnPath), and every amicus entry applies the exe-search guard
 * (src/utils/exe-search-guard.js; the child here applies it the same way). Drives the REAL
 * startServer -> the REAL SDK spawn against the fake engine (tests/fixtures/fake-engine), with the
 * keyless env the integration rail builds; no engine, no network. On Windows amicus does not start
 * the engine from a working folder holding a file named like the engine program
 * (engine-path-first.js :: engineFolderRefusal): the planted-file rows check that the SDK is never
 * called and the planted file never runs, including one whose first line names an interpreter.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildKeylessEnv } = require('../scripts/run-integration-keyless');
const { plantDecoys } = require('./helpers/decoy-project');

const CHILD = path.join(__dirname, 'helpers', 'engine-lookup-child.js');
const FIXTURE = path.join(__dirname, 'fixtures', 'fake-engine');
const winTest = process.platform === 'win32' ? test : test.skip;
const sameDir = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

const REFUSED = (name) => `amicus did not start the engine: a file in this folder has the same name as the engine program (${name}), `
  + 'and amicus will not start the engine from a folder that holds one. Run amicus from another folder or rename the file.';

/**
 * Runs the child from `cwd`; `prefix` folders go in front of the fake engine on PATH.
 * @returns {{status: number|null, stdout: string, stderr: string, sdkCalled: boolean, engineSaw: boolean}}
 */
function runChildRaw({ cwd, prefix = [] }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-lookup-'));
  const out = path.join(dir, 'seen.json');
  const sdkLog = path.join(dir, 'sdk-called');
  fs.writeFileSync(path.join(dir, 'config.json'), '{}');
  const env = Object.fromEntries(Object.entries(buildKeylessEnv(process.env, dir))
    .filter(([k]) => k.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath'));
  for (const k of ['OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX', 'ANTHROPIC_BASE_URL', 'AMICUS_TRUST_PROJECT_CONFIG', 'AMICUS_UNDER_MCP_SERVER']) { delete env[k]; }
  Object.assign(env, {
    AMICUS_CONFIG_DIR: dir, AMICUS_ENV_DIR: dir, FAKE_ENGINE_OUT: out, ENGINE_LOOKUP_SDK_LOG: sdkLog,
    ENGINE_LOOKUP_PREFIX: prefix.join(path.delimiter),
  });
  try {
    const r = spawnSync(process.execPath, [CHILD], { cwd, env, encoding: 'utf8', timeout: 60000 });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, sdkCalled: fs.existsSync(sdkLog), engineSaw: fs.existsSync(out) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** runChildRaw for a start that must succeed: what the fake engine saw at spawn. */
function runChild(opts) {
  const r = runChildRaw(opts);
  if (r.status !== 0) { throw new Error(`child exited ${r.status}: ${r.stderr}`); }
  return JSON.parse(r.stdout);
}

describe('the engine is spawned with the folder of the engine found on PATH first on its PATH', () => {
  test('a folder ahead of the engine on PATH is moved behind it for the spawn', () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-lookup-work-'));
    const ahead = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-lookup-ahead-'));
    try {
      const seen = runChild({ cwd: work, prefix: [ahead] });
      expect(seen.args[0]).toBe('serve');
      expect(sameDir(seen.pathFirst, FIXTURE)).toBe(true);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
      fs.rmSync(ahead, { recursive: true, force: true });
    }
  });

  winTest.each([
    ['.cmd', false], ['.bat', false], ['', false], ['.cmd', true],
  ])('Windows only: a planted opencode%s (interpreter line: %s) in the working folder: the engine is not started, the SDK is not called, the file is not run', (ext, interpreterLine) => {
    const d = plantDecoys([['opencode', ext]], { interpreterLine });
    let r;
    let ran;
    try {
      r = runChildRaw({ cwd: d.dir });
    } finally {
      ran = d.ran();
      d.cleanup();
    }
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(REFUSED(`opencode${ext}`));
    expect(r.sdkCalled).toBe(false);
    expect(r.engineSaw).toBe(false);
    expect(ran).toEqual([]);
  });

  test('a clean working folder: the SDK is called and the fake engine starts (the refusal rows above are about the planted file)', () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-lookup-clean-'));
    try {
      const r = runChildRaw({ cwd: work });
      expect(r.status).toBe(0);
      expect(r.sdkCalled).toBe(true);
      expect(r.engineSaw).toBe(true);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });
});
