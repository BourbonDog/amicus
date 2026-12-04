// tests/utils/engine-path-first.test.js
'use strict';

/** src/utils/engine-path-first.js :: withEngineFirstOnPath, on a plain env object (any platform). */
const path = require('path');
const { withEngineFirstOnPath } = require('../../src/utils/engine-path-first');
const { withProjectConfigFlag } = require('../../src/utils/project-config-trust');
const { withOutputTokenFlag } = require('../../src/utils/engine-output-flag');

const D = path.delimiter;
const ENGINE = path.join(path.sep, 'eng', 'bin', 'opencode');
const found = () => ENGINE;

describe('withEngineFirstOnPath', () => {
  test('during the call the engine folder leads PATH; afterwards PATH is restored; the result is returned', () => {
    const env = { PATH: `A${D}B` };
    let inside;
    expect(withEngineFirstOnPath(() => { inside = env.PATH; return 'ret'; }, { env, findProgram: found })).toBe('ret');
    expect(inside).toBe(`${path.dirname(ENGINE)}${D}A${D}B`);
    expect(env.PATH).toBe(`A${D}B`);
  });

  test('no engine on PATH: PATH is not touched and the call still runs', () => {
    const env = { PATH: `A${D}B` };
    let inside;
    withEngineFirstOnPath(() => { inside = env.PATH; }, { env, findProgram: () => null });
    expect(inside).toBe(`A${D}B`);
    expect(env.PATH).toBe(`A${D}B`);
  });

  test('an absent PATH becomes just the engine folder, with no empty element, and is absent again afterwards', () => {
    const env = {};
    let inside;
    withEngineFirstOnPath(() => { inside = env.PATH; }, { env, findProgram: found });
    expect(inside).toBe(path.dirname(ENGINE));
    expect('PATH' in env).toBe(false);
  });

  test('a call that throws still restores PATH', () => {
    const env = { PATH: 'A' };
    expect(() => withEngineFirstOnPath(() => { throw new Error('boom'); }, { env, findProgram: found })).toThrow('boom');
    expect(env.PATH).toBe('A');
  });

  test('the lookup is asked for opencode, with this env', () => {
    const env = { PATH: 'A' };
    const asked = [];
    withEngineFirstOnPath(() => {}, { env, findProgram: (name, d) => { asked.push([name, d.env === env]); return null; } });
    expect(asked).toEqual([['opencode', true]]);
  });
});

/**
 * startServer nests the three set-around-the-spawn wrappers (src/opencode-client.js :: startServer):
 * withProjectConfigFlag -> withOutputTokenFlag -> withEngineFirstOnPath -> the SDK call. Here the same
 * nesting runs on a plain env object; the variables it touches must be byte-identical afterwards
 * (present or absent, same value) on success, on a throw, and when a second start runs inside the
 * first on the same synchronous stack.
 */
describe('withEngineFirstOnPath composes with the project-config and output-flag wrappers', () => {
  const DISABLE = 'OPENCODE_DISABLE_PROJECT_CONFIG';
  const FLAG = 'OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX';
  const snap = (env) => JSON.stringify(['PATH', DISABLE, FLAG]
    .map((k) => [k, Object.prototype.hasOwnProperty.call(env, k), env[k] === undefined ? null : env[k]]));
  const start = (env, fn) => withProjectConfigFlag(false,
    () => withOutputTokenFlag(40000, () => withEngineFirstOnPath(fn, { env, findProgram: found }), env), env);
  const ENVS = [
    ['PATH set, no project-config variable', () => ({ PATH: `A${D}B` })],
    ['PATH set, an ambient project-config variable', () => ({ PATH: 'A', [DISABLE]: '0' })],
    ['neither variable present', () => ({})],
  ];

  test.each(ENVS)('%s: on success both variables are restored exactly', (_label, make) => {
    const env = make();
    const before = snap(env);
    let inside;
    expect(start(env, () => { inside = { path: env.PATH, disable: env[DISABLE] }; return 'ret'; })).toBe('ret');
    expect(inside.path.split(D)[0]).toBe(path.dirname(ENGINE));
    expect(inside.disable).toBe('1');
    expect(snap(env)).toBe(before);
  });

  test.each(ENVS)('%s: on a throw both variables are restored exactly', (_label, make) => {
    const env = make();
    const before = snap(env);
    expect(() => start(env, () => { throw new Error('spawn refused'); })).toThrow('spawn refused');
    expect(snap(env)).toBe(before);
  });

  test.each(ENVS)('%s: a second start inside the first restores to the first\'s state, then to the original', (_label, make) => {
    const env = make();
    const before = snap(env);
    let outerInside;
    let innerInside;
    let afterInner;
    let afterThrowingInner;
    start(env, () => {
      outerInside = snap(env);
      start(env, () => { innerInside = env.PATH; });
      afterInner = snap(env);
      expect(() => start(env, () => { throw new Error('inner'); })).toThrow('inner');
      afterThrowingInner = snap(env);
    });
    expect(innerInside.split(D).slice(0, 2)).toEqual([path.dirname(ENGINE), path.dirname(ENGINE)]);
    expect(afterInner).toBe(outerInside);
    expect(afterThrowingInner).toBe(outerInside);
    expect(snap(env)).toBe(before);
  });
});
