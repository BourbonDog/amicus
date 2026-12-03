'use strict';
/**
 * #281: a run whose seats carry a local tool must put --out-dir outside the project, where the
 * launch directory cannot find it, so the CLI says where it is addressed BEFORE the run starts:
 * on stderr in both modes (stdout stays the one --json document). runCouncil is mocked: nothing
 * launches.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../src/council/run', () => ({ runCouncil: jest.fn() }));
const { runCouncil } = require('../src/council/run');
const { handleCouncilRun } = require('../src/cli-handlers-council-run');
const { outsideRunNotice } = require('../src/council/outside-run-hint');

let tmp; let outside; let out; let err; let briefingFile;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-notice-'));
  outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-notice-out-'));
  briefingFile = path.join(tmp, 'briefing.md');
  fs.writeFileSync(briefingFile, 'Review this.');
  out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  runCouncil.mockReset();
  runCouncil.mockResolvedValue({ exitCode: 0, run: { runId: 'note281a', status: 'complete', exitCode: 0 } });
});
afterEach(() => {
  out.mockRestore();
  err.mockRestore();
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

const args = (extra = {}) => ({
  _: ['council', 'run'], cwd: tmp, 'prompt-file': briefingFile, models: 'gemini,gpt,qwen',
  'run-id': 'note281a', ...extra,
});
const stderrLines = () => err.mock.calls.map((c) => String(c[0]));
const OUTSIDE_PREFIX = "Notice: this run's directory is outside the project";

test('human mode: a local-tool run with an outside --out-dir prints where it is addressed', async () => {
  const code = await handleCouncilRun(args({ tools: 'read', 'out-dir': outside }));
  expect(code).toBe(0);
  expect(stderrLines()).toContain(`${outsideRunNotice('note281a', outside)}\n`);
  expect(runCouncil).toHaveBeenCalledTimes(1);
});

test('--json mode: the same Notice goes to stderr and stdout stays one parseable document', async () => {
  const code = await handleCouncilRun(args({ tools: 'grep', 'out-dir': outside, json: true }));
  expect(code).toBe(0);
  expect(stderrLines()).toContain(`${outsideRunNotice('note281a', outside)}\n`);
  expect(() => JSON.parse(out.mock.calls.map((c) => String(c[0])).join(''))).not.toThrow();
});

// GREEN at base (preservation). Named mutant NOTICEALWAYS reddens it.
test('a run without a local tool prints no such Notice', async () => {
  const code = await handleCouncilRun(args({ tools: 'webfetch' }));
  expect(code).toBe(0);
  expect(stderrLines().some((l) => l.startsWith(OUTSIDE_PREFIX))).toBe(false);
});

// Review M2: an --out-dir lexically outside but physically inside the project (a junction or
// symlink back into the tree) is found from the launch directory, so the Notice would be false.
test('a local-tool --out-dir that links back into the project prints no such Notice', async () => {
  const target = path.join(tmp, 'council-linked');
  fs.mkdirSync(target);
  const link = path.join(outside, 'link-into-project');
  fs.symlinkSync(target, link, 'junction');
  const code = await handleCouncilRun(args({ tools: 'read', 'out-dir': link }));
  expect(code).toBe(0);
  expect(stderrLines().some((l) => l.startsWith(OUTSIDE_PREFIX))).toBe(false);
});

// GREEN at base (preservation). Named mutant NOTICEINSIDE reddens it. (runCouncil, mocked here,
// is what refuses an in-project run dir for a local tool; this door must not announce one.)
test('a local-tool run whose --out-dir is inside the project prints no such Notice', async () => {
  const code = await handleCouncilRun(args({ tools: 'read', 'out-dir': path.join(tmp, 'council-in') }));
  expect(code).toBe(0);
  expect(stderrLines().some((l) => l.startsWith(OUTSIDE_PREFIX))).toBe(false);
});
