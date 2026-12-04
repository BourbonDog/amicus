'use strict';
/**
 * A file an MCP tool argument names, which the MCP server itself opens for reading (amicus_council_run's
 * `briefingFile` and `claudeReviewFile`, and a path-form `pack` of amicus_start / amicus_fanout /
 * amicus_council_run), goes through the resolver (src/utils/fence-resolver.js) component by component,
 * from the allowed project root that contains it (project-root-allowlist.js :: allowedRoots). No component
 * below that root may be a link or junction, the last one included; the file must be a regular file, and
 * it is read at the physical path the resolver returned. Refusals name the argument and say what to do.
 * The command-line route (`--prompt-file`, typed by the user) is unchanged.
 *
 * Links are junctions (Windows) or directory symlinks to LOCAL decoy folders under the OS temp dir; the
 * decoy spy (tests/helpers/fs-decoy-spy.js) refuses and records any call that reaches a decoy.
 */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');
const { installDecoySpy, snapshot } = require('./helpers/fs-decoy-spy');
const { installFsTouchSpy } = require('./helpers/fs-touch-spy');
const { handleCouncilRunTool } = require('../src/mcp-council-run');

const DIR_LINK = process.platform === 'win32' ? 'junction' : 'dir';
const LINK_SAID = (key) => new RegExp(`^${key} goes through a link \\(.+\\), which amicus does not follow for a path an agent passes\\. `
  + 'Pass the real path instead\\.$');

let root; let project; let decoy;
beforeEach(() => {
  root = tempRoot('mcp-file-door-');
  project = path.join(root, 'proj');
  decoy = path.join(root, 'decoy');
  fs.mkdirSync(path.join(project, 'real'), { recursive: true });
  fs.mkdirSync(decoy, { recursive: true });
  for (const d of [path.join(project, 'real'), decoy]) {
    fs.writeFileSync(path.join(d, 'brief.md'), `briefing in ${path.basename(d)}`);
    fs.writeFileSync(path.join(d, 'review.md'), 'a review');
    fs.writeFileSync(path.join(d, 'p.json'), '{ not json');
  }
  fs.symlinkSync(decoy, path.join(project, 'docs'), DIR_LINK); // a directory on the way is a link
  fs.symlinkSync(decoy, path.join(project, 'brief-link.md'), DIR_LINK); // the last component is a link
});
afterEach(() => {
  jest.restoreAllMocks();
  for (const l of ['docs', 'brief-link.md']) { try { fs.unlinkSync(path.join(project, l)); } catch { /* gone */ } }
  fs.rmSync(root, { recursive: true, force: true });
});

const helpers = (calls = []) => ({ spawnFn: (args) => { calls.push(args); }, clientName: 'cowork', autoOpen: { decide: () => false, launch: () => {} } });
const councilInput = (extra) => ({ briefingFile: path.join(project, 'real', 'brief.md'), models: ['gemini', 'gpt'], ...extra });

async function watched(fn) {
  const before = snapshot(decoy);
  const spy = installDecoySpy([decoy]);
  let res;
  try { res = await fn(); } finally { spy.uninstall(); }
  expect(spy.touches).toEqual([]);
  expect(snapshot(decoy)).toEqual(before);
  return res;
}

describe('a link on the way to the file, or the file itself a link: refused, and nothing in its target is touched', () => {
  test.each([
    ['briefingFile', 'a directory on the way', () => ({ briefingFile: path.join(project, 'docs', 'brief.md') })],
    ['briefingFile', 'the last component', () => ({ briefingFile: path.join(project, 'brief-link.md') })],
    ['claudeReviewFile', 'a directory on the way', () => ({ claudeReviewFile: path.join('docs', 'review.md') })],
    ['pack', 'a directory on the way', () => ({ pack: path.join(project, 'docs', 'p.json') })],
  ])('amicus_council_run %s: %s', async (key, _where, extra) => {
    const calls = [];
    const res = await watched(() => handleCouncilRunTool(councilInput(extra()), project, helpers(calls)));
    expect(calls).toEqual([]);
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(LINK_SAID(key));
    expect(res.content[0].text).not.toContain(decoy);
  });

  test.each([['amicus_start'], ['amicus_fanout']])('%s pack: a directory on the way', async (tool) => {
    const res = await watched(() => require('../src/mcp-server').handlers[tool](
      { pack: path.join(project, 'docs', 'p.json'), prompt: 'x', model: 'vendorx/a', models: ['vendorx/a', 'vendorx/b'] }, project));
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(LINK_SAID('pack'));
  });
});

describe('other refusals', () => {
  test('a briefingFile outside every allowed project root is refused before any filesystem call on it', async () => {
    const outside = path.join(path.parse(root).root, 'amicus-not-a-root-7f3a', 'brief.md');
    const all = installFsTouchSpy(['amicus-not-a-root-7f3a']);
    let res;
    try { res = await handleCouncilRunTool(councilInput({ briefingFile: outside }), project, helpers()); } finally { all.uninstall(); }
    expect(all.touches).toEqual([]);
    expect(res.content[0].text).toMatch(/^briefingFile is not inside a folder amicus reads over MCP/);
  });

  test('a briefingFile that is a directory is refused as not a regular file', async () => {
    const res = await handleCouncilRunTool(councilInput({ briefingFile: path.join(project, 'real') }), project, helpers());
    expect(res.content[0].text).toBe('briefingFile is not a regular file.');
  });

  test('a missing briefingFile is refused', async () => {
    const res = await handleCouncilRunTool(councilInput({ briefingFile: path.join(project, 'real', 'nope.md') }), project, helpers());
    expect(res.content[0].text).toBe('briefingFile does not exist.');
  });
});

describe('control: plain files are read at their physical path', () => {
  test('amicus_council_run reads the briefing and hands the child the physical review path', async () => {
    const calls = [];
    const spy = installDecoySpy([path.join(project, 'real')], { refuse: false });
    let res;
    try { res = await handleCouncilRunTool(councilInput({ claudeReviewFile: path.join('real', 'review.md') }), project, helpers(calls)); } finally { spy.uninstall(); }
    expect(res.content[0].text).not.toMatch(/Error|refus|cannot/i);
    expect(res.isError).toBeUndefined();
    expect(spy.touches.length).toBeGreaterThan(0);
    const args = calls[0];
    expect(args[args.indexOf('--claude-review') + 1]).toBe(path.join(project, 'real', 'review.md'));
    const runDir = args[args.indexOf('--out-dir') + 1];
    expect(fs.readFileSync(path.join(runDir, 'briefing.md'), 'utf-8')).toBe('briefing in real');
  });

  test('a plain pack path is read (it is not valid JSON, so the read is what says so)', async () => {
    const res = await handleCouncilRunTool(councilInput({ pack: path.join(project, 'real', 'p.json') }), project, helpers());
    expect(res.content[0].text).toMatch(/the pack file is not valid JSON/);
  });

  test('the command-line --prompt-file still reads through a link the user names', () => {
    const r = require('../src/utils/prompt-source').resolvePromptSource({ 'prompt-file': path.join(project, 'docs', 'brief.md') });
    expect(r.prompt).toBe('briefing in decoy');
  });
});

describe('the door itself', () => {
  const foldsCase = process.platform === 'win32' || process.platform === 'darwin' ? test : test.skip;
  foldsCase('the engine is handed the path as its folder spells it, not as the agent spelled it', async () => {
    const calls = [];
    await handleCouncilRunTool(councilInput({ claudeReviewFile: path.join('REAL', 'REVIEW.MD') }), project, helpers(calls));
    const args = calls[0];
    expect(args[args.indexOf('--claude-review') + 1]).toBe(path.join(project, 'real', 'review.md'));
  });

  foldsCase('the briefing is read at the path as its folder spells it', async () => {
    const reads = jest.spyOn(fs, 'readFileSync');
    await handleCouncilRunTool(councilInput({ briefingFile: path.join(project, 'REAL', 'BRIEF.MD') }), project, helpers());
    const named = reads.mock.calls.map(([p]) => String(p)).filter((p) => /brief\.md$/i.test(p));
    expect(named).toEqual([path.join(project, 'real', 'brief.md')]);
  });

  test('a network path is refused by its text, before any filesystem call', () => {
    const all = installFsTouchSpy(['192.0.2.7']);
    let r;
    try { r = require('../src/mcp-path-door').agentPath(path.win32.join('//192.0.2.7/share', 'b.md'), { label: 'briefingFile' }); } finally { all.uninstall(); }
    expect(all.touches).toEqual([]);
    expect(r).toEqual({ ok: false, message: 'briefingFile names a network or device path outside the allowed project roots; pass a local path, or add its root to AMICUS_PROJECT_ROOTS.' });
  });
});
