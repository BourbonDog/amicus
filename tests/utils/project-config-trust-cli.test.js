'use strict';

/**
 * src/utils/project-config-trust-cli.js: the CLI side of project-level engine configuration
 * trust (which commands start an engine, recording the flag, the one notice line). Fixture
 * projects hold only `{}` files and empty directories.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const T = require('../../src/utils/project-config-trust');
const C = require('../../src/utils/project-config-trust-cli');

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pctc-'));
  T.setCliTrustFlag(false);
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  T.setCliTrustFlag(false);
});

const absentCfg = () => path.join(tmp, 'absent-config.json');
const gitDir = (...parts) => {
  const d = path.join(tmp, ...parts);
  fs.mkdirSync(d, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: d });
  return d;
};

describe('applyCliTrust', () => {
  const deps = () => ({ env: {}, configPath: absentCfg(), home: tmp });

  it('`mcp` never records the flag', () => {
    expect(C.applyCliTrust({ _: ['mcp'], 'trust-project-config': true }, () => {}, deps())).toBeNull();
    expect(T.getCliTrustFlag()).toBe(false);
  });

  it('records the flag only when it is boolean true', () => {
    C.applyCliTrust({ _: ['list'], 'trust-project-config': true }, () => {}, deps());
    expect(T.getCliTrustFlag()).toBe(true);
    C.applyCliTrust({ _: ['list'], 'trust-project-config': 'false' }, () => {}, deps());
    expect(T.getCliTrustFlag()).toBe(false);
  });

  it.each([['start'], ['continue'], ['resume'], ['fanout'], ['council', 'run']])(
    '%s writes exactly one notice line for an untrusted project with configuration', (...command) => {
      const repo = gitDir('proj');
      fs.mkdirSync(path.join(repo, '.opencode'));
      const lines = [];
      C.applyCliTrust({ _: command, cwd: repo }, (l) => lines.push(l), deps());
      expect(lines).toEqual([`${T.formatIgnoredNotice({ kinds: ['.opencode/'] })}\n`]);
    });

  it.each([['council', 'tally'], ['models'], ['list']])('%s writes nothing', (...command) => {
    const repo = gitDir('proj');
    fs.mkdirSync(path.join(repo, '.opencode'));
    const lines = [];
    C.applyCliTrust({ _: command, cwd: repo }, (l) => lines.push(l), deps());
    expect(lines).toEqual([]);
  });

  it('a write that throws does not throw out of applyCliTrust', () => {
    const repo = gitDir('proj');
    fs.writeFileSync(path.join(repo, 'opencode.json'), '{}');
    expect(() => C.applyCliTrust({ _: ['start'], cwd: repo }, () => { throw new Error('EPIPE'); }, deps())).not.toThrow();
  });
});
