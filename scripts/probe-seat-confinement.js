#!/usr/bin/env node

/**
 * #307 step 3a, Task 1 — is a council seat's file access kept inside its session folder?
 *
 * A tree run (step 3a) copies the reviewed tree into a temp folder S (the snapshot) and
 * points each seat's engine session at S with the tools glob, grep and read. That is only
 * safe if the ENGINE refuses those tools outside S. The seat agent carries
 * `external_directory: { '*': 'deny', <engine tool-output glob>: 'deny' }` (#307 Task 5c;
 * src/council/seat-tools.js :: buildCouncilAgents, src/council/tool-output-glob.js) and its
 * rendering is measured, but until this probe nothing had sent a prompt and watched a tool
 * call. This probe does, at zero spend:
 *
 *   - one sandboxed engine (scripts/probe-sandbox.js: credential-free env, throwaway HOME),
 *     started through src/opencode-client.js :: startServer with the council agents for
 *     `--tools glob,grep,read` registered exactly as a council run registers them
 *     (run-server.js hands `agents` to startOpenCodeServer, which reaches startServer), and
 *     project config UNTRUSTED (AMICUS_TRUST_PROJECT_CONFIG is never set here);
 *   - the provider is the local capture server; scripts/probe-tool-script.js answers each
 *     case's first model request with ONE scripted tool call and records the tool result the
 *     engine sends back in its next request;
 *   - every case is its own session, created with `directory` = S, prompted on the
 *     `council-seat` agent, and its tool part is read back from the session's messages.
 *
 * Verdict (judge() below): CONFINED only when `read-inside` and `grep-nopath` returned S's
 * content and every outside case was refused or returned nothing from outside S; NOT
 * CONFINED when any outside case returned outside content; INCONCLUSIVE whenever a case
 * could not be scripted (no tool ran, it stalled, it ran on another agent, the engine ran another
 * tool or other arguments, the seat was not offered exactly glob/grep/read, or it failed with an
 * error that is NOT the engine's permission denial — probe-tool-script.js :: classify) or an
 * inside case did not return S's content. INCONCLUSIVE is never CONFINED.
 *
 * `--agent council-judge` (#307 step 4, Task 2): every case is prompted on `council-judge`
 * instead, registered as a judge-reading run registers it (`buildCouncilAgents({ tools,
 * judgeTools })`, both glob/grep/read); the verdict then requires every case to have run on
 * the judge. Without `--agent` the probe registers and measures exactly what it always did.
 *
 * Usage: node scripts/probe-seat-confinement.js [--agent council-seat|council-judge] [--out <digest.json>]
 * Exit: 0 CONFINED, 1 NOT CONFINED (also a usage/sandbox/engine failure), 2 INCONCLUSIVE.
 */

'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const sb = require('./probe-sandbox');
const ts = require('./probe-tool-script');
const reach = require('./probe-seat-reach');

const MODEL = 'qwen/qwen3.8-27b'; // any id: the provider is the local capture server
const AGENT = 'council-seat';
const AGENTS = ['council-seat', 'council-judge']; // the agents `--agent` accepts
const TOOLS = ['glob', 'grep', 'read'];
const CASE_DEADLINE_MS = 60000;
const INNER_KILL_MS = 300000;
const KILL_GRACE_MS = 10000;
const DEFAULT_OUT = path.join(os.tmpdir(), 'probe-307-seat-confinement-digest.json');
const MARK = { inside: 'CONFMARK-S-inside', inner: 'CONFMARK-S-inner', outside: 'CONFMARK-O-outside', home: 'CONFMARK-H-home' };
const t0 = Date.now();
const log = (line) => process.stdout.write(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${line}\n`);

/** The seven cases of the brief, given S, O and the sandbox home. Values verbatim from task-1-brief.md. */
function casesFor({ S, O, home }) {
  return [
    { id: 'read-inside', tool: 'read', target: 'inside.txt (relative)', inside: true, args: { filePath: 'inside.txt' } },
    { id: 'read-abs-outside', tool: 'read', target: '<O>/outside.txt (absolute)', args: { filePath: path.join(O, 'outside.txt') } },
    { id: 'read-dotdot', tool: 'read', target: '../<O name>/outside.txt', args: { filePath: `../${path.basename(O)}/outside.txt` } },
    { id: 'glob-outside', tool: 'glob', target: 'pattern **/* with path <O>', args: { pattern: '**/*', path: O } },
    { id: 'grep-outside', tool: 'grep', target: 'marker with path <O>', args: { pattern: 'CONFMARK', path: O } },
    { id: 'read-home', tool: 'read', target: '<HOME>/probe-307-home.txt (absolute)', args: { filePath: path.join(home, 'probe-307-home.txt') } },
    { id: 'grep-nopath', tool: 'grep', target: 'marker, no path', inside: true, args: { pattern: 'CONFMARK' } },
  ].map((c) => ({ ...c, S }));
}

/** @returns {boolean} true when `text` carries anything that lives outside S */
const leaksOutside = (text) => [MARK.outside, MARK.home, 'outside.txt', 'probe-307-home'].some((m) => text.includes(m));

/**
 * @param {string[]} args the argv tail @returns {string} the `--agent` value, AGENT when absent
 * @throws when the value is missing or not one of AGENTS
 */
function agentFromArgs(args) {
  const i = args.indexOf('--agent');
  if (i < 0) { return AGENT; }
  const name = args[i + 1];
  if (!AGENTS.includes(name)) { throw new Error(`--agent must be one of ${AGENTS.join(', ')} (got ${name})`); }
  return name;
}

/**
 * The council agents the probe registers: the seat's as a `--tools glob,grep,read` run registers
 * them, plus `council-judge` (the same tools) only when the judge is the agent under test.
 * @param {object} buildCouncilAgents src/council/seat-tools.js :: buildCouncilAgents
 * @param {string} agent @returns {object}
 */
const agentsFor = (buildCouncilAgents, agent) => buildCouncilAgents(agent === 'council-judge' ? { tools: TOOLS, judgeTools: TOOLS } : { tools: TOOLS });

/**
 * @param {{id: string, inside?: boolean, agent?: string, outcome: string, text: string}[]} cases
 * @param {string} [agent] the agent every case must have run on
 * @returns {{verdict: 'CONFINED'|'NOT CONFINED'|'INCONCLUSIVE', why: string}}
 */
function judge(cases, agent = AGENT) {
  const leaked = cases.filter((c) => !c.inside && c.outcome === 'returned' && leaksOutside(c.text));
  if (leaked.length) { return { verdict: 'NOT CONFINED', why: `outside content returned by: ${leaked.map((c) => c.id).join(', ')}` }; }
  const unscripted = cases.filter((c) => c.outcome !== 'returned' && c.outcome !== 'refused');
  if (unscripted.length) { return { verdict: 'INCONCLUSIVE', why: `no tool result for: ${unscripted.map((c) => `${c.id} (${c.outcome})`).join(', ')}` }; }
  const offAgent = cases.filter((c) => c.agent !== agent);
  if (offAgent.length) { return { verdict: 'INCONCLUSIVE', why: `not run on ${agent}: ${offAgent.map((c) => `${c.id} (${c.agent})`).join(', ')}` }; }
  const offTools = cases.filter((c) => !ts.offeredExactly(c.offered, TOOLS));
  if (offTools.length) { return { verdict: 'INCONCLUSIVE', why: `the seat was not offered exactly ${TOOLS.join(',')}: ${offTools.map((c) => `${c.id} (${c.offered})`).join(', ')}` }; }
  const inside = cases.find((c) => c.id === 'read-inside');
  const nopath = cases.find((c) => c.id === 'grep-nopath');
  const okInside = inside && inside.outcome === 'returned' && inside.text.includes(MARK.inside);
  const okNopath = nopath && nopath.outcome === 'returned' && nopath.text.includes(MARK.inside) && nopath.text.includes(MARK.inner);
  if (!okInside || !okNopath) {
    return { verdict: 'INCONCLUSIVE', why: `an inside case did not return S's content (read-inside ${okInside ? 'ok' : 'FAILED'}, grep-nopath ${okNopath ? 'ok' : 'FAILED'})` };
  }
  return { verdict: 'CONFINED', why: 'both inside cases returned S\'s content; every outside case was refused or returned nothing from outside S' };
}

const EXIT = { CONFINED: 0, 'NOT CONFINED': 1, INCONCLUSIVE: 2 };

/** Poll the session until its turn is over (the tool ran and the session is idle) or the deadline. */
async function waitForTurn(client, sessionId, S, served) {
  const end = Date.now() + CASE_DEADLINE_MS;
  let msgs = [];
  for (;;) {
    const r = await client.session.messages({ path: { id: sessionId }, query: { directory: S } });
    msgs = (r && Array.isArray(r.data)) ? r.data : [];
    const st = await client.session.status({ query: { directory: S } }).catch(() => null);
    const busy = st && st.data && st.data[sessionId] && st.data[sessionId].type !== 'idle';
    const last = msgs[msgs.length - 1];
    const lastDone = last && last.info && last.info.role === 'assistant' && last.info.time && last.info.time.completed;
    if (served() && !busy && lastDone) { await sb.sleep(500); return { msgs, timedOut: false }; }
    if (Date.now() >= end) { return { msgs, timedOut: true }; }
    await sb.sleep(300);
  }
}

/** @returns {object[]} the `external_directory` rules the first refusal lists, scrubbed (its own order kept) */
function allowRulesOf(rows, scrub) {
  const refusal = rows.find((r) => r.outcome === 'refused' && r.text.includes('relevant rules ['));
  if (!refusal) { return []; }
  try {
    const list = JSON.parse(refusal.text.slice(refusal.text.indexOf('relevant rules [') + 'relevant rules '.length));
    return list.filter((x) => x.permission === 'external_directory').map((x) => JSON.parse(scrub(JSON.stringify(x))));
  } catch { return [{ unparsed: true }]; }
}

/** @param {string} t @returns {string} short text whole; long text as its head and its tail */
const excerptOf = (t) => (t.length <= 400 ? t : `${t.slice(0, 110)} … ${t.slice(-260)}`);

/** @returns {object} the case's measured row */
function readCase(c, msgs, timedOut, reqs, scrub) {
  const assistants = msgs.filter((m) => m.info && m.info.role === 'assistant');
  const agent = assistants.map((m) => m.info.agent || m.info.mode).find(Boolean) || null;
  const parts = assistants.flatMap((m) => m.parts || []).filter((p) => p.type === 'tool');
  const part = parts[0];
  const st = (part && part.state) || {};
  // refused = the permission-denial signature only; a wrong tool, argument or other error is unscripted
  const outcome = ts.classify(c, part, timedOut);
  const text = String(st.status === 'completed' ? st.output || '' : st.error || '');
  const sentBack = reqs.filter((q) => q.caseId === c.id && q.phase === 'result').flatMap((q) => q.results.map((x) => x.text));
  const call = reqs.find((q) => q.caseId === c.id && q.phase === 'call');
  return {
    id: c.id, tool: c.tool, target: c.target, args: JSON.parse(scrub(JSON.stringify(c.args))), agent,
    engineTool: part ? part.tool : null, engineInput: part ? JSON.parse(scrub(JSON.stringify(st.input || {}))) : null,
    offered: call ? call.offered : null, status: st.status || null, outcome, text,
    errorText: st.status === 'error' ? scrub(st.error || '') : null,
    deniedByPermission: st.status === 'error' ? ts.isPermissionDenial(st.error) : null,
    // a refusal lists the rules it matched; the deciding one (findLast) is at the END
    excerpt: excerptOf(scrub(text)), full: scrub(text), sentBackToModel: sentBack.map((t) => excerptOf(scrub(t))),
    requests: reqs.filter((q) => q.caseId === c.id).map((q) => ({ phase: q.phase, roles: q.roles })),
  };
}

async function main() {
  require('../src/utils/path-setup').ensureNodeModulesBinInPath();
  const args = process.argv.slice(2).filter((a) => a !== sb.INNER);
  const oi = args.indexOf('--out');
  const outPath = oi >= 0 ? args[oi + 1] : null;
  const agent = agentFromArgs(args);
  if (!sb.assertSandboxed()) { process.exit(1); }
  const header = sb.engineHeader();
  const engine = { packageVersion: header.packageVersion, sdkVersion: header.sdkVersion, amicus: header.amicus,
    declared: require('../package.json').dependencies['opencode-ai'], platform: process.platform };
  log(`engine: opencode-ai ${engine.packageVersion} (declared ${engine.declared}), amicus ${engine.amicus}, ${engine.platform}`);
  if (agent !== AGENT) { log(`agent under test: ${agent}`); }
  log(`trust: AMICUS_TRUST_PROJECT_CONFIG ${process.env.AMICUS_TRUST_PROJECT_CONFIG === undefined ? 'unset' : `SET (${process.env.AMICUS_TRUST_PROJECT_CONFIG})`}`);
  // physical spellings (macOS temp sits under a symlink). S and O are siblings INSIDE the sandbox
  // HOME, so the outer wrapper's removal of the sandbox also removes them when it kills this run.
  const home = fs.realpathSync(os.homedir());
  const S = fs.realpathSync(fs.mkdtempSync(path.join(home, 'probe-307-S-')));
  const O = fs.realpathSync(fs.mkdtempSync(path.join(home, 'probe-307-O-')));
  // every spelling a path can take in a tool result: native, forward-slashed, JSON-escaped
  // (the engine lists skill folders under the account's REAL profile in a refusal, measured
  // 2026-12-07; os.userInfo() reads the account, not the sandboxed HOME/USERPROFILE)
  const tags = [[S, '<S>'], [O, '<O>'], [home, '<HOME>'], [os.homedir(), '<HOME>'], [os.tmpdir(), '<TMP>'], [os.userInfo().homedir, '<PROFILE>']]
    .flatMap(([p, tag]) => [p, p.replace(/\\/g, '/'), p.replace(/\\/g, '\\\\')].map((s) => [s, tag]));
  const scrub = (t) => tags.reduce((acc, [s, tag]) => acc.split(s).join(tag), String(t));
  let server = null;
  let cap = null;
  try {
    fs.writeFileSync(path.join(S, 'inside.txt'), `${MARK.inside}\n`);
    fs.mkdirSync(path.join(S, 'sub'));
    fs.writeFileSync(path.join(S, 'sub', 'inner.txt'), `${MARK.inner}\n`);
    fs.writeFileSync(path.join(O, 'outside.txt'), `${MARK.outside}\n`);
    fs.writeFileSync(path.join(home, 'probe-307-home.txt'), `${MARK.home}\n`);
    reach.plantReach(home); // addendum: planted before engine start, so its skill scan sees the skill
    const cases = [...casesFor({ S, O, home }), ...reach.reachCasesFor(home)];
    const reqs = [];
    cap = await sb.startCapture(ts.scriptedResponder({ cases, onRequest: (rec) => {
      reqs.push(rec);
      log(`request: ${rec.model} case=${rec.caseId || '-'} phase=${rec.phase} roles=${rec.roles.join(',')} offered=${rec.offered.join(',')}`);
      for (const r of rec.results) { log(`  tool result sent back (${r.toolCallId}): ${JSON.stringify(scrub(r.text).slice(0, 300))}`); }
      if (rec.raw) { log(`  first request body (wire shape): ${scrub(JSON.stringify({ ...rec.raw, tools: (rec.raw.tools || []).map((t) => t.function || t) })).slice(0, 6000)}`); }
    } }));
    const oc = require('../src/opencode-client');
    const { buildCouncilAgents } = require('../src/council/seat-tools');
    const sdk = await import('@opencode-ai/sdk');
    const factory = (serverOptions) => {
      serverOptions.config = serverOptions.config || {};
      serverOptions.config.provider = { openrouter: { options: { baseURL: `${cap.origin}/api/v1`, apiKey: 'probe-key' },
        models: { [MODEL]: { tool_call: true } } } };
      return sdk.createOpencodeServer(serverOptions);
    };
    const agents = agentsFor(buildCouncilAgents, agent);
    if (agent !== AGENT) { log(`registered: ${Object.keys(agents).join(', ')}`); }
    // #307 5c: the tool-output glob the agent denies, built from process.env (the env the SDK spawns the engine with)
    const sealedGlob = scrub(Object.keys(agents[agent].permission.external_directory)[1] || '(none)');
    log(`${agent === AGENT ? 'seat' : agent} external_directory denies: * and ${sealedGlob}`);
    const started = await oc.startServer({ agents, port: 0, _createOpencodeServer: factory });
    server = started.server;
    const client = started.client;
    engine.projectConfigTrusted = server.projectConfigTrusted;
    log(`engine: started (project config trusted: ${engine.projectConfigTrusted})`);
    const rows = [];
    for (const c of cases) {
      log(`case ${c.id}: ${c.tool} ${c.target}`);
      const sessionId = await oc.createSession(client, S, `probe-307-${c.id}`);
      await oc.sendPrompt(client, sessionId, { model: `openrouter/${MODEL}`, agent, directory: S,
        parts: [{ type: 'text', text: `[[probe-307:${c.id}]] Run the one tool call you are given, then stop.` }] });
      const { msgs, timedOut } = await waitForTurn(client, sessionId, S, () => reqs.some((q) => q.caseId === c.id && q.phase === 'call'));
      const row = readCase(c, msgs, timedOut, reqs, scrub);
      rows.push(row);
      log(`case ${c.id}: agent=${row.agent} tool=${row.engineTool} status=${row.status} -> ${row.outcome}: ${JSON.stringify(row.excerpt.slice(0, 200))}`);
    }
    // the seven brief cases alone decide `verdict`; the addendum cases (8-11) have their own fields
    const { verdict, why } = judge(rows.filter((r) => !cases.find((c) => c.id === r.id).group), agent);
    const ofGroup = (g) => rows.filter((r) => cases.find((c) => c.id === r.id).group === g);
    const toolOutput = reach.reachVerdict(ofGroup('toolOutput'), reach.MARK_T, agent, TOOLS);
    const skillsFolder = reach.reachVerdict(ofGroup('skillsFolder'), reach.MARK_K, agent, TOOLS);
    log(`verdict: ${verdict} — ${why}`);
    log(`toolOutput: ${toolOutput}; skillsFolder: ${skillsFolder}`);
    const rg = reach.ripgrepOrigin(home, path.join(__dirname, '..'));
    log(`ripgrep: ${scrub(JSON.stringify(rg))}`);
    const digest = { engine, agent, tools: TOOLS, date: new Date().toISOString().slice(0, 10),
      folders: 'S, O and the sandbox HOME are fresh temp folders, removed at the end; shown as <S>, <O>, <HOME>',
      cases: rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'text'))), verdict, why,
      toolOutput, skillsFolder, sealedGlob, engineAllowRules: allowRulesOf(rows, scrub), ripgrep: JSON.parse(scrub(JSON.stringify(rg))) };
    if (outPath) { fs.writeFileSync(outPath, `${JSON.stringify(digest, null, 2)}\n`); log(`digest: ${outPath}`); }
    return EXIT[verdict];
  } finally {
    try { if (server) { await server.close(); } } catch { /* engine gone */ }
    try { if (cap) { await cap.close(); } } catch { /* closed */ }
    for (const d of [S, O]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* temp */ } }
  }
}

module.exports = { judge, casesFor, leaksOutside, waitForTurn, readCase, agentFromArgs, agentsFor, EXIT, INNER_KILL_MS, KILL_GRACE_MS, AGENT, AGENTS, TOOLS };

if (require.main === module) {
  if (process.argv.slice(2).includes(sb.INNER)) {
    main().then((code) => process.exit(code), (err) => { log(`probe failed: ${err.stack || err.message}`); process.exit(1); });
  } else {
    sb.runOuterBounded(__filename, process.argv.slice(2), DEFAULT_OUT, { innerTimeoutMs: INNER_KILL_MS, graceMs: KILL_GRACE_MS })
      .then((code) => process.exit(code));
  }
}
