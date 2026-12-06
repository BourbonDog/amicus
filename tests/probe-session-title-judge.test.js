'use strict';
/**
 * #267 — council #294 round 2: the session-title probe's verdict, pinned without an engine.
 *
 * scripts/probe-session-title.js runs the real engine (keyless; CI's canary,
 * tests/probe-session-title-canary.integration.test.js). Attribution and the verdict
 * are pure functions of what the capture server saw (scripts/probe-session-title-judge.js),
 * so the cases the council raised are pinned here directly:
 *   A1/C1  an amicus session whose one request is NOT the leg's own fails
 *   B2/D5  a side request that lands after every session window still fails
 *   D1/B1  the control is judged by model, never by the title prompt's wording
 *   D7     an unknown verdict never exits 0
 * and the B-CL-32 cases: requests are attributed by the marker in the session's
 * prompt, so a slow leg counts as its own session's late request (the CI false FAIL
 * was that leg landing in the next session's window), a session with no leg by its
 * deadline is TIMEOUT, not a count mismatch, and an unmarked request still counts.
 */
const J = require('../scripts/probe-session-title-judge');

const { judge, exitCode, MODEL, assemble, describeRequest, promptFor } = J;
const leg = { model: MODEL, systemHead: 'You are opencode, an interactive CLI' };
const side = { model: 'google/gemini-3.6-flash', systemHead: 'You are a title generator. You outpu' };
const session = (...requests) => ({ requests });

function run({ amicus = [session(leg), session(leg)], untitled = [session(side, leg), session(side, leg)], phaseA } = {}) {
  return judge({ amicus, untitled, phaseA: phaseA || amicus.flatMap((s) => s.requests) });
}

describe('probe-session-title judge (#267)', () => {
  it('passes when every amicus request goes to the leg model and the control shows its side request', () => {
    expect(run().verdict).toBe('PASS');
  });

  it('fails an amicus session whose single request is a side request, not the leg (A1/C1)', () => {
    const amicus = [session(side), session(leg)];
    expect(run({ amicus }).verdict).toBe('FAIL');
  });

  it('fails a side request that arrives outside every amicus session window (B2/D5)', () => {
    const amicus = [session(leg), session(leg)];
    expect(run({ amicus, phaseA: [leg, leg, side] }).verdict).toBe('FAIL');
  });

  it('fails an amicus session that sent two requests', () => {
    const amicus = [session(leg, leg), session(leg)];
    expect(run({ amicus }).verdict).toBe('FAIL');
  });

  it('fails an amicus session that sent no request and did not time out (e.g. it threw)', () => {
    const amicus = [{ requests: [], threw: 'boom' }, session(leg)];
    expect(run({ amicus }).verdict).toBe('FAIL');
  });

  it('is BLIND when an untitled session shows no side request (the control lost sight of it)', () => {
    const untitled = [session(side, leg), session(leg)];
    expect(run({ untitled }).verdict).toBe('BLIND');
  });

  it('judges the control by model, so a reworded title prompt still passes (D1/B1)', () => {
    const reworded = { model: 'google/gemini-3.6-flash', systemHead: 'Summarise this thread in five words' };
    expect(run({ untitled: [session(reworded, leg), session(reworded, leg)] }).verdict).toBe('PASS');
  });

  it('lets a leak FAIL even when the control is blind: a side request in the amicus phase is evidence', () => {
    const amicus = [session(side, leg), session(leg)];
    expect(run({ amicus, untitled: [session(leg), session(leg)] }).verdict).toBe('FAIL');
  });

  it('maps an unknown verdict to a failing exit code (D7)', () => {
    expect(exitCode('PASS')).toBe(0);
    expect(exitCode('FAIL')).toBe(1);
    expect(exitCode('BLIND')).toBe(2);
    expect(exitCode('TIMEOUT')).toBe(3);
    expect(exitCode('SOMETHING_ELSE')).toBe(1);
  });
});

// ---- B-CL-32: attribution by marker -------------------------------------------------

const KEYS = ['amicus-0', 'amicus-1', 'amicus-unscoped-0', 'amicus-unscoped-1', 'untitled-0', 'untitled-1'];
const body = (model, user, system = 'You are opencode') => ({ model, messages: [
  { role: 'system', content: system }, { role: 'user', content: [{ type: 'text', text: user }] }] });
const req = (at, window, b) => ({ at, window, ...describeRequest(b, new Set(KEYS)) });
const legOf = (key, at, window = key) => req(at, window, body(MODEL, promptFor(key)));
const titleOf = (key, at, window = key, user = promptFor(key)) =>
  req(at, window, body('google/gemini-3.6-flash', user, 'You are a title generator.'));

/** Six back-to-back sessions, 10 s apart, each returning at +9 s; the control starts at 40. */
const META = KEYS.map((key, i) => ({ key, startAt: i * 10 + (i >= 4 ? 5 : 0), endAt: i * 10 + 9 + (i >= 4 ? 5 : 0) }));
const PHASE_B = 45;

function verdictOf(seen, metas = META, phaseB = PHASE_B) {
  const { sessions, phaseA } = assemble(seen, metas, phaseB);
  const arm = (a) => sessions.filter((s) => J.armOf(s.key) === a);
  return { ...judge({ amicus: [...arm('amicus'), ...arm('amicus-unscoped')], untitled: arm('untitled'), phaseA, deadlineMs: 120000 }), sessions, phaseA };
}

const healthy = () => [legOf('amicus-0', 1), legOf('amicus-1', 11), legOf('amicus-unscoped-0', 21), legOf('amicus-unscoped-1', 31),
  titleOf('untitled-0', 45.5), legOf('untitled-0', 46), titleOf('untitled-1', 55.5), legOf('untitled-1', 56)];

describe('probe-session-title attribution (B-CL-32)', () => {
  it('reads the marker from user messages only, recording one found elsewhere as evidence', () => {
    expect(describeRequest(body(MODEL, promptFor('amicus-1')), new Set(KEYS)).marker).toBe('amicus-1');
    const sys = describeRequest(body(MODEL, 'hello', `context ${promptFor('amicus-1')}`), new Set(KEYS));
    expect(sys.marker).toBeNull();
    expect(sys.markerOutsideUser).toBe('amicus-1');
    // `amicus-unscoped-0` must not be read as `amicus-0`, and an unknown key is no marker
    expect(describeRequest(body(MODEL, promptFor('amicus-unscoped-0')), new Set(KEYS)).marker).toBe('amicus-unscoped-0');
    expect(describeRequest(body(MODEL, promptFor('amicus-9')), new Set(KEYS)).marker).toBeNull();
  });

  it('passes a healthy run with every request attributed by marker', () => {
    const r = verdictOf(healthy());
    expect(r.verdict).toBe('PASS');
    expect(r.sessions.flatMap((s) => s.requests).every((q) => q.by === 'marker')).toBe(true);
  });

  it('counts a late leg as its own session\'s late request, never as a second request of the next (the CI false FAIL)', () => {
    // amicus-0's leg arrives at 12 s, after amicus-0 returned and inside amicus-1's window
    const seen = healthy().map((q) => (q.marker === 'amicus-0' ? legOf('amicus-0', 12, 'amicus-1') : q));
    const r = verdictOf(seen);
    expect(r.verdict).toBe('PASS');
    const a0 = r.sessions.find((s) => s.key === 'amicus-0');
    const a1 = r.sessions.find((s) => s.key === 'amicus-1');
    expect(a0.requests).toHaveLength(1);
    expect(a0.requests[0]).toMatchObject({ by: 'marker', late: true });
    expect(a1.requests).toHaveLength(1);
    expect(r.why).toMatch(/1 after their session returned/);
  });

  it('reports a session whose leg never arrived as TIMEOUT, naming it, not as a count mismatch', () => {
    const seen = healthy().filter((q) => J.armOf(q.marker || '') !== 'untitled' && q.marker !== 'amicus-unscoped-1');
    const metas = META.map((m) => (m.key === 'amicus-unscoped-1' ? { ...m, timedOut: true }
      : (J.armOf(m.key) === 'untitled' ? { key: m.key, skipped: true } : m)));
    const r = verdictOf(seen, metas, null);
    expect(r.verdict).toBe('TIMEOUT');
    expect(r.why).toBe("session amicus-unscoped-1 sent no request to the leg's model within 120 s; 2 later sessions were not run");
    expect(exitCode(r.verdict)).toBe(3);
  });

  it('still FAILs a leak in a run where a later session timed out: leak evidence comes first', () => {
    const seen = [...healthy().filter((q) => J.armOf(q.marker || '') !== 'untitled'), titleOf('amicus-1', 10.5)];
    const metas = META.map((m) => (J.armOf(m.key) === 'untitled' ? { ...m, timedOut: m.key === 'untitled-0', skipped: m.key === 'untitled-1' } : m));
    expect(verdictOf(seen, metas).verdict).toBe('FAIL');
  });

  it('attributes a title request that carries no marker to the session window it arrived in, so the control still sees it', () => {
    const seen = healthy().map((q) => (q.titlePrompt ? titleOf(q.marker, q.at, q.marker, 'no marker here') : q));
    const r = verdictOf(seen);
    expect(r.verdict).toBe('PASS');
    expect(r.why).toMatch(/2 attributed by time window/);
  });

  it('FAILs an unmarked side request in an amicus window, and one that arrives between windows in phase A', () => {
    const inWindow = [...healthy(), titleOf('amicus-1', 11.5, 'amicus-1', 'no marker')];
    expect(verdictOf(inWindow).verdict).toBe('FAIL');
    const between = [...healthy(), titleOf('amicus-1', 39.5, null, 'no marker')];
    const r = verdictOf(between);
    expect(r.verdict).toBe('FAIL');
    expect(r.phaseA.some((q) => q.owner === null)).toBe(true);
  });

  it('is BLIND when the control\'s title request is gone (marker attribution does not weaken BLIND)', () => {
    const seen = healthy().filter((q) => !(q.titlePrompt && q.marker === 'untitled-1'));
    expect(verdictOf(seen).verdict).toBe('BLIND');
  });

  it('keeps a marked untitled request out of phase A even when it arrives late', () => {
    const seen = healthy().map((q) => (q.marker === 'untitled-0' && !q.titlePrompt ? legOf('untitled-0', 56.2, 'untitled-1') : q));
    const r = verdictOf(seen);
    expect(r.verdict).toBe('PASS');
    expect(r.phaseA).toHaveLength(4);
  });
});

// ---- review wave on 1a4b8d2a: one owner rule, run deadline, unattributed leak precedence ----

describe('probe-session-title ownerOf: the one rule the runner waits on and the judge counts by', () => {
  const keys = new Set(KEYS);
  it('prefers a known marker over the window, falls back to the window, else no owner', () => {
    expect(J.ownerOf({ marker: 'amicus-0', window: 'amicus-1' }, keys)).toEqual({ owner: 'amicus-0', by: 'marker' });
    expect(J.ownerOf({ marker: null, window: 'amicus-1' }, keys)).toEqual({ owner: 'amicus-1', by: 'window' });
    expect(J.ownerOf({ marker: 'amicus-9', window: 'amicus-1' }, keys)).toEqual({ owner: 'amicus-1', by: 'window' });
    expect(J.ownerOf({ marker: null, window: null }, keys)).toEqual({ owner: null, by: null });
  });

  it('isLegOf is true only for a leg-model request owned by that session', () => {
    expect(J.isLegOf(legOf('amicus-0', 12, 'amicus-1'), 'amicus-0', keys)).toBe(true);
    expect(J.isLegOf(legOf('amicus-0', 12, 'amicus-1'), 'amicus-1', keys)).toBe(false);
    expect(J.isLegOf(titleOf('amicus-0', 1), 'amicus-0', keys)).toBe(false);
  });
});

describe('probe-session-title run deadline and leak precedence', () => {
  const runTimedOut = () => META.map((m) => (m.key === 'amicus-unscoped-0' ? { ...m, timedOut: true, deadline: 'run' }
    : (['amicus-unscoped-1', 'untitled-0', 'untitled-1'].includes(m.key) ? { key: m.key, skipped: true } : m)));

  it('reports the run deadline distinctly from a session deadline', () => {
    const seen = healthy().filter((q) => ['amicus-0', 'amicus-1'].includes(q.marker));
    const { sessions, phaseA } = assemble(seen, runTimedOut(), null);
    const arm = (a) => sessions.filter((s) => J.armOf(s.key) === a);
    const r = judge({ amicus: [...arm('amicus'), ...arm('amicus-unscoped')], untitled: arm('untitled'), phaseA,
      deadlineMs: 120000, runDeadlineMs: 300000 });
    expect(r.verdict).toBe('TIMEOUT');
    expect(r.why).toBe('run deadline of 300 s reached during session amicus-unscoped-0; 3 later sessions were not run');
  });

  it('FAILs an unattributed phase-A request even when a session also timed out (leak beats TIMEOUT)', () => {
    const seen = [...healthy().filter((q) => ['amicus-0', 'amicus-1'].includes(q.marker)), legOf('amicus-1', 19.5, null)];
    // an unmarked leg-model request between windows: no owner, so it is extra, not amicus-1's
    seen[seen.length - 1] = { ...seen[seen.length - 1], marker: null };
    const { sessions, phaseA } = assemble(seen, runTimedOut(), null);
    const arm = (a) => sessions.filter((s) => J.armOf(s.key) === a);
    const r = judge({ amicus: [...arm('amicus'), ...arm('amicus-unscoped')], untitled: arm('untitled'), phaseA, deadlineMs: 120000 });
    expect(r.verdict).toBe('FAIL');
    expect(r.why).toMatch(/1 unattributed/);
  });
});

// ---- re-review on 1ba3b855: an engine that never started is its own verdict ----

describe('probe-session-title engine start', () => {
  const skippedAll = () => {
    const { sessions, phaseA } = assemble([], META.map((m) => ({ key: m.key, skipped: true })), null);
    const arm = (a) => sessions.filter((s) => J.armOf(s.key) === a);
    return { amicus: [...arm('amicus'), ...arm('amicus-unscoped')], untitled: arm('untitled'), phaseA };
  };

  it('is TIMEOUT when the engine start timed out (the SDK start timeout or the run deadline)', () => {
    const sdk = judge({ ...skippedAll(), engineStart: { ok: false, ms: 60012, error: 'Timeout waiting for server to start after 60000ms' } });
    expect(sdk).toEqual({ verdict: 'TIMEOUT', why: 'the engine did not start within 60 s: Timeout waiting for server to start after 60000ms; 6 sessions were not run' });
    const run = judge({ ...skippedAll(), engineStart: { ok: false, ms: 500, error: 'run deadline reached' } });
    expect(run.verdict).toBe('TIMEOUT');
    expect(run.why).toMatch(/^the engine did not start within 0\.5 s: run deadline reached/);
  });

  it('is FAIL, not a count mismatch or a leak, when the engine exited or could not start, with a bounded one-line reason', () => {
    const long = `Server exited with code 1\nServer output: ${'x'.repeat(500)}`;
    const r = judge({ ...skippedAll(), engineStart: { ok: false, ms: 900, error: long } });
    expect(r.verdict).toBe('FAIL');
    expect(r.why).toMatch(/^the engine did not start: Server exited with code 1 Server output: x+…; 6 sessions were not run$/);
    expect(r.why.length).toBeLessThan(260);
    expect(exitCode(r.verdict)).toBe(1);
  });

  it('classifies start errors with one shared rule', () => {
    expect(J.engineStartTimedOut('Timeout waiting for server to start after 60000ms')).toBe(true);
    expect(J.engineStartTimedOut('run deadline reached')).toBe(true);
    expect(J.engineStartTimedOut('Server exited with code 1')).toBe(false);
  });

  it('judges normally when the engine started', () => {
    expect(verdictOf(healthy()).verdict).toBe('PASS');
    const { sessions, phaseA } = assemble(healthy(), META, PHASE_B);
    const arm = (a) => sessions.filter((s) => J.armOf(s.key) === a);
    expect(judge({ amicus: [...arm('amicus'), ...arm('amicus-unscoped')], untitled: arm('untitled'), phaseA, engineStart: { ok: true, ms: 1500 } }).verdict).toBe('PASS');
  });
});

// ---- council round on PR #314: a settle cut short by the run deadline is never a PASS ----

describe('probe-session-title settle cut by the run deadline', () => {
  const judgeWith = (seen, metas) => {
    const { sessions, phaseA } = assemble(seen, metas, PHASE_B);
    const arm = (a) => sessions.filter((s) => J.armOf(s.key) === a);
    return judge({ amicus: [...arm('amicus'), ...arm('amicus-unscoped')], untitled: arm('untitled'), phaseA,
      deadlineMs: 120000, runDeadlineMs: 300000 });
  };
  const cut = (key) => META.map((m) => (m.key === key ? { ...m, timedOut: true, deadline: 'run', settleCut: true } : m));

  it('is TIMEOUT, not PASS, when the final untitled session\'s settle was cut (the full observation window never ran)', () => {
    const r = judgeWith(healthy(), cut('untitled-1'));
    expect(r.verdict).toBe('TIMEOUT');
    expect(r.why).toBe("run deadline of 300 s reached during session untitled-1's settle");
  });

  it('is TIMEOUT when an amicus session\'s settle was cut, naming later sessions as not run', () => {
    const seen = healthy().filter((q) => ['amicus-0', 'amicus-1'].includes(q.marker));
    const metas = cut('amicus-1').map((m) => (META.findIndex((x) => x.key === m.key) > 1 ? { key: m.key, skipped: true } : m));
    const r = judgeWith(seen, metas);
    expect(r.verdict).toBe('TIMEOUT');
    expect(r.why).toBe("run deadline of 300 s reached during session amicus-1's settle; 4 later sessions were not run");
  });

  it('still FAILs leak evidence already seen in a session whose settle was cut', () => {
    expect(judgeWith([...healthy(), titleOf('amicus-1', 11.5)], cut('untitled-1')).verdict).toBe('FAIL');
  });

  it('maps a killed run to a failing exit code', () => {
    expect(exitCode('KILLED')).toBe(143);
  });
});
