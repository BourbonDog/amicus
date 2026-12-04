// tests/opencode-client-engine-lookup.test.js
'use strict';

/**
 * The engine is started by the SDK by its bare name. amicus puts the folder of the engine it found
 * on PATH first on the PATH the engine is spawned with (src/utils/engine-path-first.js ::
 * withEngineFirstOnPath), and every amicus entry applies the exe-search guard
 * (src/utils/exe-search-guard.js; the child here applies it the same way). Drives the REAL
 * startServer -> the REAL SDK spawn against the fake engine (tests/fixtures/fake-engine), with the
 * keyless env the integration rail builds; no engine, no network.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildKeylessEnv } = require('../scripts/run-integration-keyless');
const { plantDecoys } = require('./helpers/decoy-project');

const CHILD = path.join(__dirname, 'helpers', 'engine-lookup-child.js');
const FIXTURE = path.join(__dirname, 'fixtures', 'fake-engine');
const winTest = process.platform === 'win32' ? test : test.skip;
const sameDir = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** Runs the child from `cwd`; `prefix` folders go in front of the fake engine on PATH. */
function runChild({ cwd, prefix = [] }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-lookup-'));
  const out = path.join(dir, 'seen.json');
  fs.writeFileSync(path.join(dir, 'config.json'), '{}');
  const env = Object.fromEntries(Object.entries(buildKeylessEnv(process.env, dir))
    .filter(([k]) => k.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath'));
  for (const k of ['OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX', 'ANTHROPIC_BASE_URL', 'AMICUS_TRUST_PROJECT_CONFIG', 'AMICUS_UNDER_MCP_SERVER']) { delete env[k]; }
  Object.assign(env, { AMICUS_CONFIG_DIR: dir, AMICUS_ENV_DIR: dir, FAKE_ENGINE_OUT: out, ENGINE_LOOKUP_PREFIX: prefix.join(path.delimiter) });
  try {
    return JSON.parse(execFileSync(process.execPath, [CHILD], { cwd, env, encoding: 'utf8', timeout: 60000 }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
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

  winTest.each(['.cmd', '.bat', ''])('Windows only: a planted opencode%s in the working folder is not run; the engine found on PATH is', (ext) => {
    const d = plantDecoys([['opencode', ext]]);
    let ran;
    try {
      const seen = runChild({ cwd: d.dir });
      expect(seen.args[0]).toBe('serve');
      expect(sameDir(seen.pathFirst, FIXTURE)).toBe(true);
    } finally {
      ran = d.ran();
      d.cleanup();
    }
    expect(ran).toEqual([]);
  });
});
