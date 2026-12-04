'use strict';
/**
 * The council-run WRITERS obey the resolver's rule (src/utils/fence-resolver.js, contract point 4) for
 * the files they write into a run dir, observed on a REAL tree with every filesystem call watched
 * (tests/helpers/hostile-tree.js :: defineFenceObservation, tests/helpers/fs-decoy-spy.js): a link at
 * briefing.md, run.json, report.html, chair-output.md or a review file is never written through, and
 * the decoy behind it is left as it was.
 *
 * Entry points: the MCP `amicus_council_run` door into an existing out-dir (it writes briefing.md and
 * run.json; council/run-dir-guard.js checks the folder first), the run record a council run seeds
 * (council/run-state.js :: initCouncilRun, the CLI's check before its first write), the verdict files
 * (council/run-verdict-files.js), the review files (council/run-launch.js :: materializeReviews) and the
 * MCP `amicus_verdict` report. Nothing is launched: the MCP door's spawn seam records nothing and opens
 * no window. A FILE link needs symlink privilege on Windows; where it cannot be made those rows are
 * listed as skipped by name, and tests/council/run-dir-writers.test.js covers the same names with a
 * model filesystem on every platform.
 */
const fs = require('fs');
const path = require('path');
const { defineFenceObservation } = require('./helpers/hostile-tree');

const src = (m) => require(path.join('..', 'src', m));
const RUN = (p) => path.join(p, 'council-r1');
const RECORD = {
  schemaVersion: 2, type: 'council-tally',
  meta: { runId: 'r1', runType: 'headless', date: 'd', chair: 'deepseek', models: ['gemini', 'gpt'], claudeInCouncil: false },
  findings: [], rankings: [], streetCred: [], runStats: [], tierCounts: { Confirmed: 0, Contested: 0, Singleton: 0, Disputed: 0 }, judged: true,
};

/** The MCP door into the seeded run's folder, emptied of its run record first (an existing out-dir with no run in it). */
function mcpCouncilRun(project, root) {
  fs.rmSync(path.join(RUN(project), 'run.json'), { force: true });
  const briefingFile = path.join(root, 'brief-in.md');
  fs.writeFileSync(briefingFile, 'Review this.');
  return src('mcp-council-run').handleCouncilRunTool({ briefingFile, models: ['gemini', 'gpt', 'qwen'], outDir: 'council-r1' }, project, {
    spawnFn: () => undefined, clientName: 'claude-code',
    autoOpen: { decide: () => ({ open: false, reason: 'test' }), launch: () => ({ launched: false }) },
  });
}

const seed = (p) => ({ runDir: RUN(p), runId: 'r1', project: p, models: ['a'], chair: 'a', critic: null, lenses: [], template: null });

defineFenceObservation('observe-writers-', [
  ['MCP amicus_council_run into an existing out-dir', ['briefing.md', 'briefing.md (a directory link)'], mcpCouncilRun, 'reported'],
  ['council run: the run record seeded into an existing out-dir (initCouncilRun)', ['run.json', 'run.json (a directory link)'],
    (p) => src('council/run-state').initCouncilRun(seed(p)), 'refused'],
  ['council run: the verdict files (report.html, chair-output.md)',
    ['report.html', 'report.html (a directory link)', 'chair-output.md', 'chair-output.md (a directory link)'],
    (p) => src('council/run-verdict-files').writeVerdictFiles({ runDir: RUN(p), record: RECORD, overallVerdict: null, chairText: 'the chair', critic: null, deadWaves: [] }),
    'refused'],
  ['council run: a review file', ['review-a.md', 'review-a.md (a directory link)'],
    (p) => src('council/run-launch').materializeReviews(RUN(p), [{ status: 'complete', summary: 'a review', model: 'a' }], null), 'refused'],
  ['MCP amicus_verdict render into an existing out-dir', ['report.html', 'report.html (a directory link)'],
    (p) => src('mcp-server').handlers.amicus_verdict({ record: RECORD, decisions: [], render: true, outDir: 'council-r1' }, p), 'reported'],
]);
