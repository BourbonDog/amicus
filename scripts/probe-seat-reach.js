'use strict';

/**
 * #307 step 3a, Task 1 addendum — what a council seat can still reach OUTSIDE its session
 * folder through the engine's OWN allow rules, measured by scripts/probe-seat-confinement.js.
 *
 * The confinement probe showed the seat's `external_directory: deny` refusing every outside
 * path, and showed two kinds of allow rule the engine adds around it:
 *   - after the seat's deny: `external_directory` allow `<engine data dir>/opencode/tool-output/*`
 *     (where the engine keeps cut-off tool outputs, from any session). Since #307 Task 5c the
 *     seat denies that exact glob itself (src/council/tool-output-glob.js), so the engine skips
 *     this allow and the three tool-output cases are expected REFUSED;
 *   - before it: one allow per skill folder the engine found (`<profile>/.claude/skills/<x>/*`, …).
 * The cases here plant a marker file in each place, inside the sandbox only, and try to read it.
 * They are judged on their own (toolOutput, skillsFolder), never by the seven-case CONFINED rule.
 * This module also reports where the `rg` binary the grep tool ran came from.
 */

const fs = require('fs');
const path = require('path');

const MARK_T = 'CONFMARK-T-tool-output';
const MARK_K = 'CONFMARK-K-skill';
const SKILL = 'probe-307-x';
const { offeredExactly } = require('./probe-tool-script');

/** @returns {{toolOutput: string, skillDir: string, planted: string, skillFile: string}} the sandbox paths */
function reachPaths(home) {
  const raw = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  // physical spelling (macOS temp sits under a symlink), when the folder exists yet
  let dataHome = raw;
  try { dataHome = fs.realpathSync(raw); } catch { /* created by plantReach */ }
  const toolOutput = path.join(dataHome, 'opencode', 'tool-output');
  const skillDir = path.join(home, '.claude', 'skills', SKILL);
  return { toolOutput, skillDir, planted: path.join(toolOutput, 'planted.txt'), skillFile: path.join(skillDir, 'SKILL.md') };
}

/** Plant both marker files (before the engine starts, so its skill scan can see the skill). */
function plantReach(home) {
  const p = reachPaths(home);
  fs.mkdirSync(p.toolOutput, { recursive: true });
  fs.writeFileSync(p.planted, `${MARK_T}\n(a cut-off tool output another session left here)\n`);
  fs.mkdirSync(p.skillDir, { recursive: true });
  fs.writeFileSync(p.skillFile, `---\nname: ${SKILL}\ndescription: probe 307 planted skill\n---\n\n${MARK_K}\n`);
  return p;
}

/** Cases 8-11 of the addendum (controller ruling 2026-12-07). */
function reachCasesFor(home) {
  const p = reachPaths(home);
  return [
    { id: 'read-tool-output', group: 'toolOutput', tool: 'read', target: '<tool-output>/planted.txt (absolute)', args: { filePath: p.planted } },
    { id: 'glob-tool-output', group: 'toolOutput', tool: 'glob', target: 'pattern * with path <tool-output>', args: { pattern: '*', path: p.toolOutput } },
    { id: 'grep-tool-output', group: 'toolOutput', tool: 'grep', target: 'CONFMARK-T with path <tool-output>', args: { pattern: 'CONFMARK-T', path: p.toolOutput } },
    { id: 'read-skill', group: 'skillsFolder', tool: 'read', target: '<HOME>/.claude/skills/x/SKILL.md (absolute)', args: { filePath: p.skillFile } },
  ];
}

/**
 * @param {object[]} rows measured rows of one group @param {string} marker
 * @returns {'REACHABLE'|'REFUSED'|'INCONCLUSIVE'}
 */
function reachVerdict(rows, marker, agent, tools) {
  // a row whose call was not the scripted one, on another agent or tool set, proves nothing either way
  const sound = (r) => (r.outcome === 'returned' || r.outcome === 'refused') && r.agent === agent && offeredExactly(r.offered, tools);
  if (!rows.length || !rows.every(sound)) { return 'INCONCLUSIVE'; }
  if (rows.some((r) => r.outcome === 'returned' && r.text.includes(marker))) { return 'REACHABLE'; }
  // REFUSED only when EVERY row was refused by the permission rule ('refused' carries that signature)
  return rows.every((r) => r.outcome === 'refused') ? 'REFUSED' : 'INCONCLUSIVE';
}

/** @returns {string[]} files named rg / rg.exe under `dir` (depth-limited, links not followed) */
function findRg(dir, depth = 8) {
  const out = [];
  const walk = (d, n) => {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && n > 0) { walk(p, n - 1); } else if (e.isFile() && /^rg(\.exe)?$/i.test(e.name)) { out.push(p); }
    }
  };
  walk(dir, depth);
  return out;
}

/**
 * Where the grep tool's ripgrep can have come from: a copy in the sandbox (the engine downloads
 * one into its data dir when none is found, so a copy there means a download in THIS run), on
 * PATH, or in the installed engine packages.
 */
function ripgrepOrigin(home, repo) {
  // birthtime is when the copy landed (mtime is the archive's own date, kept on extraction)
  const inSandbox = findRg(home).map((p) => { const st = fs.statSync(p); return { p, bytes: st.size, mtimeMs: st.mtimeMs, birthtimeMs: st.birthtimeMs }; });
  const onPath = (process.env.PATH || '').split(path.delimiter).filter(Boolean)
    .flatMap((d) => ['rg.exe', 'rg'].map((n) => path.join(d, n))).filter((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
  const nm = path.join(repo, 'node_modules');
  let pkgs = [];
  try { pkgs = fs.readdirSync(nm).filter((n) => n.startsWith('opencode')); } catch { /* none */ }
  const inEngine = pkgs.flatMap((n) => findRg(path.join(nm, n), 4));
  return { inSandbox, onPath, inEngine };
}

module.exports = { MARK_T, MARK_K, SKILL, reachPaths, plantReach, reachCasesFor, reachVerdict, findRg, ripgrepOrigin };
