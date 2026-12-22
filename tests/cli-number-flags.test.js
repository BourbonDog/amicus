'use strict';

/**
 * A number flag that is not a finite number above 0 is refused before any session or model
 * (`--timeout abc` parsed to NaN and passed the old `<= 0` guard; a bare `--timeout` meant 1 minute),
 * and `--exclude-mcp=name` / `--var=k=v` accumulate into arrays like the space form.
 */

const { parseArgs, validateStartArgs } = require('../src/cli');

const BAD = [['abc'], [], ['0'], ['-5'], ['Infinity']];
const argvFor = (flag, value) => [`--${flag}`, ...value];
const startArgs = (...extra) => ({ ...parseArgs(['start', '--prompt', 'hi', ...extra]), model: undefined });

describe('start refuses a number flag that is not above 0', () => {
  describe.each(['timeout', 'context-turns', 'context-max-tokens', 'opencode-port'])('--%s', (flag) => {
    test.each(BAD)('value %j', (...value) => {
      const res = validateStartArgs(startArgs(...argvFor(flag, value)));
      expect(res).toEqual({ valid: false, error: `Error: --${flag} must be a positive number` });
    });
  });

  test('a numeric string filled by a pack (not typed) is not newly refused', () => {
    const args = startArgs();
    args.timeout = '30';
    args['context-max-tokens'] = 0;
    expect(validateStartArgs(args).error || '').not.toMatch(/positive number/);
  });

  test('a non-numeric timeout filled by a pack is refused', () => {
    const args = startArgs();
    args.timeout = 'abc';
    expect(validateStartArgs(args).error).toBe('Error: --timeout must be a positive number');
  });
});

describe.each([
  ['fanout', '../src/cli-handlers-fanout', 'handleFanout', ['fanout', '--models', 'a,b', '--prompt', 'p']],
  ['resume', '../src/cli-handlers-resume-continue', 'handleResume', ['resume', 'task1', '--no-ui']],
  ['continue', '../src/cli-handlers-resume-continue', 'handleContinue', ['continue', 'task1', '--prompt', 'p', '--no-ui']],
])('%s refuses a bad number flag before launching', (name, modulePath, fn, argv) => {
  let launch, out;
  beforeEach(() => {
    jest.resetModules();
    launch = jest.fn(async () => ({ exitCode: 0 }));
    jest.doMock('../src/index', () => ({ resumeAmicus: launch, continueAmicus: launch }));
    jest.doMock('../src/sidecar/fanout', () => ({ runFanout: launch, parseModelsList: (s) => String(s).split(',') }));
    out = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    jest.spyOn(process, 'exit').mockImplementation((c) => { throw new Error(`exit:${c}`); });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.dontMock('../src/index');
    jest.dontMock('../src/sidecar/fanout');
  });

  test.each([['--timeout', 'abc'], ['--timeout'], ['--context-turns', '0']])('%s %s', async (...bad) => {
    const handler = require(modulePath)[fn];
    const args = parseArgs([...argv, '--json', ...bad]);
    await expect(handler(args)).rejects.toThrow('exit:1');
    const doc = JSON.parse(out.mock.calls.map((c) => c[0]).join('').trim());
    expect(doc.error).toMatchObject({ code: 'BAD_ARGS', message: `Error: ${bad[0]} must be a positive number` });
    expect(launch).not.toHaveBeenCalled();
  });
});

describe.each(['exclude-mcp', 'var'])('--%s=value', (flag) => {
  test('one inline value is an array', () => {
    expect(parseArgs(['start', `--${flag}=a`])[flag]).toEqual(['a']);
  });

  test('repeated and mixed forms accumulate in order', () => {
    const args = parseArgs(['start', `--${flag}=a`, `--${flag}`, 'b', `--${flag}=c=d`]);
    expect(args[flag]).toEqual(['a', 'b', 'c=d']);
  });
});
