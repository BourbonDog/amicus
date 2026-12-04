// src/mcp-pack-apply.js
'use strict';

/**
 * @module mcp-pack-apply
 * The one place an MCP tool applies a `pack` and builds its pack refusals (amicus_start,
 * amicus_fanout, amicus_council_run). In order: the pack's lists are judged as lists of the tool
 * schema's item type (`mcp-pack-check.js :: packListError`), then the merge shared with the CLI runs
 * unchanged (`pack/pack-resolve.js :: applyPackToMcpInput`), then every value the merge wrote meets the
 * tool's own schema (`mcp-pack-check.js :: packInputError`).
 *
 * A refusal returned to an MCP caller names the pack, the field and the rule, never a value from the
 * pack file: the pack-store, pack-validate and pack-forward refusals (whose CLI wording quotes values
 * and is pinned by their own tests) are mapped here to a value-free form. Every validation error is
 * matched against a fixed list; one that matches none becomes "a field is invalid".
 */

const { collapseExcerpt } = require('./utils/text-sanitize');

const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i; // pack/pack-validate.js :: NAME_RE
const labelOf = (name) => (typeof name === 'string' && NAME_RE.test(name) ? `pack '${name}'` : 'the pack');

/** pack-validate's errors (each as one string) to their value-free form; null for a fixed text kept as it is. */
const VALUE_FREE = [
  [/^schemaVersion must be 1 \(got .*\)$/s, 'schemaVersion must be 1'],
  [/^type must be 'pack' \(got .*\)$/s, "type must be 'pack'"],
  [/^invalid pack name .*$/s, 'the name is not a valid pack name'],
  [/^version must be semver-shaped \(got .*\)$/s, 'version must be semver-shaped'],
  [/^kind must be one of ([a-z|]+) \(got .*\)$/s, 'kind must be one of $1'],
  [/^field .* is not valid for kind .*$/s, 'a field is not valid for this kind'],
  [/^unknown option .* for kind .*$/s, 'an option is not known for this kind'],
  [/^unresolvable model .*$/s, 'model does not resolve to an alias or a provider/model id'],
  [/^bench names unknown council .*$/s, 'bench names an unknown council'],
  [/^unresolvable bench member\(s\): .*$/s, 'a bench member does not resolve to an alias or a provider/model id'],
  [/^chair .* is a bench seat — the chair must not review$/s, 'chair is a bench seat — the chair must not review'],
  [/^critic .* must be one of the bench seats$/s, 'critic must be one of the bench seats'],
  [/^options must be an object$/, null],
  [/^options\.thinking must be one of: [a-z, ]+$/, null],
  [/^solo pack requires model$/, null],
  [/^critic and lenses are mutually exclusive$/, null],
  [/^lenses needs exactly one lens per seat \(\d+ seats, got \d+\)$/, null],
  [/^bench must be a council name or an array of 2\+ members$/, null],
  [/^briefing\.template does not resolve$/, null],
];

/** @param {string} e one pack-validate error @returns {string} its value-free form */
function valueFreeError(e) {
  for (const [re, to] of VALUE_FREE) {
    if (re.test(e)) { return to === null ? e : e.replace(re, to); }
  }
  return 'a field is invalid';
}

/**
 * A pack refusal (`{code, message, hint}` from the merge or from pack-forward) as an MCP caller sees it.
 * @param {{code: string, message: string, hint: (string|null)}} error
 * @param {{packRef?: string, expectedKind?: string, packName?: string}} ctx `packName` is the validated pack name (pack-forward refusals)
 * @returns {{code: string, message: string, hint: (string|null)}}
 */
function mcpPackError(error, { packRef, expectedKind, packName }) {
  const { ERROR_CODES } = require('./utils/error-doc');
  const msg = String(error && error.message);
  const out = (message) => ({ code: error.code, message: collapseExcerpt(message, 600), hint: error.hint || null });
  if (error.code === ERROR_CODES.PACK_KIND_MISMATCH) {
    const rp = require('./pack/pack-store').readPack(packRef);
    const kind = rp.pack && require('./pack/pack-validate').KINDS.includes(rp.pack.kind) ? `kind '${rp.pack.kind}'` : 'of another kind'; // a known kind is vocabulary, not a value
    return out(`Error: ${labelOf(rp.pack && rp.pack.name)} is ${kind}; this tool accepts kind '${expectedKind}' (make two packs if you want both shapes)`);
  }
  if (/ is not valid JSON/.test(msg)) { return out('Error: the pack file is not valid JSON'); }
  if (/ declares name .* which does not match its filename/s.test(msg)) { return out('Error: the pack file declares a name that does not match its filename — rename one of them'); }
  if (/ sets an invalid max-cost /.test(msg)) {
    return out(`Error: ${labelOf(packName)} sets options.maxCost (for max-cost), which must be a positive number`);
  }
  if (/ failed validation: /.test(msg)) {
    const rp = require('./pack/pack-store').readPack(packRef);
    if (rp.error) { return out('Error: the pack failed validation'); }
    const v = require('./pack/pack-validate').validatePack(rp.pack, { mode: 'run' });
    const errors = v.ok ? ['a field is invalid'] : v.errors.map(valueFreeError);
    return out(`Error: ${labelOf(rp.pack.name)} failed validation: ${errors.join('; ')}`);
  }
  return error; // not found / unreadable / not a pack object: no value from the pack file in the text
}

/**
 * Apply `packRef` to an MCP tool's `input` (mutated, as `applyPackToMcpInput` does).
 * @param {{toolName: string, packRef: string, expectedKind: string, input: object, paramMap: object}} opts
 * @returns {{packRecord: object, notices: string[], forward: object}|{error: {code, message, hint}}}
 */
function applyPackForMcp({ toolName, packRef, expectedKind, input, paramMap, readRoots }) {
  const { ERROR_CODES } = require('./utils/error-doc');
  const { packListError, packInputError } = require('./mcp-pack-check');
  const invalid = (message) => ({ error: { code: ERROR_CODES.PACK_INVALID, message, hint: null } });
  const rp = require('./pack/pack-store').readPack(packRef);
  // A failed first read ends the call: reading again would apply a pack whose template no door judged.
  if (rp.error) { return { error: mcpPackError({ code: ERROR_CODES.PACK_NOT_FOUND, message: rp.error, hint: 'amicus pack list' }, { packRef, expectedKind }) }; }
  { const le = packListError(toolName, rp.pack); if (le) { return invalid(le); } }
  const tj = judgeTemplate(rp, readRoots); // a template PATH in the pack: through the same door as the other MCP-read files
  if (tj.error) { return invalid(tj.error); }
  const store = require('./template/store');
  const pr = store.withJudgedPaths(tj.map, () => require('./pack/pack-resolve').applyPackToMcpInput({ packRef, expectedKind, input, paramMap }));
  if (pr.error) { return { error: mcpPackError(pr.error, { packRef, expectedKind }) }; }
  if (tj.map) { // every later read of the template (pack-forward, applyTemplate, the child's --template) uses the physical path
    const [[ref, physical]] = [...tj.map];
    if (input.template === ref) { input.template = physical; }
    if (pr.forward && pr.forward.template === ref) { pr.forward.template = physical; }
  }
  if (rp.hash !== pr.packRecord.hash) { return invalid(`Error: ${labelOf(pr.packRecord.name)} changed while it was being read; run the call again`); }
  const pe = packInputError(toolName, input, { paramMap, forward: pr.forward, packName: pr.packRecord.name });
  return pe ? invalid(pe) : pr;
}

/**
 * A pack's `briefing.template`, when it is a PATH, through mcp-path-door.js (kind 'file', mcpReadRoots); a
 * template NAME is left alone. The refusal names no entry: the value came from the pack file.
 * @returns {{map: Map<string,string>|null} | {error: string}}
 */
function judgeTemplate(rp, readRoots) {
  const ref = !rp.error && rp.pack && rp.pack.briefing && rp.pack.briefing.template;
  if (typeof ref !== 'string' || !ref || !require('./template/store').isTemplatePath(ref)) { return { map: null }; }
  const door = require('./mcp-path-door');
  const d = door.agentPath(ref, { label: 'briefing.template', roots: readRoots || door.mcpReadRoots({}), named: false });
  return d.ok ? { map: new Map([[ref, d.physical]]) } : { error: `Error: ${labelOf(rp.pack.name)}: ${d.message}` };
}

module.exports = { applyPackForMcp, mcpPackError };
