/**
 * #267 — the session-title probe's pure half: request attribution and the verdict.
 *
 * scripts/probe-session-title.js drives the engine; everything here is a pure
 * function of what its capture server saw, so tests/probe-session-title-judge.test.js
 * pins every case without an engine.
 *
 * ATTRIBUTION (B-CL-32). Each session's prompt carries a unique marker,
 * `ping probe-267-<arm>-<i>`, and a chat request belongs to the session whose
 * marker appears in its USER messages, whenever it arrives. A request with no
 * known marker falls back to the session whose window (start to return) it
 * arrived in (`by: 'window'`), and one that arrived between windows stays
 * unattributed (`owner: null`) but still counts in phase A if it came before the
 * control phase. Before this, ownership was the time window alone: a leg slower
 * than the fixed 30 s wait left its session with 0 requests and landed in the next
 * session's window as a second one, a false FAIL (seen on CI, 2026-12-06).
 *
 * VERDICT, in order (a "side" request goes to a model other than the leg's):
 *   - the engine never started (`engineStart.ok === false`; every session skipped):
 *           TIMEOUT when the start timed out (the SDK's start timeout or the run
 *           deadline, engineStartTimedOut), FAIL for anything else (the engine
 *           exited, its URL did not parse, the spawn failed) — worded as an engine
 *           failure, never as a count mismatch or a leak;
 *   - FAIL  any side request in phase A, any phase-A request with no owner, or an
 *           amicus session with a side request or more than one leg request:
 *           evidence of a leak, so it holds even when the control is blind and
 *           even when a session timed out;
 *   - TIMEOUT a session sent no leg request within its own deadline, or the run
 *           deadline passed during it (`deadline: 'session'|'run'`, worded
 *           apart), or the run deadline cut a session's settle after its leg came
 *           (`settleCut`: never fully observed, so never PASS); the probe stops
 *           there and the later sessions are skipped;
 *   - KILLED is never returned here: a SIGTERMed probe writes it to a partial
 *           digest without consulting the judge (exit 143);
 *   - FAIL  an amicus session that threw or did not send exactly one request, or
 *           a phase-A count that differs from the number of amicus sessions;
 *   - BLIND an untitled session showed no side request or no leg request: the
 *           probe can no longer see the request it exists to count;
 *   - PASS  otherwise.
 */

'use strict';

const MODEL = 'qwen/qwen3.8-27b'; // a real CI bench id (.github/amicus-ci-aliases.json)
const MARKER_PREFIX = 'probe-267-';
const MARKER_RE = /probe-267-([a-z]+(?:-[a-z]+)*-\d+)/g;

/** @returns {string} the prompt text for one session; its marker is `probe-267-<key>` */
function promptFor(key) {
  return `ping ${MARKER_PREFIX}${key}`;
}

/** @returns {string} every message of `role` in a chat-completions body, as text, joined */
function roleText(body, role) {
  return ((body && body.messages) || []).filter((m) => m && m.role === role).map((m) => {
    if (typeof m.content === 'string') { return m.content; }
    if (Array.isArray(m.content)) { return m.content.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('\n'); }
    return JSON.stringify(m.content);
  }).join('\n');
}

/** @returns {string|null} the first marker in `text` that names a known session key */
function findMarker(text, keys) {
  for (const m of String(text || '').matchAll(MARKER_RE)) {
    if (keys.has(m[1])) { return m[1]; }
  }
  return null;
}

/**
 * One captured chat request, reduced to what the digest records (never the body).
 * @param {object} body the parsed chat-completions body
 * @param {Set<string>} keys every planned session key
 * @returns {{model: string|null, maxTokens: number|null, systemHead: string, titlePrompt: boolean,
 *   marker: string|null, markerOutsideUser: string|null}}
 */
function describeRequest(body, keys) {
  const b = body && typeof body === 'object' ? body : {};
  const system = roleText(b, 'system');
  const marker = findMarker(roleText(b, 'user'), keys);
  return {
    model: b.model || null,
    maxTokens: b.max_tokens ?? b.max_completion_tokens ?? null,
    systemHead: system.slice(0, 60),
    titlePrompt: /You are a title generator/.test(system), // recorded, never judged
    marker,
    // evidence only: a marker found elsewhere in the body (e.g. a system message) is NOT used
    markerOutsideUser: marker ? null : findMarker(JSON.stringify(b), keys),
  };
}

/** @returns {string} the arm a session key belongs to (`amicus-unscoped-1` -> `amicus-unscoped`) */
function armOf(key) {
  return key.replace(/-\d+$/, '');
}

/**
 * THE one ownership rule: the runner's wait condition (isLegOf) and assemble both use it.
 * @param {{marker: string|null, window: string|null}} r a recorded request
 * @param {Set<string>} keys every planned session key
 * @returns {{owner: string|null, by: 'marker'|'window'|null}}
 */
function ownerOf(r, keys) {
  if (r.marker && keys.has(r.marker)) { return { owner: r.marker, by: 'marker' }; }
  return r.window ? { owner: r.window, by: 'window' } : { owner: null, by: null };
}

/** @returns {boolean} true when `r` is session `key`'s own leg request */
function isLegOf(r, key, keys) {
  return r.model === MODEL && ownerOf(r, keys).owner === key;
}

/**
 * Give every captured request an owner and build each session's request list.
 * @param {{at: number, window: string|null, marker: string|null}[]} seen requests in arrival order;
 *   `window` is the session current when it arrived
 * @param {{key: string, startAt: number, endAt?: number}[]} metas every planned session, in run order
 * @param {number|null} phaseBStart when the control arm started (null: it never did)
 * @returns {{sessions: object[], phaseA: object[], requests: object[]}}
 */
function assemble(seen, metas, phaseBStart) {
  const byKey = new Map(metas.map((m) => [m.key, { ...m, requests: [] }]));
  const keys = new Set(byKey.keys());
  const requests = seen.map((r) => {
    const { owner, by } = ownerOf(r, keys);
    const s = owner ? byKey.get(owner) : null;
    const rec = { ...r, owner, by,
      late: Boolean(s && s.endAt !== undefined && s.endAt !== null && r.at > s.endAt) };
    if (s) { s.requests.push(rec); }
    return rec;
  });
  const phaseA = requests.filter((r) => (r.owner ? armOf(r.owner) !== 'untitled'
    : (phaseBStart === null || phaseBStart === undefined || r.at < phaseBStart)));
  return { sessions: [...byKey.values()], phaseA, requests };
}

/**
 * The verdict, from the assembled sessions.
 * @param {{amicus: object[], untitled: object[], phaseA: object[], deadlineMs?: number, runDeadlineMs?: number,
 *   engineStart?: {ok: boolean, ms?: number, error?: string}}} r
 *   sessions are `{key?, requests, threw?, timedOut?, deadline?: 'session'|'run', skipped?}`
 * @returns {{verdict: 'PASS'|'FAIL'|'BLIND'|'TIMEOUT', why: string}}
 */
function judge({ amicus, untitled, phaseA, deadlineMs, runDeadlineMs, engineStart }) {
  if (engineStart && engineStart.ok === false) {
    return engineVerdict(engineStart, [...amicus, ...untitled].filter((s) => s.skipped).length);
  }
  const isSide = (q) => q.model !== MODEL;
  const legs = (s) => s.requests.filter((q) => !isSide(q));
  const name = (s, i) => s.key || `#${i + 1}`;
  const stray = phaseA.filter(isSide);
  const leaky = amicus.filter((s) => s.requests.some(isSide) || legs(s).length > 1);
  const orphan = phaseA.filter((q) => q.owner === null);
  if (stray.length > 0 || leaky.length > 0 || orphan.length > 0) {
    return { verdict: 'FAIL', why: `${leaky.length} of ${amicus.length} amicus sessions sent a request besides their one leg; `
      + `phase A saw ${phaseA.length} requests, ${stray.length} to another model, ${orphan.length} unattributed` };
  }
  const all = [...amicus, ...untitled];
  const slow = all.filter((s) => s.timedOut);
  if (slow.length > 0) {
    const skipped = all.filter((s) => s.skipped).length;
    const s = (ms, fallback) => (ms ? `${Math.round(ms / 1000)} s` : fallback);
    const late = slow.filter((x) => !x.settleCut && legs(x).length > 0).map((x) => x.key).filter(Boolean);
    const cut = slow.filter((x) => x.settleCut);
    const run = slow.filter((x) => x.deadline === 'run' && !x.settleCut);
    const own = slow.filter((x) => x.deadline !== 'run');
    const parts = [
      ...(own.length ? [`session ${own.map(name).join(', ')} sent no request to the leg's model within ${s(deadlineMs, 'its deadline')}`] : []),
      ...(run.length ? [`run deadline of ${s(runDeadlineMs, 'the run')} reached during session ${run.map(name).join(', ')}`] : []),
      ...(cut.length ? [`run deadline of ${s(runDeadlineMs, 'the run')} reached during session ${cut.map((x, i) => `${name(x, i)}'s`).join(', ')} settle`] : []),
    ];
    return { verdict: 'TIMEOUT', why: parts.join('; ')
      + (late.length ? ` (${late.join(', ')}: arrived after the deadline)` : '')
      + (skipped ? `; ${skipped} later sessions were not run` : '') };
  }
  const bad = amicus.filter((s) => s.threw || s.requests.length !== 1);
  if (bad.length > 0 || phaseA.length !== amicus.length) {
    return { verdict: 'FAIL', why: `${bad.length} of ${amicus.length} amicus sessions did not send exactly one request to the leg's model; `
      + `phase A saw ${phaseA.length} requests, ${stray.length} to another model` };
  }
  const blind = untitled.filter((s) => s.threw || !s.requests.some(isSide) || !s.requests.some((q) => !isSide(q)));
  if (untitled.length === 0 || blind.length > 0) {
    return { verdict: 'BLIND', why: `${blind.length} of ${untitled.length} untitled sessions sent no request to another model — the probe cannot see what it counts` };
  }
  const flat = all.flatMap((s) => s.requests);
  const byWindow = flat.filter((q) => q.by === 'window').length;
  const late = flat.filter((q) => q.late).length;
  return { verdict: 'PASS', why: `${untitled.length} of ${untitled.length} untitled sessions sent a request to another model; `
    + `${amicus.length} amicus sessions sent ${phaseA.length} requests, all to the leg's model`
    + (byWindow || late ? ` (${byWindow} attributed by time window, ${late} after their session returned)` : '') };
}

/** @returns {boolean} true when an engine-start error is a timeout (the SDK's own, or the probe's run deadline) */
function engineStartTimedOut(error) {
  return /Timeout waiting for server to start|run deadline reached/.test(String(error || ''));
}

/** @returns {{verdict: 'TIMEOUT'|'FAIL', why: string}} the verdict for an engine that never started */
function engineVerdict(engineStart, skipped) {
  const text = String(engineStart.error || 'unknown error').replace(/\s+/g, ' ').trim();
  const reason = text.length > 160 ? `${text.slice(0, 160)}…` : text;
  const tail = `; ${skipped} sessions were not run`;
  if (engineStartTimedOut(engineStart.error)) {
    const secs = Math.round((engineStart.ms || 0) / 100) / 10;
    return { verdict: 'TIMEOUT', why: `the engine did not start within ${secs} s: ${reason}${tail}` };
  }
  return { verdict: 'FAIL', why: `the engine did not start: ${reason}${tail}` };
}

/** @returns {number} the process exit code for a verdict; anything unknown fails */
function exitCode(verdict) {
  return { PASS: 0, FAIL: 1, BLIND: 2, TIMEOUT: 3, KILLED: 143 }[verdict] ?? 1;
}

module.exports = { MODEL, MARKER_PREFIX, promptFor, describeRequest, findMarker, armOf, ownerOf, isLegOf, assemble,
  engineStartTimedOut, judge, exitCode };
