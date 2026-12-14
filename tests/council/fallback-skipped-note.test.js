// tests/council/fallback-skipped-note.test.js
'use strict';
// #307 council r2, fix round 1 (B-I2): a fallback substitute the fan-out did not launch (it could not be routed, or it
// is priced over the cap) leaves `fallbackSkipped` on its leg doc (src/sidecar/fanout-leg-fallback.js). On a council run
// that record becomes one note on the run's degrade channel `fallback-skipped`, raised where every council wave is counted
// (run-budget.js :: addWave), so it reaches run.json and every surface that shows degrade notes, on the CLI and over
// MCP alike. Before, a council leg only wrote it to stderr, which an MCP council child sends to debug.log.
// kind 'info': the leg's own failure keeps its own note (dead-leg, stage2-judge) and its severity; a seat the Stage-1
// retry heals must not be pushed to exit 2 by the explanation of its first death.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runCouncil } = require('../../src/council/run');
const runState = require('../../src/council/run-state');
const fakes = require('./helpers/fake-launchers');

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-skipped-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

const RECORD = (model, reason, more = [], gateway = 'direct') => ({ gateway, candidates: [{ model, skip: 'not-routed', reason }, ...more],
  notice: `the fallback substitute ${model} for leg x was not used: ${model} could not be routed under the run's gateway setting (${gateway})` });
const notesOf = (runDir) => (runState.readRun(runDir).degrades || []).filter((d) => d.channel === 'fallback-skipped');
const deps = (launchers) => ({ launchers, appendRunFn: jest.fn(), statsFn: () => [], installSignalAbortFn: () => () => {} });

describe('a skipped fallback substitute is a council degrade note', () => {
  test('a judge: one info note in run.json naming the judge, the substitute, the gateway and the router\'s reason', async () => {
    const script = fakes.happyScript('abc123');
    const s2 = script['abc123-s2'];
    script['abc123-s2'] = (opts) => {
      const r = s2(opts);
      r.wave.legs[1] = { ...fakes.mkLeg('gpt', '', 'error'), error: 'HTTP 429 Too Many Requests',
        fallbackSkipped: RECORD('openai/gpt-cheap', 'no_key_for_vendor') };
      return r;
    };
    const o = fakes.baseOptions(tmp, { gateway: 'direct' });
    const { run } = await runCouncil(o, deps(fakes.scriptedLaunchers(script)));
    const notes = notesOf(o.runDir);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: 'info', channel: 'fallback-skipped',
      what: 'a fallback substitute for gpt was not used',
      why: "openai/gpt-cheap could not be routed under the run's gateway setting (direct) (the router's reason: no_key_for_vendor)",
      effect: 'no substitute ran for the leg, so it kept its own failure, which the run reports on its own line' });
    expect(notes[0].data).toMatchObject({ gateway: 'direct', candidates: [{ model: 'openai/gpt-cheap', skip: 'not-routed', reason: 'no_key_for_vendor' }], waveId: 'abc123-s2' });
    expect('cap' in notes[0].data).toBe(false);
    // The judge's own death keeps its own note and severity.
    expect((run.degrades || runState.readRun(o.runDir).degrades).some((d) => d.channel === 'stage2-judge')).toBe(true);
  });

  test('a seat: the note is raised for the Stage-1 wave too, with no router reason when there was none', async () => {
    const script = fakes.happyScript('abc123');
    script['abc123-s1'] = (opts) => fakes.okWave(opts.models.map((m) => (m === 'qwen'
      ? { ...fakes.mkLeg(m, '', 'error'), error: 'HTTP 429 Too Many Requests', fallbackSkipped: RECORD('qwen/qwen-cheap', null) }
      : fakes.mkLeg(m, fakes.review(m)))));
    const o = fakes.baseOptions(tmp, { gateway: 'direct' });
    // The dead seat's once-only retry dies again, so the seat stays lost.
    script['abc123-s1r1'] = () => fakes.okWave([{ ...fakes.mkLeg('qwen', '', 'error'), error: 'HTTP 429 Too Many Requests' }]);
    // Two seats reviewed, so two judges adjudicate Reviews A and B.
    script['abc123-s2'] = () => fakes.okWave(['gemini', 'gpt'].map((m) => fakes.mkLeg(m, fakes.judgeOut(['Review A', 'Review B'],
      [{ id: 'A1', verdict: 'agree' }, { id: 'B1', verdict: 'agree' }]))));
    const launchers = fakes.scriptedLaunchers(script);
    const { exitCode, run } = await runCouncil(o, deps(launchers));
    expect(run.error).toBeNull();
    expect(exitCode).toBe(2);   // the lost seat's own dead-leg note degrades the run, not this one
    const notes = notesOf(o.runDir);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: 'info', what: 'a fallback substitute for qwen was not used',
      why: "qwen/qwen-cheap could not be routed under the run's gateway setting (direct)" });
    expect(notes[0].data).toMatchObject({ waveId: 'abc123-s1', candidates: [{ model: 'qwen/qwen-cheap', skip: 'not-routed', reason: null }] });
  });

  // #307 council r3 item 1: an unroutable candidate no longer ends the chain under a gateway setting, so one leg can
  // carry several skipped candidates, and a later one may have run. Still one note per leg.
  test('a seat with two skipped candidates whose next chain entry completed: one note naming both, saying the leg completed', async () => {
    const script = fakes.happyScript('abc123');
    script['abc123-s1'] = (opts) => fakes.okWave(opts.models.map((m) => (m === 'qwen'
      ? { ...fakes.mkLeg('qwen/qwen-c', fakes.review(m)), modelInput: 'qwen', fallback: { from: 'qwen', reason: 'rate-limit', attempts: 1 },
        fallbackSkipped: RECORD('qwen/qwen-a', 'no_key_for_vendor', [{ model: 'qwen/qwen-b', skip: 'not-routed', reason: null }]) }
      : fakes.mkLeg(m, fakes.review(m)))));
    const o = fakes.baseOptions(tmp, { gateway: 'direct' });
    const { exitCode } = await runCouncil(o, deps(fakes.scriptedLaunchers(script)));
    expect(exitCode).toBe(0);
    const notes = notesOf(o.runDir);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: 'info', what: '2 fallback substitutes for qwen were not used',
      why: "qwen/qwen-a, qwen/qwen-b could not be routed under the run's gateway setting (direct) (the router's reasons: qwen/qwen-a: no_key_for_vendor)",
      effect: 'a later chain entry ran in its place, and the leg completed on qwen/qwen-c' });
    expect(notes[0].data.candidates).toEqual([{ model: 'qwen/qwen-a', skip: 'not-routed', reason: 'no_key_for_vendor' }, { model: 'qwen/qwen-b', skip: 'not-routed', reason: null }]);
  });

  test('a seat the Stage-1 retry heals: the note is kept, and the run still exits 0 (the note is info)', async () => {
    const script = fakes.happyScript('abc123');
    script['abc123-s1'] = (opts) => fakes.okWave(opts.models.map((m) => (m === 'qwen'
      ? { ...fakes.mkLeg(m, '', 'error'), error: 'HTTP 429 Too Many Requests', fallbackSkipped: RECORD('qwen/qwen-cheap', 'no_key_for_vendor') }
      : fakes.mkLeg(m, fakes.review(m)))));
    script['abc123-s1r1'] = () => fakes.okWave([fakes.mkLeg('qwen', fakes.review('qwen'))]);
    const o = fakes.baseOptions(tmp, { gateway: 'direct' });
    const { exitCode } = await runCouncil(o, deps(fakes.scriptedLaunchers(script)));
    expect(exitCode).toBe(0);
    expect(notesOf(o.runDir)).toHaveLength(1);
  });

  // #339 follow-up (#307): a substitute priced over the cap is skipped and recorded too, with the cap that applied.
  test('an over-cap skip on a council wave is one info note naming the cap', async () => {
    const X = 'qwen/qwen-pricey';
    const script = fakes.happyScript('abc123');
    script['abc123-s1'] = (opts) => fakes.okWave(opts.models.map((m) => (m === 'qwen'
      ? { ...fakes.mkLeg(m, '', 'error'), error: 'HTTP 429 Too Many Requests', fallbackSkipped: { gateway: 'direct',
        candidates: [{ model: X, skip: 'over-cap', reason: null }], cap: 10, notice: `the fallback substitute ${X} for leg x was not used` } }
      : fakes.mkLeg(m, fakes.review(m)))));
    script['abc123-s1r1'] = () => fakes.okWave([fakes.mkLeg('qwen', fakes.review('qwen'))]);
    const o = fakes.baseOptions(tmp, { gateway: 'direct' });
    await runCouncil(o, deps(fakes.scriptedLaunchers(script)));
    const notes = notesOf(o.runDir);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: 'info', channel: 'fallback-skipped',
      why: `${X} is priced over the cap of $10 per million tokens (maxCostPerMtok)` });
    expect(notes[0].data.cap).toBe(10);
    expect(notes[0].data.candidates).toEqual([{ model: X, skip: 'over-cap', reason: null }]);
  });

  test('an automatic-run skip is noted with automatic routing', async () => {
    const script = fakes.happyScript('abc123');
    script['abc123-s1'] = (opts) => fakes.okWave(opts.models.map((m) => (m === 'qwen'
      ? { ...fakes.mkLeg(m, '', 'error'), error: 'HTTP 429 Too Many Requests', fallbackSkipped: RECORD('qwen/qwen-cheap', 'no_key_for_vendor', [], 'auto') }
      : fakes.mkLeg(m, fakes.review(m)))));
    script['abc123-s1r1'] = () => fakes.okWave([fakes.mkLeg('qwen', fakes.review('qwen'))]);
    const o = fakes.baseOptions(tmp);
    await runCouncil(o, deps(fakes.scriptedLaunchers(script)));
    const notes = notesOf(o.runDir);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: 'info', channel: 'fallback-skipped',
      why: "qwen/qwen-cheap could not be routed with automatic routing (the router's reason: no_key_for_vendor), which ends the leg's substitutions" });
    expect(notes[0].data.gateway).toBe('auto');
  });

  // Review I1: a seat that failed on a capacity signal with fallback on but had no chain at all carries the same record
  // with no candidates and a `noChain` block (src/sidecar/fallback-skipped.js :: noChainRecord). It is one info note on the
  // same channel, whose remedy names the fallbacks.chains keys that would work.
  test('a seat with no fallback chain: one info note saying why, with the keys that would give it one', async () => {
    const id = 'openrouter/qwen/qwen3-coder-next';
    const record = { gateway: 'auto', candidates: [], noChain: { model: id, why: 'its id names no single tier', keys: [id, 'qwen'] },
      notice: `no fallback chain for leg x (${id}, failed on rate-limit): its id names no single tier; set one in fallbacks.chains` };
    const script = fakes.happyScript('abc123');
    script['abc123-s1'] = (opts) => fakes.okWave(opts.models.map((m) => (m === 'qwen'
      ? { ...fakes.mkLeg(m, '', 'error'), error: 'HTTP 429 Too Many Requests', fallbackSkipped: record }
      : fakes.mkLeg(m, fakes.review(m)))));
    script['abc123-s1r1'] = () => fakes.okWave([fakes.mkLeg('qwen', fakes.review('qwen'))]);
    const o = fakes.baseOptions(tmp);
    const { exitCode } = await runCouncil(o, deps(fakes.scriptedLaunchers(script)));
    expect(exitCode).toBe(0); // the retry healed the seat; the note is info
    const notes = notesOf(o.runDir);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: 'info', channel: 'fallback-skipped',
      what: `fallback found no chain for qwen (${id})`, why: 'its id names no single tier',
      effect: 'no substitute ran for the leg, so it kept its own failure, which the run reports on its own line',
      remedy: `set one in fallbacks.chains under "${id}", or under "qwen" for every qwen model without its own key` });
    expect(notes[0].data).toMatchObject({ waveId: 'abc123-s1', gateway: 'auto', candidates: [], noChain: record.noChain });
    expect(require('../../src/utils/degrade').formatDegrade(notes[0])).toBe(`Note: fallback found no chain for qwen (${id}) — its id ` +
      'names no single tier. no substitute ran for the leg, so it kept its own failure, which the run reports on its own line. ' +
      `Try: set one in fallbacks.chains under "${id}", or under "qwen" for every qwen model without its own key.\n`);
  });

  test('a record with no candidates and no noChain block raises no note', async () => {
    const script = fakes.happyScript('abc123');
    script['abc123-s1'] = (opts) => fakes.okWave(opts.models.map((m) => (m === 'qwen'
      ? { ...fakes.mkLeg(m, '', 'error'), error: 'HTTP 429 Too Many Requests', fallbackSkipped: { gateway: 'auto', candidates: [], notice: 'x' } }
      : fakes.mkLeg(m, fakes.review(m)))));
    script['abc123-s1r1'] = () => fakes.okWave([fakes.mkLeg('qwen', fakes.review('qwen'))]);
    const o = fakes.baseOptions(tmp);
    await runCouncil(o, deps(fakes.scriptedLaunchers(script)));
    expect(notesOf(o.runDir)).toHaveLength(0);
  });

  test('a wave with no such leg raises no note', async () => {
    const o = fakes.baseOptions(tmp);
    await runCouncil(o, deps(fakes.scriptedLaunchers(fakes.happyScript('abc123'))));
    expect(notesOf(o.runDir)).toHaveLength(0);
  });
});
