'use strict';
/**
 * scripts/probe-sandbox.js :: runOuterBounded, the opt-in bounded outer (B-CL-32).
 *
 * runOuter (every probe but probe-session-title.js) spawns the inner synchronously
 * with no timeout, exactly as before. runOuterBounded runs the inner asynchronously:
 * SIGTERM at innerTimeoutMs (so the inner can write its partial digest), SIGKILL
 * after graceMs if it is still alive (a child that ignores SIGTERM, or whose event
 * loop is blocked), then removes the sandbox. The "inner" here is a stand-in script,
 * not an engine. The SIGTERM-ignoring case is skipped on Windows, where a kill is
 * always TerminateProcess and a child cannot ignore it.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runOuter, runOuterBounded } = require('../scripts/probe-sandbox');

function standIn(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-outer-test-'));
  const file = path.join(dir, 'inner.js');
  fs.writeFileSync(file, `const fs = require('fs');\nfs.writeFileSync(${JSON.stringify(path.join(dir, 'home.txt'))}, process.env.HOME);\n${body}\n`);
  return { dir, file, home: () => fs.readFileSync(path.join(dir, 'home.txt'), 'utf8') };
}

describe('probe-sandbox runOuterBounded', () => {
  let stderr;
  beforeEach(() => { stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true); });
  afterEach(() => { stderr.mockRestore(); });
  const said = () => stderr.mock.calls.map((c) => String(c[0])).join('');

  it('SIGTERMs a hung inner run, returns 1 and removes the sandbox home', async () => {
    const s = standIn('setTimeout(() => {}, 60000);');
    try {
      const started = Date.now();
      expect(await runOuterBounded(s.file, [], path.join(s.dir, 'out.json'), { innerTimeoutMs: 1500, graceMs: 3000 })).toBe(1);
      expect(Date.now() - started).toBeLessThan(4000); // SIGTERM was enough: no grace spent
      expect(fs.existsSync(s.home())).toBe(false);
      expect(said()).toMatch(/inner run stopped after 1500 ms \(SIGTERM\)/);
    } finally { fs.rmSync(s.dir, { recursive: true, force: true }); }
  }, 30000);

  (process.platform === 'win32' ? it.skip : it)('SIGKILLs an inner that ignores SIGTERM after the grace (POSIX only)', async () => {
    const s = standIn("process.on('SIGTERM', () => {});\nsetInterval(() => {}, 1000);");
    try {
      const started = Date.now();
      expect(await runOuterBounded(s.file, [], path.join(s.dir, 'out.json'), { innerTimeoutMs: 1000, graceMs: 1500 })).toBe(1);
      expect(Date.now() - started).toBeGreaterThanOrEqual(2400);
      expect(Date.now() - started).toBeLessThan(10000);
      expect(fs.existsSync(s.home())).toBe(false);
      expect(said()).toMatch(/inner run stopped after 1000 ms \(SIGKILL after a 1500 ms grace\)/);
    } finally { fs.rmSync(s.dir, { recursive: true, force: true }); }
  }, 30000);

  it('passes a finished inner run\'s exit code through and removes the sandbox', async () => {
    const s = standIn('process.exit(3);');
    try {
      expect(await runOuterBounded(s.file, [], path.join(s.dir, 'out.json'), { innerTimeoutMs: 20000, graceMs: 1000 })).toBe(3);
      expect(fs.existsSync(s.home())).toBe(false);
    } finally { fs.rmSync(s.dir, { recursive: true, force: true }); }
  }, 30000);
});

describe('probe-sandbox runOuter (unchanged, every other probe)', () => {
  it('is synchronous and passes the inner exit code through', () => {
    const s = standIn('process.exit(3);');
    try {
      expect(runOuter(s.file, [], path.join(s.dir, 'out.json'))).toBe(3);
      expect(fs.existsSync(s.home())).toBe(false);
    } finally { fs.rmSync(s.dir, { recursive: true, force: true }); }
  }, 30000);
});
