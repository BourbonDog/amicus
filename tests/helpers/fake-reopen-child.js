'use strict';
/**
 * Stands in for `bin/amicus.js resume|continue` in tests/mcp-reopen-wait.test.js: a real process that starts no
 * engine. It gets the argv the MCP server built and takes the session over with the product's own functions, in the
 * order resume.js and continue.js use. FAKE_REOPEN selects how it ends:
 *   ok       takes the session over, then completes it with the summary `new answer`
 *   refused  exits 1 before it takes the session over (a held lock, bad arguments); `refused-now` without waiting
 *   killed   takes the session over, then exits without a terminal status
 * Otherwise it does nothing until the file `go` exists in the project, so a test decides when.
 */
const fs = require('fs');
const path = require('path');

const [command, id, ...flags] = process.argv.slice(2);
const flag = (name) => { const f = flags.find((x) => x.startsWith(`--${name}=`)); return f && f.slice(name.length + 3); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const project = flag('cwd');
  const mode = process.env.FAKE_REOPEN;
  if (mode === 'refused-now') { process.exit(1); }
  while (!fs.existsSync(path.join(project, 'go'))) { await sleep(20); }
  if (mode === 'refused') { process.stderr.write('Error: Session already active\n'); process.exit(1); }

  const rec = require('../../src/utils/process-record');
  const taskId = command === 'resume' ? id : flag('task-id');
  const dir = path.join(project, '.claude', 'amicus_sessions', taskId);
  if (command === 'resume') {
    require('../../src/sidecar/resume').updateSessionStatus(dir, 'running');
    rec.recordResume(taskId, project);
  } else {
    require('../../src/sidecar/continue').createContinueSessionMetadata(taskId, project, { model: 'm', briefing: 'b', headless: true }, id);
    rec.recordOwn('session', taskId, project);
  }
  if (mode === 'killed') { process.exit(7); }
  await sleep(200);
  const metaPath = path.join(dir, 'metadata.json');
  fs.writeFileSync(path.join(dir, 'summary.md'), 'new answer');
  const meta = { ...JSON.parse(fs.readFileSync(metaPath, 'utf-8')), status: 'complete', completedAt: new Date().toISOString() };
  require('../../src/utils/atomic-write').writeFileAtomic(metaPath, JSON.stringify(meta));
})();
