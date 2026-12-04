// src/mcp-pack-check.js
'use strict';

/**
 * @module mcp-pack-check
 * A pack fills an MCP tool's arguments AFTER the tool's schema has judged the typed call
 * (`pack/pack-resolve.js :: applyPackToMcpInput`), and `pack/pack-validate.js` checks option NAMES
 * (and `thinking`'s vocabulary) only. So every argument a pack can fill on amicus_start,
 * amicus_fanout and amicus_council_run (the tools that take `pack`; each tool's parameter map
 * lists them) is judged here by the SAME schema a typed call meets (`mcp-tools.js :: getTools`),
 * strictly: zod never coerces, so a string where a boolean or a number is expected is refused.
 * The keys a pack supplies that a tool's schema does not declare (council's `template`, and the
 * `forward`ed `maxCost` and `template` of amicus_start and amicus_fanout) meet the types the pack
 * schema gives them (`schemas/pack.schema.json`; council's own `maxCost`). A key with no rule is
 * refused. The message names the pack, the pack field and the argument, never the value, through
 * the house sanitizer.
 */

const { collapseExcerpt } = require('./utils/text-sanitize');

/** The pack's own place for a CLI arg key (`pack/pack-resolve.js :: applyPackToArgs`). */
const PACK_PLACE = { models: 'bench', council: 'bench', template: 'briefing.template', chair: 'chair', critic: 'critic', lenses: 'lenses', model: 'model' };
const placeOf = (argKey) => PACK_PLACE[argKey] || `options.${argKey.replace(/-([a-z])/g, (m, c) => c.toUpperCase())}`;

/**
 * @param {string} toolName a tool that takes `pack`
 * @param {object} input the tool input after the pack merge
 * @param {{paramMap: object, forward?: object, packName: string}} opts the tool's pack parameter
 *   map, `applyPackToMcpInput`'s `forward`, and the resolved pack's name
 * @returns {string|null} the refusal, or null when every value meets its argument's rule
 */
function packInputError(toolName, input, { paramMap, forward = {}, packName }) {
  const { z } = require('zod');
  const tool = require('./mcp-tools').getTools().find((t) => t.name === toolName);
  const packOnly = { template: z.string().min(1), maxCost: z.number() };
  const refuse = (field, arg, rule) => collapseExcerpt(`Error: pack '${packName}' sets ${field} (for ${arg}), which does not meet that argument's rule: ${rule}`, 400);
  const shape = {}; const values = {}; const fields = {};
  const entries = [...Object.entries(paramMap).map(([key, e]) => [key, typeof e === 'string' ? e : e.argKey, input]),
    ...Object.keys(forward).map((key) => [key, key === 'maxCost' ? 'max-cost' : key, forward])];
  for (const [key, argKey, from] of entries) {
    const rule = (tool && tool.inputSchema[key]) || packOnly[key];
    if (!rule) { return refuse(placeOf(argKey), key, 'it has no rule'); }
    if (from[key] === undefined) { continue; }
    shape[key] = rule; values[key] = from[key]; fields[key] = placeOf(argKey);
  }
  const r = z.object(shape).safeParse(values);
  if (r.success) { return null; }
  const arg = String(r.error.issues[0].path[0]);
  return refuse(fields[arg], arg, r.error.issues[0].message);
}

module.exports = { packInputError };
