/**
 * @module council/tree-withheld
 * #307 step 3a: the one rule for which files a seat's tree snapshot leaves out. Pure; no filesystem.
 *
 * Withheld at every depth, names compared case-insensitively on every platform (by design: a seat
 * must not read `.ENV` because the host volume happens to be case-sensitive):
 * - 'git': any path with a `.git` segment
 * - 'engine-config': any path with a `.opencode` segment, and `opencode.json` / `opencode.jsonc`
 *   (a tree's engine config would merge into the engine's registered agents)
 * - 'secret': `*.env`, `*.env.*`, `*.envrc`; by exact name `.npmrc` `.netrc` `_netrc` `.pypirc` `.git-credentials` `.gitcookies`
 *   `.dockercfg` `.htpasswd` `.terraformrc` `.yarnrc` `.yarnrc.yml` `secrets.yml` `secrets.yaml` `secrets.json` `credentials.json`
 *   `id_rsa` `id_dsa` `id_ecdsa` `id_ed25519` (their `.pub` halves are kept); by extension `*.pem` `*.key` `*.p12` `*.pfx`
 *   `*.jks` `*.keystore` `*.tfvars` `*.tfvars.json` `*.tfstate` `*.tfstate.backup`; by path `.aws/credentials`, `.docker/config.json`,
 *   `.kube/config`, `.claude/settings.local.json`, and the whole `.ssh/`, `.gnupg/` and `.config/gcloud/` folders.
 *   `gradle.properties` is NOT withheld (owner ruling 2026-12-07: an ordinary build file in most projects)
 * - 'instructions': `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md` (owner ruling 2026-12-07)
 * - 'amicus-records' (#307 5b fix round 1): amicus's own records, so a seat cannot read Claude's review, a label
 *   map or an earlier verdict: `.claude/amicus_sessions/` whole; and any record folder found by what it holds
 *   (tree-records.js: a parsing amicus `run.json` / `verdict.json`, a `*-council[-N]` folder with `review-*.md`, or a
 *   folder named as amicus names a run folder, `council-` and 8 hex digits, holding a council writer's file), whatever
 *   its name. The name alone withholds nothing (council round 2 C2). A user's `council-notes` folder is kept.
 *   The run's own paths (`--out-dir`, `--claude-review`, `--coverage`) are excluded by tree-exclude.js.
 */
'use strict';

const INSTRUCTION_FILES = new Set(['agents.md', 'claude.md', 'context.md']);
/** The folder name amicus gives a run (`council-<runId>`, runId = 8 hex digits), lower-cased. */
const RUN_FOLDER = /^council-[0-9a-f]{8}$/;
const SECRET_NAMES = new Set(['.npmrc', '.netrc', '_netrc', '.pypirc', '.git-credentials', '.gitcookies', '.dockercfg', '.htpasswd', '.terraformrc', '.yarnrc', '.yarnrc.yml',
  'secrets.yml', 'secrets.yaml', 'secrets.json', 'credentials.json', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', 'id_ecdsa_sk', 'id_ed25519_sk']);
const SECRET_EXTENSIONS = ['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.tfvars', '.tfvars.json', '.tfstate', '.tfstate.backup'];
/** Secret files known by their last two path segments. */
const SECRET_TAILS = new Set(['.aws/credentials', '.docker/config.json', '.kube/config', '.claude/settings.local.json']);
const SECRET_FOLDERS = new Set(['.ssh', '.gnupg']);
const ENGINE_CONFIG_FILES = new Set(['opencode.json', 'opencode.jsonc']);

/**
 * Why a file is withheld from the snapshot, or null when it is kept.
 * @param {string} relPath posix-separated path relative to the tree root (callers normalise separators)
 * @param {{recordDirs?: Set<string>, recordFiles?: Set<string>, rootName?: string}} [ctx] from tree-records.js :: detectRecords:
 *   lower-case posix record folders (withheld whole) and record files (withheld alone: a record file at the source root);
 *   `rootName`: the source root's own folder name (tree-source-root.js :: rootNameOf), for the parent-segment rules
 * @returns {null|'secret'|'engine-config'|'instructions'|'git'|'amicus-records'}
 */
function withheldReason(relPath, ctx = {}) {
  // Named mutant WITHHELDCASESENSITIVE: drop the toLowerCase() on the next line.
  const segments = String(relPath).toLowerCase().split('/').filter(Boolean);
  if (segments.includes('.git')) { return 'git'; }
  if (segments.includes('.opencode')) { return 'engine-config'; }
  const folders = segments.slice(0, -1);
  // Council round 2 B1: the rules that name a parent segment are judged on the physical path, with the source root's own
  // folder name (ctx.rootName, tree-source-root.js) in front: `--tree-from ~/.aws` still withholds `credentials`.
  const phys = ctx.rootName ? [String(ctx.rootName).toLowerCase(), ...segments] : segments;
  const physFolders = phys.slice(0, -1);
  if (physFolders.some((f, i) => f === '.claude' && phys[i + 1] === 'amicus_sessions')) { return 'amicus-records'; }
  // The record folders come from tree-records.js (named mutant RECORDBYNAMEONLY lives there).
  const inRecordFolder = (f, i) => Boolean(ctx.recordDirs && ctx.recordDirs.has(segments.slice(0, i + 1).join('/')));
  if (folders.some(inRecordFolder) || (ctx.recordFiles && ctx.recordFiles.has(segments.join('/')))) { return 'amicus-records'; }
  const name = segments[segments.length - 1] || '';
  if (name.endsWith('.env') || name.endsWith('.envrc') || name.includes('.env.')) { return 'secret'; }
  // Named mutant CREDFILESCOPIED: delete the next three lines (common credential files are then copied).
  if (SECRET_NAMES.has(name) || SECRET_EXTENSIONS.some((x) => name.endsWith(x))) { return 'secret'; }
  if (folders.some((f) => SECRET_FOLDERS.has(f)) || physFolders.some((f, i) => f === '.config' && physFolders[i + 1] === 'gcloud')) { return 'secret'; }
  if (SECRET_TAILS.has(phys.slice(-2).join('/'))) { return 'secret'; }
  if (ENGINE_CONFIG_FILES.has(name)) { return 'engine-config'; }
  if (INSTRUCTION_FILES.has(name)) { return 'instructions'; }
  return null;
}

module.exports = { withheldReason, RUN_FOLDER };
