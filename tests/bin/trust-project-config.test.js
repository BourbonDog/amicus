'use strict';

/**
 * bin/amicus.js wires src/utils/project-config-trust-cli.js :: applyCliTrust before dispatch. Every
 * spawn here is `council run --prompt x`, which the handler refuses (council run takes
 * --prompt-file only) before anything launches, so each run is $0. Fixture projects hold only
 * `{}` and an empty `.opencode/` directory.
 */
const { spawnSync, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BIN = path.join(__dirname, '..', '..', 'bin', 'amicus.js');
const LEAD = 'Notice: project-level engine configuration is no longer loaded unless trusted; ignored here: opencode.json, .opencode/.';
let tmp; let proj; let empty; let cfgDir;

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bin-trust-'));
  proj = path.join(tmp, 'proj');
  fs.mkdirSync(path.join(proj, '.opencode'), { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: proj });
  fs.writeFileSync(path.join(proj, 'opencode.json'), '{}');
  empty = path.join(tmp, 'empty');
  fs.mkdirSync(empty);
  execFileSync('git', ['init', '-q'], { cwd: empty });
  cfgDir = path.join(tmp, 'cfg');
  fs.mkdirSync(cfgDir);
});
afterAll(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

function run(argv, extraEnv = {}) {
  const env = { ...process.env, AMICUS_CONFIG_DIR: cfgDir, AMICUS_ENV_DIR: cfgDir, AMICUS_NO_NETWORK_PROBES: '1' };
  delete env.AMICUS_TRUST_PROJECT_CONFIG;
  delete env.AMICUS_UNDER_MCP_SERVER;
  Object.assign(env, extraEnv);
  const r = spawnSync(process.execPath, [BIN, ...argv], { env, encoding: 'utf8', timeout: 60000 });
  return { code: r.status, stderr: r.stderr || '' };
}
const councilRun = (cwd, ...more) => ['council', 'run', '--cwd', cwd, '--prompt', 'x', ...more];
const noticeLines = (stderr) => stderr.split(/\r?\n/).filter((l) => l.includes('project-level engine configuration'));

test('the fixture command is refused before any launch', () => {
  expect(run(councilRun(proj)).stderr).toContain('council run takes --prompt-file only');
});

test('an untrusted project with configuration: one notice line naming the kinds and the flag', () => {
  const lines = noticeLines(run(councilRun(proj)).stderr);
  expect(lines).toHaveLength(1);
  expect(lines[0].startsWith(LEAD)).toBe(true);
  expect(lines[0]).toContain('pass --trust-project-config');
});

test('--trust-project-config: no notice', () => {
  expect(noticeLines(run(councilRun(proj, '--trust-project-config')).stderr)).toEqual([]);
});

test('nothing to ignore and no problem: no notice', () => {
  expect(noticeLines(run(councilRun(empty)).stderr)).toEqual([]);
});

test.each([
  ['the env var', { AMICUS_TRUST_PROJECT_CONFIG: 'yes' }, null, 'AMICUS_TRUST_PROJECT_CONFIG must be 1, true, 0 or false'],
  ['the config key', {}, '{"trustProjectConfig":"true"}', 'trustProjectConfig in the amicus config must be true or false'],
])('nothing to ignore, but a malformed opt-in in %s (with --json too): one line names the problem', (_l, env, cfg, problem) => {
  const dir = fs.mkdtempSync(path.join(tmp, 'cfg-'));
  if (cfg) { fs.writeFileSync(path.join(dir, 'config.json'), cfg); }
  for (const extra of [[], ['--json']]) {
    const lines = noticeLines(run([...councilRun(empty), ...extra], { ...env, AMICUS_CONFIG_DIR: dir }).stderr);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`The trust setting was not applied: ${problem}.`);
    expect(lines[0]).not.toContain('ignored here');
  }
});

test('a malformed env opt-in is named in the notice and its value is not printed', () => {
  const { stderr } = run(councilRun(proj), { AMICUS_TRUST_PROJECT_CONFIG: 'INVALID-VALUE-7f3a' });
  expect(stderr).toContain('The trust setting was not applied: AMICUS_TRUST_PROJECT_CONFIG must be 1, true, 0 or false.');
  expect(stderr).not.toContain('INVALID-VALUE-7f3a');
});

test('under the MCP server marker, a flag that reached argv through another flag\'s value is not honoured', () => {
  const { stderr } = run(['council', 'run', '--cwd', proj, '--model', '--trust-project-config', '--prompt', 'x'],
    { AMICUS_UNDER_MCP_SERVER: '1' });
  expect(stderr).toContain('The trust setting was not applied: a command-line trust flag is not accepted under the MCP server.');
  expect(stderr).not.toContain('--trust-project-config is not accepted');
  expect(stderr).toContain('The person running amicus can choose to trust this project');
  expect(stderr).not.toContain('AMICUS_TRUST_PROJECT_CONFIG=1');
});

test('a command that starts no engine prints no notice', () => {
  expect(noticeLines(run(['list', '--cwd', proj]).stderr)).toEqual([]);
});

test.each(['false', '0'])('--trust-project-config=%s does not trust: the notice is printed', (v) => {
  const lines = noticeLines(run(councilRun(proj, `--trust-project-config=${v}`)).stderr);
  expect(lines).toHaveLength(1);
  expect(lines[0].startsWith(LEAD)).toBe(true);
});

test.each(['true', '1'])('--trust-project-config=%s trusts: no notice', (v) => {
  expect(noticeLines(run(councilRun(proj, `--trust-project-config=${v}`)).stderr)).toEqual([]);
});

test('any other inline value is a named usage error before dispatch, and is not echoed', () => {
  const { code, stderr } = run(councilRun(proj, '--trust-project-config=INVALID-VALUE-7f3a'));
  expect(code).toBe(1);
  expect(stderr).toContain('Error: --trust-project-config takes no value, or one of true, 1, false, 0');
  expect(stderr).not.toContain('INVALID-VALUE-7f3a');
  expect(stderr).not.toContain('council run takes --prompt-file only');
});

test.each([
  [['list', '--cwd']],
  [['council', 'tally', '--cwd']],
  [['models', '--live', '--cwd']],
])('%j with --trust-project-config is a usage error before dispatch', (head) => {
  const { code, stderr } = run([...head, proj, '--trust-project-config']);
  expect(code).toBe(1);
  expect(stderr).toContain('Error: --trust-project-config applies only to commands that start the engine: '
    + 'start, continue, resume, fanout, council run, models --check --live');
});

test.each([
  ['--trust-project-config=false', { AMICUS_TRUST_PROJECT_CONFIG: '1' }, null],
  ['--trust-project-config=0', {}, '{"trustProjectConfig":true}'],
  ['--no-trust-project-config', { AMICUS_TRUST_PROJECT_CONFIG: '1' }, '{"trustProjectConfig":true}'],
])('%s overrides an env or config opt-in: the ignored notice is printed', (flag, env, cfg) => {
  const dir = fs.mkdtempSync(path.join(tmp, 'cfg-'));
  if (cfg) { fs.writeFileSync(path.join(dir, 'config.json'), cfg); }
  const lines = noticeLines(run(councilRun(proj, flag), { ...env, AMICUS_CONFIG_DIR: dir }).stderr);
  expect(lines).toHaveLength(1);
  expect(lines[0].startsWith(LEAD)).toBe(true);
});

test.each([
  [['--trust-project-config=INVALID-VALUE-7f3a', '--trust-project-config'], 'Error: --trust-project-config takes no value, or one of true, 1, false, 0'],
  [['--trust-project-config', '--trust-project-config=0'], 'Error: --trust-project-config was given both to trust and not to trust the project'],
])('%j: a usage error before dispatch, never last-wins', (flags, message) => {
  const { code, stderr } = run(councilRun(proj, ...flags));
  expect(code).toBe(1);
  expect(stderr).toContain(message);
  expect(stderr).not.toContain('council run takes --prompt-file only');
});

test.each(['false', 'TRUE', '0', 'no', 'Off'])('--trust-project-config %s (a space, not =) is a usage error before dispatch', (v) => {
  const { code, stderr } = run(['council', 'run', '--cwd', proj, '--trust-project-config', v, '--prompt', 'x']);
  expect(code).toBe(1);
  expect(stderr).toContain('Error: --trust-project-config does not take a separate value');
  expect(stderr).not.toContain('council run takes --prompt-file only');
});
