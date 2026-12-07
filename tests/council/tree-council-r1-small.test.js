// tests/council/tree-council-r1-small.test.js
'use strict';

/**
 * #307 step 3a, council round 1, the small confirmed findings.
 * - C5: an ignored run.json beside a listed RUN.JSON is still probed (tree-records-git.js). Named mutant
 *   CASEHIDESPROBE (fold both sides to lower case again): the first row reddens. Driven through the `locate` seam,
 *   so the two names are two files on every platform (a case-insensitive volume cannot hold both).
 * - D5: TOOL_SEAT_CAUTION needs a boundary after `kimi`. Named mutant KIMIPREFIX: the kimiko row reddens.
 * - D6: the tool-output refusal names the glob this run registered by key, not by position (run-seat-tools.js).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tree-r1-small-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

describe('C5: case and the ignored-record probe', () => {
  const { findRecords } = require('../../src/council/tree-records-git');
  const RUN = JSON.stringify({ schemaVersion: 2, type: 'council-run', runId: 'abc', status: 'complete', stages: [] });

  test('a listed d/RUN.JSON (ordinary data) does not hide an ignored d/run.json that is an amicus record', async () => {
    const files = { 'd/RUN.JSON': '{"a":1}', 'd/run.json': RUN, 'd/other.txt': 'neighbour' };
    const where = {};
    Object.entries(files).forEach(([rel, body], i) => { where[rel] = path.join(tmp, `f${i}`); fs.writeFileSync(where[rel], body); });
    const listed = [{ path: 'd/RUN.JSON' }, { path: 'd/other.txt' }]; // git lists these; the record is ignored
    const found = await findRecords({ root: tmp, listed, commit: null, locate: (rel) => where[rel] || null, deps: {} });
    expect([...found.recordDirs]).toEqual(['d']);
  });

  test('an exactly listed run.json is not probed a second time', async () => {
    const p = path.join(tmp, 'r');
    fs.writeFileSync(p, RUN);
    const asked = [];
    const found = await findRecords({ root: tmp, listed: [{ path: 'd/run.json' }], commit: null, locate: (rel) => { asked.push(rel); return rel === 'd/run.json' ? p : null; }, deps: {} });
    expect([...found.recordDirs]).toEqual(['d']);
    expect(asked.filter((r) => r === 'd/run.json')).toHaveLength(1); // the read only, no probe
  });
});

describe('D5: the kimi caution', () => {
  const { TOOL_SEAT_CAUTION } = require('../../src/council/tree-text');
  const hit = (id) => TOOL_SEAT_CAUTION.some((re) => re.test(id));
  test.each(['kimi', 'KIMI', 'kimi-k2', 'moonshotai/kimi-k2.6', 'openrouter/moonshotai/kimi-k2-thinking', 'x-kimi'])('%s is cautioned', (id) => { expect(hit(id)).toBe(true); });
  test.each(['kimiko', 'kimi2', 'akimi', 'kimikaze/x', 'gpt'])('%s is not', (id) => { expect(hit(id)).toBe(false); });
});

describe('D6: the registered tool-output glob is found by key', () => {
  const { validateSeatToolsAgainstEngine } = require('../../src/council/run-seat-tools');
  const { buildCouncilAgents } = require('../../src/council/seat-tools');
  const { engineToolOutputGlob } = require('../../src/council/tool-output-glob');
  test('with the glob registered BEFORE the * key, the refusal still names the glob', async () => {
    const env = { XDG_DATA_HOME: path.join(tmp, 'amicus-data') };
    const agents = buildCouncilAgents({ tools: [], env });
    for (const name of Object.keys(agents)) { // the same rules, the other key order
      const ed = agents[name].permission.external_directory;
      const glob = Object.keys(ed).find((k) => k !== '*');
      agents[name].permission.external_directory = { [glob]: ed[glob], '*': ed['*'] };
    }
    const base = [
      { permission: '*', pattern: '*', action: 'deny' },
      { permission: 'external_directory', pattern: '*', action: 'deny' },
    ];
    const allowed = path.join(tmp, 'engine-data', 'opencode', 'tool-output', '*');
    const extra = [{ permission: 'external_directory', pattern: allowed, action: 'allow' }];
    const lister = async () => ([
      { name: 'council-seat', mode: 'primary', permission: [...base, ...extra] },
      { name: 'council-support', mode: 'primary', permission: [...base, ...extra] },
    ]);
    const o = { councilAgents: agents, seatTools: [], runDir: path.join(tmp, 'run'), project: tmp };
    const { error } = await validateSeatToolsAgainstEngine(o, null, { listEngineAgentsFn: lister });
    expect(error.message).toContain(`amicus denied the folder pattern ${engineToolOutputGlob(env)}`);
  });
});
