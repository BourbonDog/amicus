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

  it('records the flag for this process from the parsed value', () => {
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

  it('an engine command with nothing to ignore but a malformed opt-in writes the problem line and marks it surfaced', () => {
    const repo = gitDir('proj');
    const lines = [];
    T.setTrustProblemSurfaced(false);
    C.applyCliTrust({ _: ['start'], cwd: repo }, (l) => lines.push(l), { ...deps(), env: { AMICUS_TRUST_PROJECT_CONFIG: 'yes' } });
    expect(lines).toEqual([`${T.formatIgnoredNotice({ kinds: [], problem: T.PROBLEMS.envValue })}\n`]);
    expect(T.getTrustProblemSurfaced()).toBe(true);
    T.setTrustProblemSurfaced(false);
  });

  it('a write that throws does not throw out of applyCliTrust', () => {
    const repo = gitDir('proj');
    fs.writeFileSync(path.join(repo, 'opencode.json'), '{}');
    expect(() => C.applyCliTrust({ _: ['start'], cwd: repo }, () => { throw new Error('EPIPE'); }, deps())).not.toThrow();
  });
});
describe('the --trust-project-config value', () => {
  const deps = () => ({ env: {}, configPath: absentCfg(), home: tmp });
  const flagged = (v) => ({ _: ['start'], 'trust-project-config': v });

  it.each([[true], ['true'], ['1']])('%j trusts', (v) => {
    C.applyCliTrust(flagged(v), () => {}, deps());
    expect(T.getCliTrustFlag()).toBe(true);
    expect(C.trustFlagUsageError(flagged(v))).toBeNull();
  });

  it.each([['false'], ['0']])('%j does not trust and is not an error', (v) => {
    T.setCliTrustFlag(true);
    C.applyCliTrust(flagged(v), () => {}, deps());
    expect(T.getCliTrustFlag()).toBe(false);
    expect(C.trustFlagUsageError(flagged(v))).toBeNull();
  });

  it.each([['True'], ['TRUE'], [' 1'], ['1 '], ['yes'], [''], ['2'], [42], [{}], [false]])(
    '%j is a named usage error, does not trust, and is not echoed', (v) => {
      T.setCliTrustFlag(true);
      C.applyCliTrust(flagged(v), () => {}, deps());
      expect(T.getCliTrustFlag()).toBe(false);
      const err = C.trustFlagUsageError(flagged(v));
      expect(err).toEqual({
        code: 'BAD_ARGS',
        message: 'Error: --trust-project-config takes no value, or one of true, 1, false, 0',
        hint: null,
      });
    });

  it('absent: no error', () => {
    expect(C.trustFlagUsageError({ _: ['start'] })).toBeNull();
  });
});

describe('which commands start an engine', () => {
  const deps = () => ({ env: {}, configPath: absentCfg(), home: tmp });
  const LIVE = { check: true, live: true };

  it.each([
    [{ _: ['start'] }, true], [{ _: ['continue'] }, true], [{ _: ['resume'] }, true], [{ _: ['fanout'] }, true],
    [{ _: ['council', 'run'] }, true], [{ _: ['models'], ...LIVE }, true],
    [{ _: ['models'] }, false], [{ _: ['models'], check: true }, false], [{ _: ['models'], live: true }, false],
    [{ _: ['models'], ...LIVE, refresh: true }, false],
    [{ _: ['council', 'tally'] }, false], [{ _: ['list'] }, false], [{ _: ['mcp'] }, false], [{ _: ['setup'] }, false],
  ])('%j -> %s', (args, expected) => {
    expect(C.startsEngine(args)).toBe(expected);
  });

  it('the models live probe gets the notice like any other engine-starting command', () => {
    const repo = gitDir('proj');
    fs.writeFileSync(path.join(repo, 'opencode.json'), '{}');
    const lines = [];
    C.applyCliTrust({ _: ['models'], ...LIVE, cwd: repo }, (l) => lines.push(l), deps());
    expect(lines).toEqual([`${T.formatIgnoredNotice({ kinds: ['opencode.json'] })}\n`]);
  });

  it.each([
    [{ _: ['list'] }], [{ _: ['council', 'tally'] }], [{ _: ['models'] }], [{ _: ['models'], live: true }],
    [{ _: ['mcp'] }], [{ _: ['setup'] }], [{ _: ['read'] }],
  ])('%j with the flag is a named usage error, whatever its value', (args) => {
    for (const v of [true, 'true', '1', 'false', '0']) {
      expect(C.trustFlagUsageError({ ...args, 'trust-project-config': v })).toEqual({
        code: 'BAD_ARGS',
        message: 'Error: --trust-project-config applies only to commands that start the engine: '
          + 'start, continue, resume, fanout, council run, models --check --live',
        hint: null,
      });
    }
  });

  it('an engine-starting command with the flag is not an error', () => {
    expect(C.trustFlagUsageError({ _: ['models'], ...LIVE, 'trust-project-config': true })).toBeNull();
    expect(C.trustFlagUsageError({ _: ['council', 'run'], 'trust-project-config': '0' })).toBeNull();
  });
});
