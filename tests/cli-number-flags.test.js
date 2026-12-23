'use strict';

/**
 * A number flag that is not a finite number above 0 is refused before any session or model
 * (`--timeout abc` parsed to NaN and passed the old `<= 0` guard; a bare `--timeout` meant 1 minute),
 * a number with other text after it is not read as the number before that text (`1h` was 1 minute),
 * and `--exclude-mcp=name` / `--var=k=v` accumulate into arrays like the space form.
 */

const { parseArgs, validateStartArgs } = require('../src/cli');
const { flagValueError } = require('../src/utils/validators');

const BAD = [['abc'], [], ['0'], ['-5'], ['Infinity'], ['1h'], ['10x'], ['1,000'], [' ']];
/** What the flag needs: half a minute is a timeout, a part of a turn or of a token is not one. */
const NEEDS = { timeout: 'a positive number', 'context-turns': 'a positive whole number', 'context-max-tokens': 'a positive whole number' };
const argvFor = (flag, value) => [`--${flag}`, ...value];
const startArgs = (...extra) => ({ ...parseArgs(['start', '--prompt', 'hi', ...extra]), model: undefined });

describe('start refuses a number flag that is not above 0', () => {
  describe.each(['timeout', 'context-turns', 'context-max-tokens'])('--%s', (flag) => {
    const refused = { valid: false, error: `Error: --${flag} must be ${NEEDS[flag]}` };
    test.each(BAD)('value %j', (...value) => {
      expect(validateStartArgs(startArgs(...argvFor(flag, value)))).toEqual(refused);
    });
    test.each(['', '1h'])('inline value %j', (value) => {
      expect(validateStartArgs(startArgs(`--${flag}=${value}`))).toEqual(refused);
    });
  });

  test('--timeout 0.5 is half a minute', () => {
    const args = startArgs('--timeout', '0.5');
    expect(args.timeout).toBe(0.5);
    expect(flagValueError(args)).toBeNull();
  });

  test.each(['context-turns', 'context-max-tokens'])('--%s 2.5 is refused', (flag) => {
    expect(flagValueError(startArgs(`--${flag}`, '2.5'))).toBe(`Error: --${flag} must be a positive whole number`);
  });

  test.each(['5x', '', '0', '2,50'])('--max-cost=%s is refused, and 2.50 is not', (value) => {
    expect(flagValueError(startArgs(`--max-cost=${value}`))).toBe('Error: --max-cost must be a positive number');
    expect(startArgs('--max-cost', '2.50')['max-cost']).toBe(2.5);
    expect(flagValueError(startArgs('--max-cost', '2.50'))).toBeNull();
  });

  describe('--opencode-port', () => {
    const message = 'Error: --opencode-port must be a whole number from 0 to 65535 (0 picks a free port)';
    test.each([['65536'], ['-1'], ['abc'], [], ['8080.5'], ['80x'], [' ']])('value %j is refused', (...value) => {
      expect(validateStartArgs(startArgs(...argvFor('opencode-port', value)))).toEqual({ valid: false, error: message });
    });
    test('an empty inline value is refused, not read as 0', () => {
      expect(flagValueError(startArgs('--opencode-port='))).toBe(message);
    });
    test.each(['0', '65535'])('%s is accepted', (value) => {
      expect(flagValueError(startArgs('--opencode-port', value))).toBeNull();
    });
  });

  test.each(['timeout', 'context-turns', 'context-max-tokens', 'opencode-port'])('a valid typed --%s passes', (flag) => {
    const args = startArgs(`--${flag}`, '7');
    expect(args[flag]).toBe(7);
    expect(flagValueError(args)).toBeNull();
  });

  test('a numeric string filled by a pack (not typed) is not newly refused', () => {
    const args = startArgs();
    args.timeout = '30';
    args['context-max-tokens'] = '40000';
    expect(flagValueError(args)).toBeNull();
  });

  test.each(['context-turns', 'context-max-tokens'])('a bad --%s filled by a pack is refused: 0 dropped the context, others lifted the limit', (flag) => {
    for (const bad of [0, -1, 2.5, 'many', '', null, true]) {
      expect([bad, flagValueError({ ...startArgs(), [flag]: bad })]).toEqual([bad, `Error: --${flag} must be a positive whole number`]);
    }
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

  test.each([['--exclude-mcp'], ['--exclude-mcp=']])('a nameless %s', async (bad) => {
    const handler = require(modulePath)[fn];
    await expect(handler(parseArgs([...argv, '--json', bad]))).rejects.toThrow('exit:1');
    const doc = JSON.parse(out.mock.calls.map((c) => c[0]).join('').trim());
    expect(doc.error).toMatchObject({ code: 'BAD_ARGS', message: 'Error: --exclude-mcp requires a server name' });
    expect(launch).not.toHaveBeenCalled();
  });

  test.each([['--timeout', 'abc'], ['--timeout', '1h'], ['--timeout'], ['--context-turns', '0']])('%s %s', async (...bad) => {
    const handler = require(modulePath)[fn];
    const args = parseArgs([...argv, '--json', ...bad]);
    await expect(handler(args)).rejects.toThrow('exit:1');
    const doc = JSON.parse(out.mock.calls.map((c) => c[0]).join('').trim());
    expect(doc.error).toMatchObject({ code: 'BAD_ARGS', message: `Error: ${bad[0]} must be ${NEEDS[bad[0].slice(2)]}` });
    expect(launch).not.toHaveBeenCalled();
  });
});

describe('a nameless --exclude-mcp is refused, never dropped or overwriting', () => {
  test.each([
    [['--exclude-mcp']],
    [['--exclude-mcp=']],
    [['--exclude-mcp', '']],
    [['--exclude-mcp', 'a', '--exclude-mcp']],
    [['--exclude-mcp', '--exclude-mcp', 'a']],
    [['--exclude-mcp=a', '--exclude-mcp', '--no-ui']],
  ])('start %j', (extra) => {
    expect(validateStartArgs(startArgs(...extra)))
      .toEqual({ valid: false, error: 'Error: --exclude-mcp requires a server name' });
  });

  test('a named one passes', () => {
    expect(flagValueError(startArgs('--exclude-mcp', 'a'))).toBeNull();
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
