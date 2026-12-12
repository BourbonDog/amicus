#!/usr/bin/env node

/**
 * Drift gate for the CI alias map (.github/amicus-ci-aliases.json).
 *
 * `amicus models --check` does NOT cover these pins. That audit compares a
 * curated FAMILY entry against the flagship its `idPattern` resolves to live;
 * the bench aliases (glm/qwen/kimi) are flat CARDLESS entries with no pattern,
 * so all it can ask is whether the pinned id still EXISTS. It does — which is
 * exactly how a pin sits two releases behind while every gate stays green.
 *
 * This script asks the other question — is there a NEWER sibling of each pin? —
 * through `src/utils/model-id-siblings.js`, which also serves the alias review
 * engine (#238).
 * A sibling shares the pin's vendor path, its pre-version prefix and its
 * post-version suffix, and differs only in the version number. That keeps
 * tier/variant lines apart — `gpt-5.6-terra` is never compared against
 * `gpt-5.6-sol`, and `kimi-k3` is never compared against `kimi-k2.7-code`.
 *
 * A pin kept on purpose is a HOLD in .github/amicus-ci-alias-holds.json: it names
 * the alias, the pinned id, the one newer sibling it declines and the reason. A
 * held pin is printed every run but does not fail it. A hold covers only the
 * sibling it names, so a still newer release is drift again; a hold that no longer
 * matches the map or the catalog fails the run until it is removed. The holds live
 * in their own file because council-review.yml copies the alias map verbatim into
 * the runner's amicus config, and a hold is nothing that config needs.
 *
 * Usage:
 *   node scripts/check-ci-alias-pins.js           # exit 1 on drift, delisting or an unused hold
 *   node scripts/check-ci-alias-pins.js --json    # machine-readable report
 */

const { existsSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');

const MAP_PATH = resolve(__dirname, '..', '.github', 'amicus-ci-aliases.json');
const HOLDS_PATH = resolve(__dirname, '..', '.github', 'amicus-ci-alias-holds.json');
const HOLD_KEYS = ['alias', 'pinned', 'declined', 'reason', 'decided'];
const HOLD_REQUIRED = ['alias', 'pinned', 'declined', 'reason'];

const { parsePin, compareVersions, newestSibling } = require('../src/utils/model-id-siblings');

/**
 * @param {*} holds the `holds` value of the holds file
 * @returns {string[]} one message per malformed entry; empty when every entry is well formed
 */
function validateHolds(holds) {
  if (!Array.isArray(holds)) { return ['holds must be an array']; }
  const errors = [];
  holds.forEach((h, i) => {
    const at = `holds[${i}]`;
    if (!h || typeof h !== 'object' || Array.isArray(h)) { errors.push(`${at} is not an object`); return; }
    const parts = [];
    const absent = HOLD_REQUIRED.filter((k) => typeof h[k] !== 'string' || h[k].trim() === '');
    if (absent.length) { parts.push(`needs a non-empty ${absent.join(', ')}`); }
    const unknown = Object.keys(h).filter((k) => !HOLD_KEYS.includes(k));
    if (unknown.length) { parts.push(`has unknown key(s) ${unknown.join(', ')}`); }
    if (h.decided !== undefined && typeof h.decided !== 'string') { parts.push('decided must be a string'); }
    if (parts.length) { errors.push(`${at} ${parts.join('; ')}`); }
  });
  return errors;
}

/**
 * @param {string} path
 * @returns {Array<{alias:string, pinned:string, declined:string, reason:string, decided?:string}>}
 *   the file's holds; [] when the file does not exist. Throws on anything malformed.
 */
function loadHolds(path) {
  if (!existsSync(path)) { return []; }
  let doc;
  try {
    doc = JSON.parse(readFileSync(path, 'utf-8'));
  } catch (err) {
    throw new Error(`${path} is not valid JSON: ${err.message}`);
  }
  if (!doc || typeof doc !== 'object' || !Object.prototype.hasOwnProperty.call(doc, 'holds')) {
    throw new Error(`${path} has no holds array`);
  }
  const errors = validateHolds(doc.holds);
  if (errors.length) { throw new Error(`${path}: ${errors.join('; ')}`); }
  return doc.holds;
}

/**
 * @param {Object<string,string>} aliases alias -> pinned id
 * @param {string[]} catalogIds
 * @param {Array} [holds] validated holds (loadHolds)
 * @returns {{drift:Array, missing:Array, held:Array, unusedHolds:Array}}
 */
function auditPins(aliases, catalogIds, holds = []) {
  const known = new Set(catalogIds);
  const drift = [];
  const missing = [];
  const held = [];
  const used = new Set();
  for (const [alias, pinned] of Object.entries(aliases)) {
    if (!known.has(pinned)) { missing.push({ alias, pinned }); continue; }
    const newer = newestSibling(pinned, catalogIds);
    if (!newer) { continue; }
    const hold = holds.find((h) => h.alias === alias && h.pinned === pinned && h.declined === newer);
    if (hold) {
      used.add(hold);
      held.push({ alias, pinned, declined: newer, reason: hold.reason });
      continue;
    }
    drift.push({ alias, pinned, newer });
  }
  return { drift, missing, held, unusedHolds: holds.filter((h) => !used.has(h)) };
}

/** @param {{drift:Array, missing:Array, unusedHolds:Array}} report */
function exitCodeFor(report) {
  return report.missing.length + report.drift.length + report.unusedHolds.length > 0 ? 1 : 0;
}

/**
 * @param {{drift:Array, missing:Array, held:Array, unusedHolds:Array}} report
 * @param {number} checked how many aliases the map declares
 * @returns {string[]} the report's lines, as the workflow prints them
 */
function formatReport(report, checked) {
  const lines = [];
  for (const m of report.missing) {
    lines.push(`MISSING: ${m.alias} -> ${m.pinned} is not in the catalog (delisted?)`);
  }
  for (const d of report.drift) {
    lines.push(`DRIFTED: ${d.alias} -> ${d.pinned}  (newer sibling: ${d.newer})`);
  }
  for (const h of report.held) {
    lines.push(`HELD: ${h.alias} -> ${h.pinned}  (declined: ${h.declined}; ${h.reason})`);
  }
  for (const u of report.unusedHolds) {
    lines.push(`UNUSED HOLD: ${u.alias} -> ${u.pinned} declining ${u.declined} no longer matches the map or the catalog; remove it from .github/amicus-ci-alias-holds.json`);
  }
  if (exitCodeFor(report) === 0) {
    lines.push(report.held.length
      ? `No CI alias pin needs a bump: ${checked - report.held.length} current, ${report.held.length} held on purpose.`
      : `All ${checked} CI alias pins are current.`);
  }
  return lines;
}

async function main() {
  const json = process.argv.includes('--json');
  const map = JSON.parse(readFileSync(MAP_PATH, 'utf-8'));
  const aliases = (map && map.aliases) || {};
  const holds = loadHolds(HOLDS_PATH);
  const { getCatalog } = require('../src/utils/model-catalog');
  const catalog = await getCatalog();
  const ids = (Array.isArray(catalog) ? catalog : catalog.models || [])
    .map((m) => m && m.id).filter(Boolean);

  if (ids.length === 0) {
    console.error('Model catalog is empty — refresh it first (npm run refresh-models).');
    process.exit(2);
  }

  const checked = Object.keys(aliases).length;
  const report = auditPins(aliases, ids, holds);
  if (json) {
    console.log(JSON.stringify({ checked, ...report }, null, 2));
  } else {
    for (const line of formatReport(report, checked)) { console.log(line); }
  }
  process.exit(exitCodeFor(report));
}

if (require.main === module) {
  main().catch((err) => { console.error(err.message); process.exit(2); });
}

module.exports = {
  parsePin, compareVersions, newestSibling, auditPins,
  validateHolds, loadHolds, formatReport, exitCodeFor,
};
