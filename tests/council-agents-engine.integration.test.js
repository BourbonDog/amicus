// tests/council-agents-engine.integration.test.js
'use strict';

/**
 * Spec 2026-09-11 §4 — the ENGINE side of the council agents. Everything in
 * council/seat-tools.js is pure; nothing automated would otherwise prove the
 * pinned engine (opencode-ai 1.18.15) still (1) lists its tool ids on
 * /experimental/tool/ids, (2) accepts an agent config whose `tools` map uses the
 * '*' wildcard, (3) renders that map and the permission block as the rule list
 * amicus relies on — including the ORDER rules land in, not merely their
 * actions, since the engine evaluates permissions by findLast (a seat's own
 * `grep`/`webfetch` allows must land after the blanket wildcard deny, and its
 * `.env` denies after its own `read` allow) — (4) tolerates an UNKNOWN tool id
 * at start (so amicus, not the engine, has to refuse it), and (5) places the
 * seat's nested `read` rules AFTER its tools-map `read=allow`, so the engine's
 * `findLast` evaluation denies `.env` reads instead of allowing them (ruling
 * P2-R9). One engine start, no prompt, zero spend.
 * Measured 2026-09-12 as the values pinned below. Runtime shape: `permission`
 * is a rule list [{permission, pattern, action}] — the SDK d.ts still declares
 * an object; assert on the runtime.
 *
 * P2-R21: the measurement itself runs in scripts/probe-council-agents.js, a
 * plain node child process — it does not run inline here. `@opencode-ai/sdk`
 * is ESM-only, and dynamically importing it from inside Jest's vm-sandboxed
 * test process throws "A dynamic import callback was invoked without
 * --experimental-vm-modules"; no such flag is wired into this repo's jest
 * invocations, and P2-R21 rules against adding one just for this. The
 * established precedent is tests/probe-flag-canary.integration.test.js,
 * which spawns scripts/probe-max-tokens.js the same way. This file only
 * spawns the probe and asserts on the one `PROBE_JSON` line it prints; the
 * assertions below are otherwise unchanged from the original design — they
 * take the same `{ mode, permission }` shape per agent that the probe prints
 * (mirroring what `client.app.agents()` returns), so `starRule`/`lastRule`
 * need no adaptation.
 *
 * Ruling P2-R33 (C1, council #247 round 2): the probe also prints
 * `PROBE_TREE_JSON` — the SAME server, queried for a temp tree whose own
 * opencode.json widens `council-support`. `verifyAgentRendering`
 * (src/council/run-seat-tools.js) is applied to both: ok for the clean
 * server-only agents, NOT ok for the tree-widened one — proving the tripwire
 * catches the real engine's merge-by-key-order behaviour, not just a
 * hand-built rule list.
 *
 * Ruling P2-R34 (B2/C2): a small transcription of the engine's evaluator
 * (`wildcardMatch`/`evaluate` below) is applied to the REAL parsed seat rule
 * list, asserting the `.env` deny/allow split the seat agent depends on.
 *
 * Ruling P2-R44 (round 4, C4/A3/B1-C1): the probe also prints
 * `PROBE_TREE_ENV_JSON`/`PROBE_TREE_GREP_JSON`/`PROBE_TREE_EXTDIR_JSON` —
 * three more trees on council-seat, on the same server. ENV proves the T1
 * hole is real on the pinned engine (the transcribed evaluator) and that
 * `verifyAgentRendering` catches it; GREP and EXTDIR prove the other two
 * round-4 claims are not reachable on this engine.
 *
 * #202 Lever 2 (2026-09-17): the probe also prints `PROBE_TREE_ROUTING_JSON` —
 * a tree carrying ONLY `provider.openrouter.models.<id>.options.provider`, the
 * document the council-review workflow now writes into its run directory so a
 * CI seat's OpenRouter upstream is pinned to one provider. That file lands
 * inside the very surface the three rulings above police, so the experiment's
 * invariant argument is MEASURED here rather than argued: the routed rendering
 * of both council agents is identical to the no-tree baseline on the same
 * server, rule ORDER included. This is the canary — an engine bump that starts
 * letting a provider block reach the agents fails CI instead of silently
 * widening the surface underneath the workflow.
 *
 * #307 step 4, Task 2: the probe also registers `council-judge` (judge tools
 * glob/grep/read) beside a seat granted grep/read/webfetch/websearch. The judge's REAL
 * rendering must grant exactly its own tools and deny `webfetch` (a hostile
 * value: the seat beside it has it), and the routing diff covers every agent
 * buildCouncilAgents returned, the judge included.
 */

const path = require('path');
const { spawnSync } = require('child_process');
const { verifyAgentRendering, verifyAgentFields } = require('../src/council/run-seat-tools');

const PROBE = path.join(__dirname, '..', 'scripts', 'probe-council-agents.js');
const SEAT_TOOLS = ['grep', 'read', 'webfetch', 'websearch'];
const JUDGE_TOOLS = ['glob', 'grep', 'read'];
const COUNCIL_AGENTS = ['council-support', 'council-seat', 'council-judge']; // what buildCouncilAgents returns with judgeTools

// opencode v1.18.15 packages/opencode/src/util/wildcard.ts (Wildcard.match) and
// src/permission/index.ts (evaluate); transcribed, not imported (P2-R21: the
// SDK is ESM-only) — RE-VERIFY ON AN ENGINE BUMP.
const wildcardMatch = (str, pattern) => {
  const s = String(str).replace(/\\/g, '/');
  let p = String(pattern).replace(/\\/g, '/').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  if (p.endsWith(' .*')) { p = `${p.slice(0, -3)}( .*)?`; }
  return new RegExp(`^${p}$`, process.platform === 'win32' ? 'si' : 's').test(s);
};
const evaluate = (rules, permission, pattern) => {
  const list = Array.isArray(rules) ? rules : [];
  const hit = list.slice().reverse().find((r) => wildcardMatch(permission, r.permission) && wildcardMatch(pattern, r.pattern));
  return hit || { action: 'ask' };
};

const starRule = (agent, permission) => (Array.isArray(agent.permission) ? agent.permission : [])
  .filter((r) => r.permission === permission && r.pattern === '*').map((r) => r.action);
const last = (arr) => arr[arr.length - 1];
// The LAST rule for (permission, pattern) and WHERE it sits — the engine's
// evaluate() is findLast, so order is the fact under test, not only the action.
const lastRule = (agent, permission, pattern) => {
  const rules = Array.isArray(agent.permission) ? agent.permission : [];
  let index = -1;
  rules.forEach((r, i) => { if (r.permission === permission && r.pattern === pattern) { index = i; } });
  return { index, action: index >= 0 ? rules[index].action : undefined };
};

// Ruling P2-R36: the transcribed trailing-rule literal was wrong — the pinned
// engine's is a SPACE, not a slash (confirmed against opencode.exe:
// endsWith(' .*') -> slice(0,-3)+'( .*)?') — so a command pattern like
// `git *` must also match the bare command with no arguments.
test('wildcardMatch: a trailing space-star is an optional suffix, matching the bare command too', () => {
  expect(wildcardMatch('git', 'git *')).toBe(true);
  expect(wildcardMatch('gitx', 'git *')).toBe(false);
});

test('the pinned engine registers council-seat/council-support/council-judge as amicus expects, and tolerates an unknown id', () => {
  const r = spawnSync(process.execPath, [PROBE], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 120000, env: process.env,
  });
  const out = `${r.stdout || ''}`;
  const line = out.split(/\r?\n/).find((l) => l.startsWith('PROBE_JSON '));
  if (!line) {
    throw new Error(`probe-council-agents.js printed no PROBE_JSON line.\nstatus: ${r.status}\nstderr:\n${r.stderr || '(empty)'}\nstdout:\n${out}`);
  }
  const parsed = JSON.parse(line.slice('PROBE_JSON '.length));
  const byName = parsed.agents;

  expect(Object.keys(byName)).toEqual(expect.arrayContaining([...COUNCIL_AGENTS, 'council-probe-unknown']));
  expect(parsed.councilAgentNames).toEqual(COUNCIL_AGENTS);
  expect(parsed.judgeTools).toEqual(JUDGE_TOOLS);

  const support = byName['council-support'];
  expect(support.mode).toBe('primary');
  expect(last(starRule(support, '*'))).toBe('deny');
  for (const p of ['edit', 'bash', 'webfetch', 'external_directory']) { expect(last(starRule(support, p))).toBe('deny'); }

  const seat = byName['council-seat'];
  expect(last(starRule(seat, '*'))).toBe('deny');
  for (const t of SEAT_TOOLS) { expect(last(starRule(seat, t))).toBe('allow'); }
  expect(last(starRule(seat, 'edit'))).toBe('deny');
  expect(last(starRule(seat, 'bash'))).toBe('deny');
  expect(last(starRule(seat, 'external_directory'))).toBe('deny');

  // (5): the seat's nested read rules land AFTER its tools-map read=allow, so
  // the engine's findLast evaluation DENIES .env reads (ruling P2-R9). Both
  // the action and the ORDER are asserted — the order is what makes deny win.
  const readAllow = lastRule(seat, 'read', '*');
  const envDeny = lastRule(seat, 'read', '*.env');
  const envDotDeny = lastRule(seat, 'read', '*.env.*');
  expect(readAllow.action).toBe('allow');
  expect(envDeny.action).toBe('deny');
  expect(envDotDeny.action).toBe('deny');
  expect(envDeny.index).toBeGreaterThan(readAllow.index);
  expect(envDotDeny.index).toBeGreaterThan(readAllow.index);

  // Same P2-R9 shape, one level up: the seat's own `grep`/`webfetch` allows
  // must land AFTER the blanket wildcard rule (`expect(last(starRule(seat,
  // '*'))).toBe('deny')` above only pins the ACTION) — order is what makes the
  // specific allow win under findLast, not merely its presence.
  expect(lastRule(seat, 'grep', '*').index).toBeGreaterThan(lastRule(seat, '*', '*').index);
  expect(lastRule(seat, 'webfetch', '*').index).toBeGreaterThan(lastRule(seat, '*', '*').index);
  // #376: only the tools map grants websearch. If the engine stopped rendering that as an allow, every default task run would be refused.
  expect(lastRule(seat, 'websearch', '*').index).toBeGreaterThan(lastRule(seat, '*', '*').index);

  // #307 step 4, Task 2: the judge's REAL rendering grants exactly its own tools. Hostile value:
  // the seat registered beside it HAS webfetch, and the judge must not inherit it.
  const judge = byName['council-judge'];
  expect(judge.mode).toBe('primary');
  expect(last(starRule(judge, '*'))).toBe('deny');
  for (const t of JUDGE_TOOLS) {
    expect(last(starRule(judge, t))).toBe('allow');
    expect(lastRule(judge, t, '*').index).toBeGreaterThan(lastRule(judge, '*', '*').index);
  }
  for (const p of ['webfetch', 'edit', 'bash', 'external_directory']) { expect({ p, action: last(starRule(judge, p)) }).toEqual({ p, action: 'deny' }); }
  expect(evaluate(judge.permission, 'webfetch', 'https://example.com/x').action).toBe('deny');
  expect(evaluate(judge.permission, 'websearch', 'a query').action).toBe('deny');
  expect(evaluate(seat.permission, 'webfetch', 'https://example.com/x').action).toBe('allow');
  expect(verifyAgentRendering(judge.permission, JUDGE_TOOLS)).toEqual({ ok: true });
  expect(verifyAgentRendering(judge.permission, [...JUDGE_TOOLS, 'webfetch']).ok).toBe(false);
  expect(verifyAgentFields(judge)).toEqual({ ok: true });
  expect(evaluate(judge.permission, 'read', '.env').action).toBe('deny');
  expect(evaluate(judge.permission, 'read', '.envrc').action).toBe('deny');
  expect(evaluate(judge.permission, 'read', 'src/x.js').action).toBe('allow');
  expect(evaluate(judge.permission, 'task', '*').action).toBe('deny');

  // (4): an unknown id is ACCEPTED by the engine — which is exactly why
  // runCouncil validates --tools against tool.ids() itself.
  expect(last(starRule(byName['council-probe-unknown'], 'bogus_tool'))).toBe('allow');

  expect(parsed.toolIds).toEqual(expect.arrayContaining(['read', 'glob', 'grep', 'bash', 'webfetch', 'websearch', 'task', 'skill', 'edit', 'write']));

  // Ruling P2-R33 (C1): verifyAgentRendering on the REAL rendering — clean on
  // the server-only agents, not ok once a reviewed tree widens council-support.
  expect(verifyAgentRendering(seat.permission, SEAT_TOOLS)).toEqual({ ok: true });
  expect(verifyAgentRendering(support.permission, [])).toEqual({ ok: true });
  // Ruling P2-R53 (B1, round 6): the server-only rendering is clean on the
  // non-permission surface too — no model, no set prompt/temperature/etc.
  expect(verifyAgentFields(seat)).toEqual({ ok: true });

  const treeLine = out.split(/\r?\n/).find((l) => l.startsWith('PROBE_TREE_JSON '));
  if (!treeLine) {
    throw new Error(`probe-council-agents.js printed no PROBE_TREE_JSON line.\nstatus: ${r.status}\nstderr:\n${r.stderr || '(empty)'}\nstdout:\n${out}`);
  }
  const treeParsed = JSON.parse(treeLine.slice('PROBE_TREE_JSON '.length));
  const treeSupport = treeParsed.agents['council-support'];
  const treeVerified = verifyAgentRendering(treeSupport.permission, []);
  expect(treeVerified.ok).toBe(false);
  expect(treeVerified.reason).toContain('task');

  // Ruling P2-R44 (round 4, C4/A3/B1-C1): three more trees on the SAME
  // server. ENV is the real attack (T1): the transcribed evaluator (P2-R34,
  // below) shows the hole is real on the pinned engine, then
  // verifyAgentRendering shows it catches it. GREP (T5) is already refused by
  // the existing tripwire. EXTDIR (T6): while council-seat's external_directory
  // was a plain string the tree's object was replaced wholesale; since #307
  // Task 5c it is an object, so the tree's key MERGES (measured 2026-12-07:
  // its allow renders after the wildcard deny) and the tripwire refuses it.
  const findProbeLine = (tag) => {
    const line = out.split(/\r?\n/).find((l) => l.startsWith(`${tag} `));
    if (!line) {
      throw new Error(`probe-council-agents.js printed no ${tag} line.\nstatus: ${r.status}\nstderr:\n${r.stderr || '(empty)'}\nstdout:\n${out}`);
    }
    return JSON.parse(line.slice(`${tag} `.length));
  };

  const envSeat = findProbeLine('PROBE_TREE_ENV_JSON').agents['council-seat'];
  // The two `allow` expectations below pin the ENGINE's behaviour (the tree
  // reorders the seat's read rules): a red here means the engine changed,
  // not that amicus regressed — re-measure before touching the tripwire.
  expect(evaluate(envSeat.permission, 'read', '.env').action).toBe('allow');
  expect(evaluate(envSeat.permission, 'read', '.envrc').action).toBe('allow');
  const envVerified = verifyAgentRendering(envSeat.permission, SEAT_TOOLS);
  expect(envVerified.ok).toBe(false);
  expect(envVerified.reason).toContain('.env');

  const grepSeat = findProbeLine('PROBE_TREE_GREP_JSON').agents['council-seat'];
  const grepVerified = verifyAgentRendering(grepSeat.permission, SEAT_TOOLS);
  expect(grepVerified.ok).toBe(false);
  expect(grepVerified.reason).toContain('grep');

  const extdirSeat = findProbeLine('PROBE_TREE_EXTDIR_JSON').agents['council-seat'];
  expect(extdirSeat.permission.some((rule) => String(rule.pattern).includes('secrets') && rule.action === 'allow')).toBe(true);
  const extdirVerified = verifyAgentRendering(extdirSeat.permission, SEAT_TOOLS);
  expect(extdirVerified.ok).toBe(false);
  expect(extdirVerified.reason).toContain('secrets');

  // #307 5c fix round 1 (review I2): the trusted-project shape that really WIDENS access. The
  // tree's allow renders after the seat's own external_directory '*' deny and after the last
  // `*/*`, so the engine's findLast ALLOWS that folder (the transcribed evaluator shows it), and
  // the launch check must refuse the run, naming the pattern.
  const widen = findProbeLine('PROBE_TREE_EXTDIR_WIDEN_JSON');
  const widenSeat = widen.agents['council-seat'];
  const extStarDeny = lastRule(widenSeat, 'external_directory', '*');
  const secretsAllow = lastRule(widenSeat, 'external_directory', widen.secrets);
  expect(extStarDeny.action).toBe('deny');
  expect(secretsAllow.action).toBe('allow');
  expect(secretsAllow.index).toBeGreaterThan(extStarDeny.index);
  expect(secretsAllow.index).toBeGreaterThan(lastRule(widenSeat, '*', '*').index);
  expect(evaluate(widenSeat.permission, 'external_directory', widen.secrets.replace(/\*$/, 'auth.json')).action).toBe('allow');
  const widenVerified = verifyAgentRendering(widenSeat.permission, SEAT_TOOLS);
  expect(widenVerified.ok).toBe(false);
  expect(widenVerified.reason).toContain('secrets');

  // Ruling P2-R53 (round 6, B1): a tree setting council-seat's prompt, model
  // and sampling directly — verifyAgentRendering (permission only) still says
  // ok (the hole this rounds closes: the permission list is untouched), but
  // verifyAgentFields catches it. `model` is the observed first offender
  // (checked before the prompt/temperature/… loop in verifyAgentFields), not
  // `prompt` — pinned here rather than asserted as an assumption.
  const fieldsSeat = findProbeLine('PROBE_TREE_FIELDS_JSON').agents['council-seat'];
  expect(fieldsSeat.model).toEqual(expect.objectContaining({ providerID: 'openrouter' }));
  expect(fieldsSeat.options.reasoning).toBe('high');
  expect(fieldsSeat.topP).toBe(0.5);
  expect(verifyAgentRendering(fieldsSeat.permission, SEAT_TOOLS)).toEqual({ ok: true });
  const fieldsVerified = verifyAgentFields(fieldsSeat);
  expect(fieldsVerified.ok).toBe(false);
  expect(fieldsVerified.reason).toContain('model');

  // #202 Lever 2: the routing-ONLY tree moves NOTHING. Asserted three ways so
  // an engine bump cannot pass one of them by accident: the probe's own
  // deep-equal verdict, the two renderings side by side (toEqual is
  // order-sensitive on the permission arrays, which is the P2-R44 fact), and
  // the launch-time tripwire itself run over the routed rendering.
  const routing = findProbeLine('PROBE_TREE_ROUTING_JSON');
  // The CONTROL first: two directories with NO opencode.json. It is what makes
  // the verdict below mean anything — this engine renders its own global
  // `external_directory` allow rules in a different order on every query, so
  // the comparison runs through a canonicaliser, and a control that moved would
  // mean the canonicaliser no longer matches the engine.
  expect(routing.controlMovedNothing).toBe(true);
  expect(routing.control).toEqual(routing.baseline);
  expect(routing.routingTreeMovedNothing).toBe(true);
  expect(routing.routed).toEqual(routing.baseline);
  // The document under test is the one the workflow writes — if the workflow's
  // shape changes, this measurement stops covering it.
  expect(Object.keys(routing.tree)).toEqual(['provider']);
  expect(Object.keys(routing.tree.provider.openrouter.models['qwen/qwen3.8-27b'])).toEqual(['options']);
  expect(routing.routed.map((a) => a.name)).toEqual(COUNCIL_AGENTS);
  const routedByName = Object.fromEntries(routing.routed.map((a) => [a.name, a]));
  const allowlistOf = { 'council-support': [], 'council-seat': SEAT_TOOLS, 'council-judge': JUDGE_TOOLS };
  for (const name of COUNCIL_AGENTS) {
    expect(routedByName[name].present).toBe(true);
    const seatIds = allowlistOf[name];
    expect(verifyAgentRendering(routedByName[name].permission, seatIds)).toEqual({ ok: true });
    expect(verifyAgentFields(routedByName[name])).toEqual({ ok: true });
  }

  // Ruling P2-R34 (B2/C2): the transcribed evaluator applied to the REAL seat
  // rule list — the `.env` deny/allow split the seat agent depends on.
  expect(evaluate(seat.permission, 'read', '.env').action).toBe('deny');
  expect(evaluate(seat.permission, 'read', 'foo/.env').action).toBe('deny');
  expect(evaluate(seat.permission, 'read', 'config/.env.local').action).toBe('deny');
  // Ruling P2-R41a (A3, round 3): `.envrc` (direnv) joins `.env`/`.env.*` in
  // the seat's read denylist, on the REAL rendered rule list.
  expect(evaluate(seat.permission, 'read', '.envrc').action).toBe('deny');
  expect(evaluate(seat.permission, 'read', 'src/x.js').action).toBe('allow');
  expect(evaluate(seat.permission, 'read', 'README.md').action).toBe('allow');
  expect(evaluate(seat.permission, 'task', '*').action).toBe('deny');
  expect(evaluate(support.permission, 'read', 'src/x.js').action).toBe('deny');

  expect(r.status).toBe(0);
}, 180000);
