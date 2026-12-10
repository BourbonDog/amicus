// tests/council/launch-check-text.test.js
'use strict';

/**
 * #307 council round 2 review I1 (controller ruling: the refusal stays, the sentence tells the truth). A loaded
 * opencode.json that gives a council agent an `external_directory` allow or ask is refused with a sentence that names
 * the two places such a file can live (the trusted project's own config, the global engine config), the real remedies
 * (remove the entry, or --no-trust-project-config), never "the tree's" and never `--agent Plan`. Exact bytes, for a
 * tree run (the copy's directory) and a run with no tree (the run folder). The tool-output sentence is untouched.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { validateSeatToolsAgainstEngine } = require('../../src/council/run-seat-tools');
const { buildCouncilAgents } = require('../../src/council/seat-tools');
const { renderMismatchMessage } = require('../../src/council/launch-check-text');

let tmp;
beforeEach(() => { tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'launch-check-text-'))); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const WIDEN = { permission: 'external_directory', pattern: '/data/*', action: 'allow' };
const DENY = { permission: '*', pattern: '*', action: 'deny' };
const READ_RULES = [{ permission: 'glob', pattern: '*', action: 'allow' }, { permission: 'grep', pattern: '*', action: 'allow' },
  { permission: 'read', pattern: '*', action: 'allow' },
  ...['*.env', '*.env.*', '*.envrc'].map((p) => ({ permission: 'read', pattern: p, action: 'deny' }))];

const expected = (dir) => 'Error: an opencode.json the engine loaded gives amicus\'s council-seat agent an external_directory '
  + `entry that allows or asks (external_directory[/data/*]=allow is allowed after the wildcard deny, directory ${dir}), `
  + 'so that agent would not be confined to its folder, and amicus refused the run. Such a file is the project\'s own '
  + 'engine configuration (loaded only because project configuration is trusted: --trust-project-config, '
  + 'AMICUS_TRUST_PROJECT_CONFIG or "trustProjectConfig" in the amicus config), or your global engine configuration. '
  + 'Remove that entry, or run with --no-trust-project-config when it is the project\'s file. Nothing was launched.';

test('a run with no tree: the exact sentence, naming the run folder', async () => {
  const runDir = path.join(tmp, 'run');
  const o = { councilAgents: buildCouncilAgents({ tools: [] }), seatTools: [], runDir, project: tmp };
  const lister = async () => ([{ name: 'council-seat', mode: 'primary', permission: [DENY, WIDEN] },
    { name: 'council-support', mode: 'primary', permission: [DENY] }]);
  const { error } = await validateSeatToolsAgainstEngine(o, null, { listEngineAgentsFn: lister });
  expect(error.code).toBe('BAD_ARGS');
  expect(error.message).toBe(expected(runDir));
  expect(error.message).not.toContain("tree's");
  expect(error.message).not.toContain('--agent');
});

test('a tree run: the exact sentence, naming the copy', async () => {
  const snap = path.join(tmp, 'snap');
  fs.mkdirSync(snap);
  const o = { councilAgents: buildCouncilAgents({ tools: ['glob', 'grep', 'read'] }), seatTools: ['glob', 'grep', 'read'],
    runDir: path.join(tmp, 'run'), project: path.join(tmp, 'proj'), tree: { dir: snap, source: 'folder' } };
  const lister = async (_s, dir) => ([{ name: 'council-seat', mode: 'primary', permission: [DENY, ...READ_RULES, ...(dir === snap ? [WIDEN] : [])] },
    { name: 'council-support', mode: 'primary', permission: [DENY] }]);
  const { error } = await validateSeatToolsAgainstEngine(o, null, { listEngineToolIdsFn: async () => ['glob', 'grep', 'read'], listEngineAgentsFn: lister });
  expect(error.message).toBe(expected(snap));
});

test('an ask entry, and the support agent, are named the same way; escape sequences are cleaned', () => {
  const m = renderMismatchMessage('external_directory[/x/*]=ask is allowed after the wildcard deny', `/r${String.fromCharCode(27)}[31m`, 'council-support');
  expect(m.startsWith("Error: an opencode.json the engine loaded gives amicus's council-support agent")).toBe(true);
  expect(m).not.toContain(String.fromCharCode(27));
});

test('any other mismatch keeps the general sentence, with the two places named and no "tree\'s"', () => {
  const m = renderMismatchMessage('no wildcard deny', '/r', 'council-seat');
  expect(m.startsWith('Error: the engine rendered the council agents differently from what this run registered (no wildcard deny, directory /r)')).toBe(true);
  expect(m).toContain('--no-trust-project-config');
  expect(m).not.toContain("tree's");
});

// #307 step 4, Task 4: a mismatch of the judge agent names council-judge among the agents a configuration may alter;
// the other two agents' sentences stay as they were (the rows above pin them byte for byte).
describe('the judge agent', () => {
  test('a permission mismatch of council-judge names it in the general sentence', () => {
    const m = renderMismatchMessage('webfetch[*]=allow is allowed after the wildcard deny', '/r', 'council-judge');
    expect(m).toContain('defines council-seat/council-support/council-judge and alters them');
  });
  test('a fields mismatch of council-judge names it too', () => {
    const m = renderMismatchMessage('model is set', '/r', undefined, 'council-judge');
    expect(m).toContain('defines council-seat/council-support/council-judge and alters them');
  });
  test.each([['council-seat'], ['council-support'], [undefined]])('%p keeps the two-agent sentence', (agent) => {
    const m = renderMismatchMessage('no wildcard deny', '/r', agent, agent);
    expect(m).toContain('defines council-seat/council-support and alters them');
    expect(m).not.toContain('council-judge');
  });
  test('an external_directory mismatch of council-judge names the judge as the agent', () => {
    const m = renderMismatchMessage('external_directory[/x/*]=allow is allowed after the wildcard deny', '/r', 'council-judge');
    expect(m.startsWith("Error: an opencode.json the engine loaded gives amicus's council-judge agent")).toBe(true);
  });
});
