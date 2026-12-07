/**
 * @module council/tree-withheld
 * #307 step 3a: the one rule for which files a seat's tree snapshot leaves out. Pure; no filesystem.
 *
 * Withheld at every depth, names compared case-insensitively on every platform (by design: a seat
 * must not read `.ENV` because the host volume happens to be case-sensitive):
 * - 'git': any path with a `.git` segment
 * - 'engine-config': any path with a `.opencode` segment, and `opencode.json` / `opencode.jsonc`
 *   (a tree's engine config would merge into the engine's registered agents)
 * - 'secret': `*.env`, `*.env.*`, `*.envrc`
 * - 'instructions': `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md` (owner ruling 2026-12-07)
 */
'use strict';

const INSTRUCTION_FILES = new Set(['agents.md', 'claude.md', 'context.md']);
const ENGINE_CONFIG_FILES = new Set(['opencode.json', 'opencode.jsonc']);

/**
 * Why a file is withheld from the snapshot, or null when it is kept.
 * @param {string} relPath posix-separated path relative to the tree root (callers normalise separators)
 * @returns {null|'secret'|'engine-config'|'instructions'|'git'}
 */
function withheldReason(relPath) {
  // Named mutant WITHHELDCASESENSITIVE: drop the toLowerCase() on the next line.
  const segments = String(relPath).toLowerCase().split('/').filter(Boolean);
  if (segments.includes('.git')) { return 'git'; }
  if (segments.includes('.opencode')) { return 'engine-config'; }
  const name = segments[segments.length - 1] || '';
  if (name.endsWith('.env') || name.endsWith('.envrc') || name.includes('.env.')) { return 'secret'; }
  if (ENGINE_CONFIG_FILES.has(name)) { return 'engine-config'; }
  if (INSTRUCTION_FILES.has(name)) { return 'instructions'; }
  return null;
}

module.exports = { withheldReason };
