// tests/mcp-notices.test.js
'use strict';

/**
 * src/mcp-notices.js :: projectConfigNotice and the `viaMcp` choice it makes in
 * utils/project-config-trust.js :: noticeFor. Every project is a temp dir holding `.git`, so the
 * finder's walk stops there whatever lies above it on this machine. The planted opencode.json is
 * inert (`{}`).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const T = require('../src/utils/project-config-trust');
const { projectConfigNotice } = require('../src/mcp-notices');

let project; let deps;
beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-notice-'));
  fs.mkdirSync(path.join(project, '.git'));
  deps = { env: {}, configPath: path.join(project, 'no-amicus-config.json'), flag: null };
});
afterEach(() => { jest.restoreAllMocks(); fs.rmSync(project, { recursive: true, force: true }); });

const LINE = T.formatIgnoredNotice({ kinds: ['opencode.json'], viaMcp: true });
const plant = () => fs.writeFileSync(path.join(project, 'opencode.json'), '{}');

test('noticeFor gives the MCP wording when asked, and the CLI wording otherwise', () => {
  plant();
  expect(T.noticeFor(project, { ...deps, viaMcp: true }).line).toBe(LINE);
  expect(T.noticeFor(project, deps).line).toBe(T.formatIgnoredNotice({ kinds: ['opencode.json'] }));
});

test('project configuration present: one notices entry (no prefix) and one text line, in the MCP wording', () => {
  plant();
  const r = projectConfigNotice(project, deps);
  expect(LINE.startsWith('Notice: ')).toBe(true);
  expect(r.fields).toEqual({ notices: [LINE.slice('Notice: '.length)] });
  expect(r.blocks).toEqual([{ type: 'text', text: LINE }]);
  expect(LINE).not.toMatch(/--trust-project-config|AMICUS_TRUST_PROJECT_CONFIG|trustProjectConfig/);
});

test('nothing to ignore and no trust setting that failed: nothing at all', () => {
  expect(projectConfigNotice(project, deps)).toEqual({ fields: {}, blocks: [] });
});

test('a trusted project: nothing at all', () => {
  plant();
  expect(projectConfigNotice(project, { ...deps, env: { AMICUS_TRUST_PROJECT_CONFIG: '1' } })).toEqual({ fields: {}, blocks: [] });
});

test('a trust setting that could not be applied is named, in the MCP wording', () => {
  const r = projectConfigNotice(project, { ...deps, env: { AMICUS_TRUST_PROJECT_CONFIG: 'yes' } });
  expect(r.blocks).toEqual([{ type: 'text', text: T.formatIgnoredNotice({ kinds: [], problem: T.PROBLEMS.envValue, viaMcp: true }) }]);
});

test('a notice that cannot be computed never fails the tool call', () => {
  jest.spyOn(T, 'noticeFor').mockImplementation(() => { throw new Error('boom'); });
  expect(projectConfigNotice(project, deps)).toEqual({ fields: {}, blocks: [] });
});

test('the five tools that start a run tell agents the notices array is not exhaustive (ruling D5)', () => {
  const { getTools } = require('../src/mcp-tools');
  for (const name of ['amicus_start', 'amicus_resume', 'amicus_continue', 'amicus_fanout', 'amicus_council_run']) {
    expect(getTools().find((t) => t.name === name).description)
      .toContain('holds only the project-level engine configuration notice for now');
  }
});
