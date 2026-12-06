'use strict';
/**
 * scripts/probe-sandbox.js :: runOuter's opt-in inner timeout (B-CL-32 review wave).
 *
 * Without it, a caller's spawn timeout SIGTERMs only the outer wrapper: the inner
 * probe (and its engine) survives, the sandbox home stays, and the orphan keeps
 * writing to an inherited log. With `innerTimeoutMs` the inner is killed by its
 * direct parent, which then removes the sandbox. Omitted, nothing changes for the
 * other probes. The "inner" here is a stand-in script, not an engine.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runOuter } = require('../scripts/probe-sandbox');

function standIn(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-outer-test-'));
  const file = path.join(dir, 'inner.js');
  fs.writeFileSync(file, `const fs = require('fs');\nfs.writeFileSync(${JSON.stringify(path.join(dir, 'home.txt'))}, process.env.HOME);\n${body}\n`);
  return { dir, file, home: () => fs.readFileSync(path.join(dir, 'home.txt'), 'utf8') };
}

describe('probe-sandbox runOuter innerTimeoutMs', () => {
  let stderr;
  beforeEach(() => { stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true); });
  afterEach(() => { stderr.mockRestore(); });

  it('kills a hung inner run, returns 1 and removes the sandbox home', () => {
    const s = standIn('setTimeout(() => {}, 60000);');
    try {
      const started = Date.now();
      expect(runOuter(s.file, [], path.join(s.dir, 'out.json'), { innerTimeoutMs: 1500 })).toBe(1);
      expect(Date.now() - started).toBeLessThan(20000);
      expect(fs.existsSync(s.home())).toBe(false);
      expect(stderr.mock.calls.map((c) => String(c[0])).join('')).toMatch(/inner run killed after 1500 ms/);
    } finally { fs.rmSync(s.dir, { recursive: true, force: true }); }
  }, 30000);

  it('without the option behaves as before: the inner exit code passes through', () => {
    const s = standIn('process.exit(3);');
    try {
      expect(runOuter(s.file, [], path.join(s.dir, 'out.json'))).toBe(3);
      expect(fs.existsSync(s.home())).toBe(false);
    } finally { fs.rmSync(s.dir, { recursive: true, force: true }); }
  }, 30000);
});
