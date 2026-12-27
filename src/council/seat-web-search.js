/**
 * @module council/seat-web-search
 * Whether THIS council run's seats may search the web (#376, #375). The setting itself is utils/web-search.js's; this
 * module applies it to a run. Both doors decide here, so the CLI's line and the MCP tool's cannot disagree.
 */
'use strict';

const { resolveWebSearch, webSearchNotice, webSearchOffNotice, webSearchRefusal } = require('../utils/web-search');
const { getConfigPath, getEffectiveAliases } = require('../utils/config');
const { parseDescriptor } = require('../utils/model-descriptor');
const { isLocalProvider } = require('../utils/local-providers');
const { normalizeIds, resolveSeatTools } = require('./seat-tools');

/**
 * True when a bench seat, the critic or the chair is known to run on a hosted provider. A name that does not resolve
 * does not count. Reads the alias table, as config.js :: classifyCouncilMembers does, not resolveModel, which repairs
 * an empty alias by writing the config.
 * @param {{models?: string[], critic?: string|null, chair?: string}} run @returns {boolean}
 */
function hasHostedModel({ models, critic, chair }) {
  const aliases = getEffectiveAliases();
  return [...(models || []), critic, chair].some((name) => {
    const typed = typeof name === 'string' ? name.trim() : '';
    const { vendor } = parseDescriptor(typed.includes('/') ? typed : aliases[typed]); // no vendor: unresolved or malformed
    return !!vendor && !isLocalProvider(vendor);
  });
}

/**
 * The run's search service, or the refusal of a typed `websearch` that cannot be had. Reads the setting once.
 * A council that is local end to end is promised to run offline (README, PRIVACY), so the built-in default does not
 * reach one; the user's own choice (the config, an engine variable, a typed `websearch`) does.
 * @param {{tools?: string[]|null, models?: string[], critic?: string|null, chair?: string}} run
 * @returns {{service: 'parallel'|'exa'|null, problem: string|null}|{refusal: string}} the refusal has no `Error: ` lead
 */
function settleWebSearch(run) {
  const resolved = resolveWebSearch();
  const typed = normalizeIds(run.tools || []).includes('websearch');
  if (typed && !resolved.service) { return { refusal: webSearchRefusal(resolved, getConfigPath()) }; }
  // Named mutant "LOCALSEARCHES": make `offline` false; reddens tests/council/web-search-default.test.js
  // "by default: webfetch alone, no notice, no record".
  const offline = resolved.source === 'default' && !typed && !hasHostedModel(run);
  return { service: offline ? null : resolved.service, problem: resolved.problem };
}

/** @param {{seatTools?: string[], webSearch?: object|null}} run a settled run @returns {string|null} the service its seats search with */
function seatService({ seatTools, webSearch }) {
  return webSearch && (seatTools || []).includes('websearch') ? webSearch.service : null;
}

/**
 * The run's one line about web search, or null: the service when a seat can search, the problem when a task run lost
 * its search to a bad setting. A setting that is plainly off, and an --agent run (no `webSearch`), say nothing.
 * @param {{intent?: string, seatTools?: string[], webSearch?: object|null}} run @returns {string|null}
 */
function webSearchLine(run) {
  const service = seatService(run);
  if (service) { return webSearchNotice(service, getConfigPath()); }
  return run.intent === 'task' && run.webSearch && run.webSearch.problem ? webSearchOffNotice(run.webSearch.problem) : null;
}

/** The run.json key, only when a seat has the tool. @returns {{webSearch?: 'parallel'|'exa'}} */
function webSearchRecord(run) {
  const service = seatService(run);
  return service ? { webSearch: service } : {};
}

/**
 * The MCP door's half: its child's stderr is a file nobody reads, so the door settles the same question for itself.
 * @param {{agent?: string, intent?: string, tools: string[], models: string[], critic?: string|null, chair: string}} run
 * @returns {{refusal?: string, line?: string|null}}
 */
function mcpWebSearch(run) {
  if (run.agent) { return {}; }
  const webSearch = settleWebSearch(run);
  if (webSearch.refusal) { return webSearch; }
  const { tools } = resolveSeatTools({ intent: run.intent, optIn: run.tools, webSearch: !!webSearch.service });
  return { line: webSearchLine({ intent: run.intent, seatTools: tools, webSearch }) };
}

module.exports = { hasHostedModel, settleWebSearch, webSearchLine, webSearchRecord, mcpWebSearch };
