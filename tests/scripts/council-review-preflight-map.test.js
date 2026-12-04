// tests/scripts/council-review-preflight-map.test.js
'use strict';

/**
 * B-CI-10 (owner decision 2026-12-03): the bench pre-flight in council-review.yml stops a seat
 * that would review as a model the alias map did not choose, not only one that resolves to
 * nothing. `getEffectiveAliases()` merges the installed release's SHIPPED pins back in, so before
 * this change a partial map, or no map at all, printed green bindings to models nobody chose.
 *
 * Harvested from the workflow and EXECUTED — the discipline of
 * tests/scripts/council-review-workflow.test.js (its credit-preflight suite): `npm root -g` is
 * stubbed, and the REAL src/utils/config.js reads a temp AMICUS_CONFIG_DIR. The runner runs the
 * released package; at b8b871ec `git diff v4.16.2 -- src` is empty, so this is that code.
 *
 * Named mutants (each turns the named test red):
 *   PARTIALSILENT — in the `if (shipped.length && hasMap) {` arm delete `problems++;`
 *     → "a partial map is an error …" (exit 0).
 *   OWNKEYBLIND — replace `Object.prototype.hasOwnProperty.call(mapAliases, seat)` with `true`
 *     → "a partial map is an error …".
 *   OPTINLOOSE — replace `=== 'true'` (the optIn line) with `!== ''` → "'false' and 'TRUE' do not opt in".
 *   NOMAPOPEN — replace `} else if (shipped.length && !optIn) {` with `} else if (false) {`
 *     → "no map and no opt-in fails …" and "'false' and 'TRUE' do not opt in" (measured red set).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const yaml = require('js-yaml');

const ROOT = path.join(__dirname, '..', '..');
const WF = path.join(ROOT, '.github', 'workflows', 'council-review.yml');
const MAP = path.join(ROOT, '.github', 'amicus-ci-aliases.json');
const yml = () => fs.readFileSync(WF, 'utf-8');
const REPO_MAP = JSON.parse(fs.readFileSync(MAP, 'utf-8'));
const config = require('../../src/utils/config');
const PINS = config.getDefaultAliases();
const FAKE_ROOT = path.join(path.sep, 'fake', 'global', 'root');

/** Slice a heredoc out of the YAML and dedent it exactly as the block scalar does. */
function harvest(opener, tag) {
  const y = yml();
  const open = y.indexOf(opener);
  if (open < 0) { throw new Error(`${opener} not found in council-review.yml`); }
  return y.slice(y.indexOf('\n', open) + 1, y.indexOf(`\n          ${tag}\n`, open))
    .split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n');
}

/** Run the harvested preflight.js with `map` written to a temp config dir (undefined = the 404 path). */
function preflight({ map, env = {} } = {}) {
  const program = harvest("cat > preflight.js <<'PREFLIGHT'", 'PREFLIGHT');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-preflight-map-'));
  if (map !== undefined) {
    fs.writeFileSync(path.join(dir, 'config.json'), typeof map === 'string' ? map : JSON.stringify(map));
  }
  const prev = process.env.AMICUS_CONFIG_DIR;
  process.env.AMICUS_CONFIG_DIR = dir; // the real config.js reads the real process.env
  const out = { logs: [], errors: [], exits: [] };
  const req = (id) => {
    if (id === 'child_process') { return { execSync: () => `${FAKE_ROOT}\n` }; }
    if (id === 'path') { return path; }
    if (id === path.join(FAKE_ROOT, 'amicus', 'src', 'utils', 'config.js')) { return config; }
    if (id === path.join(FAKE_ROOT, 'amicus', 'package.json')) { return { version: '4.16.2' }; }
    throw new Error(`unexpected require ${id}`);
  };
  const ctx = vm.createContext({
    require: req,
    console: { log: (m) => out.logs.push(m), error: (m) => out.errors.push(m) },
    process: { env: { MODELS: 'glm,qwen,gpt,deepseek', CHAIR: 'gemini-pro', ...env }, exit: (c) => out.exits.push(c) },
  });
  try { new vm.Script(program).runInContext(ctx); } finally {
    if (prev === undefined) { delete process.env.AMICUS_CONFIG_DIR; } else { process.env.AMICUS_CONFIG_DIR = prev; }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return out;
}

const shippedList = (seats) => seats.map((s) => `${s} -> ${PINS[s]}`).join(', ');
const BENCH = ['glm', 'qwen', 'gpt', 'deepseek', 'gemini-pro'];

describe('B-CI-10 — the pre-flight refuses a seat the alias map did not bind', () => {
  test('the repo\'s own map and bench pass with no annotation', () => {
    const r = preflight({ map: REPO_MAP });
    expect(r.exits).toEqual([0]);
    expect(r.errors).toEqual([]);
    expect(r.logs.slice(0, 5)).toEqual(BENCH.map((s) => `${s} -> ${REPO_MAP.aliases[s]}`));
  });

  test('a partial map is an error that names every missing seat and the fix', () => {
    const r = preflight({ map: { aliases: { glm: 'openrouter/z-ai/glm-5.3' } } });
    expect(r.exits).toEqual([1]);
    expect(r.errors).toEqual([`::error::the alias map .github/amicus-ci-aliases.json binds no model for ${shippedList(['qwen', 'gpt', 'deepseek', 'gemini-pro'])}`
      + " — these seats would review as amicus 4.16.2's shipped pins; add them to the map on the base branch, or pass full model ids"]);
    expect(r.logs).toContain(`qwen -> ${PINS.qwen} (shipped pin of amicus 4.16.2, not the alias map)`);
    expect(r.logs).toContain('glm -> openrouter/z-ai/glm-5.3');
  });

  test('no map and no opt-in fails, naming every seat and its shipped pin', () => {
    const r = preflight({});
    expect(r.exits).toEqual([1]);
    expect(r.errors).toEqual([`::error::no .github/amicus-ci-aliases.json on the base ref, so ${shippedList(BENCH)}`
      + " would review as amicus 4.16.2's shipped pins; add the map, pass full model ids, or set allow_shipped_aliases: true to accept the shipped pins"]);
  });

  test("'false' and 'TRUE' do not opt in", () => {
    for (const v of ['false', 'TRUE', '1', 'yes']) {
      expect(preflight({ env: { ALLOW_SHIPPED_ALIASES: v } }).exits).toEqual([1]);
    }
  });

  test("the literal 'true' opts in, with one warning naming the shipped pins", () => {
    const r = preflight({ env: { ALLOW_SHIPPED_ALIASES: 'true' } });
    expect(r.exits).toEqual([0]);
    expect(r.errors).toEqual([`::warning::allow_shipped_aliases is true: ${shippedList(BENCH)} review as amicus 4.16.2's shipped pins, not an alias map`]);
  });

  test('full model ids need no map', () => {
    const r = preflight({ env: { MODELS: 'openrouter/z-ai/glm-5.3,openrouter/qwen/qwen3.8-27b', CHAIR: 'openrouter/google/gemini-3.1-pro-preview' } });
    expect(r.exits).toEqual([0]);
    expect(r.errors).toEqual([]);
  });

  test('an alias in the map that the bench does not use is fine', () => {
    const r = preflight({ map: REPO_MAP, env: { MODELS: 'glm,qwen' } });
    expect(r.exits).toEqual([0]);
    expect(r.errors).toEqual([]);
  });

  test('an unknown alias keeps its existing error', () => {
    const r = preflight({ map: REPO_MAP, env: { MODELS: 'glm,nosuch' } });
    expect(r.exits).toEqual([1]);
    expect(r.errors).toEqual(["::error::seat 'nosuch' is not a known alias here — it would be dropped from the bench"]);
  });

  test('provisioning still rejects {} / zero aliases / malformed JSON before the pre-flight', () => {
    const program = harvest("cat > validate-map.js <<'VALIDATE'", 'VALIDATE');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-validate-map-'));
    try {
      const file = path.join(dir, 'validate-map.js');
      fs.writeFileSync(file, program);
      const run = (text) => {
        fs.writeFileSync(path.join(dir, 'c.json'), text);
        const r = spawnSync(process.execPath, [file, path.join(dir, 'c.json')], { encoding: 'utf8' });
        return [r.status, (r.stdout + r.stderr).trim()];
      };
      expect(run('{}')).toEqual([1, '::error::alias map has no aliases object']);
      expect(run('{"aliases":{}}')).toEqual([1, '::error::alias map declares zero aliases']);
      expect(run('{not json')[0]).toBe(1);
      expect(run('{not json')[1].startsWith('::error::alias map is not valid JSON: ')).toBe(true);
      expect(run('{"aliases":{"glm":"openrouter/z-ai/glm-5.3"}}')).toEqual([0, 'alias map validated: 1 alias(es)']);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('seats are named by --models only; the workflow has no --council argument', () => {
    const y = yml();
    expect(y).toContain('ARGS=(--models "$BENCH" --chair "$CHAIR"');
    expect(y).not.toMatch(/\s--council\s/);
  });

  test('the input is declared, boolean, default false, and reaches the step', () => {
    const doc = yaml.load(yml());
    expect(doc.on.workflow_call.inputs.allow_shipped_aliases).toMatchObject({ type: 'boolean', default: false });
    const step = doc.jobs.council.steps.find((s) => s.name === 'Pre-flight the bench (prints every binding; fails before any spend)');
    expect(step.env).toEqual({ ALLOW_SHIPPED_ALIASES: '${{ inputs.allow_shipped_aliases }}' });
  });

  // Ruling 7: this repository's own PRs must not start failing.
  test("this repo's own bench is fully bound by its own map (ruling 7)", () => {
    const y = yml();
    const models = /MODELS: \$\{\{ inputs\.models \|\| '([^']+)' \}\}/.exec(y)[1].split(',');
    const chair = /CHAIR: \$\{\{ inputs\.chair \|\| '([^']+)' \}\}/.exec(y)[1];
    const inputs = yaml.load(y).on.workflow_call.inputs;
    const bench = new Set([...models, chair, ...inputs.models.default.split(','), inputs.chair.default]);
    for (const seat of bench) { expect(`${seat}: ${Object.prototype.hasOwnProperty.call(REPO_MAP.aliases, seat)}`).toBe(`${seat}: true`); }
  });
});
