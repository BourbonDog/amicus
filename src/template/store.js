// src/template/store.js
'use strict';

/**
 * @module template/store
 * F9 (v4.5): briefing templates are Markdown files in <configDir>/templates/
 * (peer of packs/). Name = basename sans .md. Built-ins are embedded strings,
 * shadowed by a same-named user file — exactly the built-in-bench precedent
 * (config.js getCouncilWithSource). No save/rm: your editor is the manager.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isRemoteRootText } = require('../utils/path-fence');

// Lazy so jest.doMock / AMICUS_CONFIG_DIR re-pointing works per-test.
function _getConfigDir() { return require('../utils/config').getConfigDir(); }

/**
 * v4.5 ships `review` only. `critique`/`refine` are {{input}}-centric and
 * arrive with composable waves (--input-from).
 */
const BUILTIN_TEMPLATES = Object.freeze({
  review: [
    '# Review briefing',
    '',
    'You are reviewing the artifact below against the caller\'s focus.',
    '',
    '## Focus',
    '',
    '{{prompt}}',
    '',
    '## Artifact ({{artifact_path}})',
    '',
    '{{artifact}}',
    '',
    '## Instructions',
    '',
    '- Ground every finding in the artifact text and cite its location.',
    '- Give each finding a severity: critical / major / minor / nit.',
    '- If you find nothing at a severity, say so explicitly.',
    '- End with a one-paragraph overall verdict.',
    '',
  ].join('\n'),
});

/** The refusal for a template path that names a network or device location. Fixed: no byte of the value. */
const REMOTE_TEMPLATE_REFUSAL = 'Error: a template path that names a network or device location is refused; use a local file or a template name.';

/** @returns {string} the user templates directory (peer of packs/) */
function templatesDir() {
  return path.join(_getConfigDir(), 'templates');
}

function hashText(text) {
  return crypto.createHash('sha256').update(text, 'utf-8').digest('hex').slice(0, 12);
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
}

/**
 * @param {string} nameOrPath - a path when it contains a path separator or
 *   ends in `.md`; otherwise a template name.
 * @returns {{name, path: string|null, text, hash, builtin: boolean} | {error: string}}
 */
/** Is `nameOrPath` a template PATH (resolveTemplate's rule), not a name? */
function isTemplatePath(nameOrPath) {
  const v = String(nameOrPath);
  return v.endsWith('.md') || v.includes('/') || v.includes(path.sep);
}

/** Template paths an MCP door already judged (mcp-pack-apply.js), mapped to the physical path it returned; set only while withJudgedPaths runs. */
let judgedPaths = null;
/**
 * Run fn with `map` (a template path as written -> the physical path a door returned for it): resolveTemplate
 * reads such a path at its physical path. Synchronous callers only.
 * @template T
 * @param {Map<string, string>|null} map
 * @param {() => T} fn
 * @returns {T}
 */
function withJudgedPaths(map, fn) {
  const prev = judgedPaths;
  judgedPaths = map;
  try { return fn(); } finally { judgedPaths = prev; }
}

function resolveTemplate(nameOrPath) {
  const v = String(nameOrPath);
  if (isTemplatePath(v)) {
    // Judged by its TEXT before any filesystem call (utils/path-fence.js :: isRemoteRootText): a value
    // can come from a pack file or a run, and no legitimate template lives behind a network or device path.
    if (isRemoteRootText(v)) { return { error: REMOTE_TEMPLATE_REFUSAL }; }
    const abs = judgedPaths && judgedPaths.has(v) ? judgedPaths.get(v) : path.resolve(v);
    let text;
    try {
      text = stripBom(fs.readFileSync(abs, 'utf-8'));
    } catch (err) {
      return { error: `Error: cannot read template ${v}: ${err.message}` };
    }
    return { name: path.basename(abs, '.md'), path: abs, text, hash: hashText(text), builtin: false };
  }
  const userFile = path.join(templatesDir(), `${v}.md`);
  try {
    const text = stripBom(fs.readFileSync(userFile, 'utf-8'));
    return { name: v, path: userFile, text, hash: hashText(text), builtin: false };
  } catch { /* fall through to built-ins */ }
  if (Object.prototype.hasOwnProperty.call(BUILTIN_TEMPLATES, v)) {
    const text = BUILTIN_TEMPLATES[v];
    return { name: v, path: null, text, hash: hashText(text), builtin: true };
  }
  return { error: `Error: Template '${v}' not found (looked in ${templatesDir()} and built-ins)` };
}

/** @returns {Array<{name, builtin: boolean, shadowed: boolean}>} name-sorted */
function listTemplates() {
  const out = new Map();
  for (const name of Object.keys(BUILTIN_TEMPLATES)) {
    out.set(name, { name, builtin: true, shadowed: false });
  }
  let entries = [];
  try { entries = fs.readdirSync(templatesDir()); } catch { /* no user dir yet */ }
  for (const f of entries) {
    if (!f.endsWith('.md')) { continue; }
    const name = path.basename(f, '.md');
    out.set(name, { name, builtin: false, shadowed: Object.prototype.hasOwnProperty.call(BUILTIN_TEMPLATES, name) });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = { templatesDir, resolveTemplate, isTemplatePath, withJudgedPaths, listTemplates, BUILTIN_TEMPLATES };
