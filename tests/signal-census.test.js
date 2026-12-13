'use strict';
/**
 * Census of every place in src/, electron/ and bin/ that can send a signal, or could be made to: a census
 * over source text with comments removed (nothing is run). Each line a pattern hits must be pinned below
 * by file AND by the line's own content, with why its pid is safe; a new kill (or a new copy of a pinned
 * line) anywhere, in any form the patterns know, fails this test until it is reviewed and pinned. The
 * forms: process.kill with any arguments (a missing signal is SIGTERM), process['kill'], process.kill
 * bound or aliased, kill destructured from process, require('process'), the abort-coordinator helpers
 * under any alias, a kill program named in a string (taskkill, kill, ... by any path or with arguments),
 * PowerShell's Stop-Process, wmic, a tree-kill style package, any `.kill(` or bare `kill(` call, and a
 * plan built or changed by hand outside the bridge (utils/abort-signal.js) and the one planning function
 * (abort-process.js :: plansFor). Every file under bin/ is scanned, whatever its extension. For the
 * pinned kills outside abort, the lines that choose the pid are pinned too (PID_SOURCES), so the pid
 * cannot be switched to a file value unseen. A text scan cannot see a kill reached through computed
 * property names or eval; it is a tripwire for every plain form, not a proof.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

const PATTERNS = [
  /process\s*\.\s*kill\b/,
  /process\s*\[\s*['"`]kill['"`]\s*\]/,
  /\{[^}]*\bkill\b[^}]*\}\s*=\s*(globalThis\s*\.\s*)?process\b/,
  /require\(\s*['"`](node:)?process['"`]\s*\)/,
  /\b(waitThenKill|killPidBestEffort|killPidHard|stopPlanned)\b/,
  /['"`](?:[^'"`]*[\\/])?(taskkill|tskill|kill|pkill|killall)(\.exe)?(\s+[-/\d][^'"`]*)?['"`]/i,
  /\.\s*kill\s*\(/,
  /(?<![\w$.])kill\s*\(/,
  /\bplans?\s*\.\s*(push|unshift|splice|concat|fill|copyWithin)\s*\(|\bplans?\s*\[[^\]]*\]\s*=|\bplan\s*\.\s*pid\s*=|\bpid:\s*[^,}]+,\s*notices/,
  /Stop-Process|\bwmic\b|tree[-_]?kill/i,
];

// A non-.js file under bin/ (a shell or batch script) names a kill program as a bare word.
const SCRIPT_PATTERN = /\b(taskkill|tskill|pkill|killall|Stop-Process|wmic)\b|(^|[\s;&|(])kill(\s|$)/i;

// The pinned kills outside abort take their pid from these lines only (in memory or an OS query, never a file).
const PID_SOURCE = /\b(?:const|let|var)\s+(?:pid|goPid)\b|\bgoPid\s*[:=]/;
const PID_SOURCES = {
  'src/utils/lifecycle.js': ['const pid = server && server.goPid;'],
  'src/opencode-client.js': [
    'const goPid = sdkServer.pid || (sdkServer.process && sdkServer.process.pid) || findPid(serverPort);',
    'const pid = server.goPid;',
  ],
  'src/utils/server-setup.js': ['const pid = getPortPid(port);'],
  // killTree's pid is a parameter: its only callers pass the npm child's in-memory handle (child.pid).
  'src/utils/engine-prepare-folder.js': [],
  // the re-raise signals this process itself (proc.pid, proc being process outside tests): no pid variable.
  'src/utils/engine-prepare-cli.js': [],
};

// Every pinned line, by file, as it reads with comments removed and runs of spaces collapsed.
const PINS = {
  // The abort bridge: a plan's pid is the record's (found.pid) or null; the one signal call takes only plans.
  'src/utils/abort-signal.js': [
    "if (!isSignallablePid(found.pid)) { return { pid: null, notices: [SENTENCES.self], key, state: 'self' }; }",
    'return { pid: found.pid, notices: hasFilePid && filePid !== found.pid ? [SENTENCES.fileIgnored] : [], key, state };',
    'if (STATE_SENTENCE[state]) { return { pid: null, notices: [SENTENCES[STATE_SENTENCE[state]]], key, state }; }',
    "if (state === 'refused') { return { pid: null, notices: [refusedSentence(found.reason)], key, state }; }",
    "return { pid: null, notices: hasFilePid ? [SENTENCES.none] : [], key, state: 'none' };",
    'async function stopPlanned(plans, opts = {}) {',
    "const r = await require('./abort-coordinator').waitThenKill(mergePlans(plans).pids, { ...opts, verify });",
    'module.exports = { SENTENCES, refusedSentence, planSignal, mergePlans, stopPlanned };',
  ],
  // Callers of the bridge: plans come from plansFor / planSignal in the same file (checked below).
  'src/abort-process.js': ['const done = await sig.stopPlanned(plans);'],
  'src/council/abort-council.js': ['try { sig.stopPlanned(plans).catch(() => {}); } catch { }'],
  'src/mcp-server.js': [
    "require('./utils/abort-signal').stopPlanned(plans).catch(() => { });",
    "require('./utils/abort-signal').stopPlanned(plans).catch(() => { });",
    'try { process.kill(metadata.pid, 0); } catch (err) {', // status crash probes: signal 0
    'try { process.kill(metadata.pid, 0); } catch (err) {',
  ],
  // The helpers themselves; every caller is pinned in this list.
  'src/utils/abort-coordinator.js': [
    'function isAlive(pid, kill = process.kill.bind(process)) {',
    'kill(pid, 0);',
    'function killPidBestEffort(pid, kill = process.kill.bind(process)) {',
    "try { kill(pid, 'SIGTERM'); return true; } catch (err) {",
    'function killPidHard(pid, kill = process.kill.bind(process)) {',
    "try { kill(pid, 'SIGKILL'); return true; } catch (err) {",
    'async function waitThenKill(pids, opts = {}) {',
    'const kill = deps.kill || process.kill.bind(process);',
    'const killed = remaining.filter((pid) => confirmed(pid) && killPidBestEffort(pid, kill));',
    'escalated = stillAlive.filter((pid) => confirmed(pid) && killPidHard(pid, kill));',
    'abortGraceMs, isAlive, killPidBestEffort, killPidHard, waitThenKill, checkSessionLiveness,',
  ],
  // close(): the engine handle's own pid, in memory from the SDK or a port query; never a file.
  'src/opencode-client.js': [
    "const { waitThenKill: defaultWaitThenKill } = require('./utils/abort-coordinator');",
    'const kill = deps.kill || ((pid, sig) => process.kill(pid, sig));',
    'const waitThenKill = deps.waitThenKill || defaultWaitThenKill;',
    'const { escalated } = await waitThenKill(pid, {',
  ],
  // exit reaping: the in-memory server handle's pid.
  'src/utils/lifecycle.js': [
    'const kill = deps.kill || ((p, sig) => process.kill(p, sig));',
    "try { kill(pid, 'SIGTERM'); } catch { }",
  ],
  // a port holder found by an OS query for the user's own --opencode-port (out of this lane; see the report).
  'src/utils/server-setup.js': ["process.kill(pid, 'SIGTERM');"],
  // in-memory ChildProcess handles this process started.
  'src/observe/on-complete.js': ['try { child.kill(); } catch { }'],
  // the git cat-file child readBlobs started itself (a handle, no pid read from anywhere).
  'src/council/tree-git.js': ['try { child.kill(); } catch { }', "const giveUp = () => { try { child.kill('SIGKILL'); } catch { } finish(); };"],
  'src/utils/activity-poller.js': ["if (child && !child.killed) { child.kill('SIGTERM'); }"],
  // probes (signal 0): lock files and the council crash probe; the record's own liveness probe.
  'src/mcp-council-awareness.js': ['try { process.kill(pid, 0); } catch (err) {'],
  // the snapshot sweep's owner check (signal 0 only; the pid is read from its own marker file, never signalled).
  'src/council/tree-sweep.js': ["try { process.kill(pid, 0); return true; } catch (err) { return !(err && err.code === 'ESRCH'); }"],
  'src/sidecar/electron-lock.js': ['process.kill(meta.pid, 0);'],
  'src/utils/engine-lock.js': ['process.kill(meta.pid, 0);'],
  'src/utils/session-lock.js': ['process.kill(pid, 0);'],
  'src/utils/process-record.js': ['kill: deps.kill || ((p) => process.kill(p, 0)),'],
  // the heartbeat's liveness probe of an engine it owns (signal 0, the recorded pid).
  'src/utils/process-record-own.js': ['const kill = (deps && deps.kill) || ((p) => process.kill(p, 0));'],
  // the engine-prepare npm child this process started, stopped at its time limit or on abort (its in-memory
  // handle's pid, checked by isSignallablePid first): SIGKILL to that pid (npm is never started detached, so a
  // terminal's Ctrl+C reaches it too, and under --ignore-scripts it starts no children), or System32's
  // taskkill /T /F on win32, run to completion (spawnSync) so an exit right after an abort cannot orphan npm's
  // node under cmd.exe. `kill` is killTree (or the injected deps.killTree).
  'src/utils/engine-prepare-folder.js': [
    'ac.killPidHard(pid);',
    "const exe = require('./program-path').system32Exe('taskkill');",
    'try { kill(child.pid); } catch { }',
  ],
  // H4: while the engine is being prepared, a SIGTERM/SIGINT/SIGHUP that this process had no other listener for
  // first stops npm (abortPreparation), then ours are removed and the same signal is raised again at this process's
  // own pid, so it ends as it would have without us. `proc` is process (an injected emitter in tests).
  'src/utils/engine-prepare-cli.js': ['if (alone) { remove(); try { proc.kill(proc.pid, sig); } catch { } }'],
  // a list of program names the same-name notice checks; nothing is started from it.
  'src/utils/same-name-notice.js': ["const PROGRAM_NAMES = Object.freeze(['npm', 'claude', 'git', 'powershell', 'taskkill']);"],
};

const norm = (l) => l.trim().replace(/\s+/g, ' ');
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
const hits = (text, script = false) => strip(text).split('\n')
  .filter((l) => PATTERNS.some((re) => re.test(l)) || (script && SCRIPT_PATTERN.test(l.trim()))).map(norm);
const files = (dir, any = false) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  if (e.isDirectory()) { return e.name === 'node_modules' ? [] : files(p, any); }
  return any || e.name.endsWith('.js') ? [p] : [];
});
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const ALL = ['src', 'electron', 'bin'].flatMap((d) => (fs.existsSync(path.join(ROOT, d)) ? files(path.join(ROOT, d), d === 'bin') : []));
const code = (r) => strip(fs.readFileSync(path.join(ROOT, r), 'utf8'));

describe('the census patterns catch every plain form of a signal', () => {
  test.each([
    ['process.kill(meta.pid);'],
    ["process.kill(meta.pid, 'SIGTERM');"],
    ['const k = process.kill.bind(process);'],
    ["process['kill'](1234, 'SIGTERM');"],
    ["process[\"kill\"](1234);"],
    ['const { kill } = process;'],
    ['const { kill: k } = process;'],
    ["const p = require('process'); p.kill(1, 'SIGTERM');"],
    ["const { killPidBestEffort: kp } = require('./utils/abort-coordinator');"],
    ["require('child_process').spawnSync('taskkill', ['/T', '/PID', String(pid)]);"],
    ["execFileSync('kill', ['-TERM', String(pid)]);"],
    ["spawn(\"TASKKILL.EXE\", args);"],
    ["execFileSync('/bin/kill', ['-TERM', String(pid)]);"],
    ["spawn('C:\\\\Windows\\\\System32\\\\taskkill.exe', a);"],
    ["execSync('kill -9 ' + pid);"],
    ["execSync(`taskkill /T /PID ${pid}`);"],
    ["spawn('powershell', ['-Command', 'Stop-Process -Id ' + pid]);"],
    ["execFileSync('wmic', ['process', 'where', 'ProcessId=' + pid, 'delete']);"],
    ["require('tree-kill')(pid);"],
    ['treeKill(pid);'],
    ['child.kill();'],
    ['deps.kill(pid, sig);'],
    ['kill(pid, "SIGTERM");'],
    ['plans.push({ pid: metadata.pid, notices: [] });'],
    ['plans[0] = x;'],
    ['plan.pid = metadata.pid;'],
    ['const extra = { pid: metadata.pid, notices: [] };'],
  ])('%s', (line) => { expect(hits(line)).toEqual([norm(line)]); });

  test.each([['taskkill /T /PID %1'], ['kill -TERM "$PID"'], ['ps | xargs kill'], ['Stop-Process -Id $pid']])('in a script under bin/: %s', (line) => {
    expect(hits(line, true)).toEqual([norm(line)]);
  });

  test('ordinary text is not a hit', () => {
    expect(hits("const killed = []; const skill = 'x'; // process.kill(1)\n/* kill(1) */ log('kill switch');")).toEqual([]);
  });
});

describe('every hit in src/, electron/ and bin/ is pinned by its own line content, and every pin still exists', () => {
  const found = {};
  for (const f of ALL) { const h = hits(fs.readFileSync(f, 'utf8'), !f.endsWith('.js')); if (h.length) { found[rel(f)] = h.sort(); } }

  test('no unpinned hit, and no pinned file has gained or lost a hit', () => {
    const want = Object.fromEntries(Object.entries(PINS).map(([f, ls]) => [f, ls.map(norm).sort()]));
    expect(found).toEqual(want);
  });

  test('the pid of each pinned kill outside abort comes only from its pinned source lines', () => {
    for (const [r, want] of Object.entries(PID_SOURCES)) {
      const got = strip(fs.readFileSync(path.join(ROOT, r), 'utf8')).split('\n').filter((l) => PID_SOURCE.test(l)).map(norm).sort();
      expect(`${r}: ${JSON.stringify(got)}`).toBe(`${r}: ${JSON.stringify(want.map(norm).sort())}`);
    }
  });
});

describe('plans reach the signal only from the record', () => {
  test('every stopPlanned caller passes plans built, in one call, by plansFor or planSignal in the same file', () => {
    const callers = ALL.map(rel).filter((r) => r !== 'src/utils/abort-signal.js' && /stopPlanned\s*\(/.test(code(r)));
    expect(callers.sort()).toEqual(['src/abort-process.js', 'src/council/abort-council.js', 'src/mcp-server.js']);
    for (const r of callers) {
      const t = code(r);
      for (const m of t.matchAll(/stopPlanned\s*\(([^)]*\)?)\)/g)) {
        const arg = m[1].trim();
        expect(`${r}: ${arg}`).toMatch(/: (plans|\[plan\])$/);
        const name = arg === 'plans' ? 'plans' : 'plan';
        const defs = [...t.matchAll(new RegExp(`\\b(?:const|let|var)\\s+${name}\\s*=\\s*([^;]*);`, 'g'))].map((d) => d[1].trim());
        expect(`${r}: ${defs.length}`).toBe(`${r}: 1`);
        expect(`${r}: ${defs[0]}`).toMatch(/: (ap\.|sig\.)?(plansFor|planSignal)\(\{[^]*\}\)$/);
        expect(`${r}: ${new RegExp(`\\b${name}\\s*=[^=]`).test(t.replace(new RegExp(`\\b(?:const|let|var)\\s+${name}\\s*=`), ''))}`).toBe(`${r}: false`);
      }
    }
  });

  test("in the bridge, a plan's pid is the record's found.pid or null, and found comes from lookupRecord", () => {
    const t = code('src/utils/abort-signal.js');
    const pidSets = [...t.matchAll(/\bpid:\s*([^,}\n]+)/g)].map((m) => m[1].trim());
    expect(pidSets.length).toBeGreaterThan(0);
    expect(pidSets.every((v) => v === 'null' || v === 'found.pid')).toBe(true);
    expect(t).toMatch(/const found = pre \|\| lookupRecord\(key, deps\);/); // pre: a lookup the caller has just made (plansFor :: lookupAll)
  });

  test('no abort handler names a raw signal helper', () => {
    for (const r of ['src/cli-handlers-abort.js', 'src/cli-abort-wave.js', 'src/council/abort-council.js', 'src/mcp-server.js', 'src/abort-process.js']) {
      expect(`${r}: ${/waitThenKill|killPidBestEffort|killPidHard|process\s*\.\s*kill\s*\([^)]*,\s*'SIG/.test(code(r))}`).toBe(`${r}: false`);
    }
  });
});
