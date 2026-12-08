// tests/cli-council-run-tree-collision.test.js
'use strict';

/** #307 step 3a, Task 5b fix round 3: an exclude that CONTAINS the source root (the original I-R2 scenario 2). */
const fs = require('fs');
const path = require('path');
const { tempRoot } = require('./helpers/temp-root');

jest.mock('../src/council/run', () => ({ runCouncil: jest.fn() }));
const { runCouncil } = require('../src/council/run');
const { handleCouncilRun } = require('../src/cli-handlers-council-run');

let tmp; let out; let err;
beforeEach(() => {
  tmp = tempRoot('cli-council-collide-');
  fs.writeFileSync(path.join(tmp, 'briefing.md'), 'Review this.');
  fs.mkdirSync(path.join(tmp, 'review', 'material'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'review', 'material', 'a.txt'), 'a');
  out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  err = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  runCouncil.mockReset();
  runCouncil.mockResolvedValue({ exitCode: 0, run: { runId: 'r', status: 'complete', exitCode: 0 } });
});
afterEach(() => { out.mockRestore(); err.mockRestore(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('--tree-from review/material --out-dir review (the run folder is a parent of the material): refused, nothing run', async () => {
  const code = await handleCouncilRun({ _: ['council', 'run'], json: true, cwd: tmp, 'prompt-file': path.join(tmp, 'briefing.md'), models: 'gemini,gpt,qwen',
    'tree-from': 'review/material', 'out-dir': path.join(tmp, 'review') });
  expect(code).toBe(1);
  expect(runCouncil).not.toHaveBeenCalled();
  const m = JSON.parse(out.mock.calls.map((c) => c[0]).join('')).error.message;
  expect(m).toMatch(/^Error: --out-dir names a folder that holds all of what --tree-from would copy/);
});
