/**
 * @module council/seat-web-search
 * Whether THIS council run's seats may search the web (#376, #375), and whether pages they cannot open may go to an
 * outside reader (#377). The settings themselves are utils/web-search.js's and utils/page-reader-setting.js's; this
 * module applies them to a run. Both doors decide here, so the CLI's line and the MCP tool's cannot disagree.
 */
'use strict';

const { resolveWebSearch, readAmicusConfig, webSearchNotice, webSearchOffNotice, webSearchRefusal } = require('../utils/web-search');
const { resolvePageReader, pageReaderNotice, pageReaderOffNotice } = require('../utils/page-reader-setting');
const { getConfigPath, getEffectiveAliases, loadConfig } = require('../utils/config');
const { listCuratedRoutes } = require('../utils/curated-models');
const { readCache } = require('../utils/model-catalog');
const { parseDescriptor } = require('../utils/model-descriptor');
const { isDirectProvider } = require('../utils/provider-registry');
const { normalizeIds, resolveSeatTools } = require('./seat-tools');

/**
 * Positive evidence that an id runs on a hosted provider; anything in doubt is false. A vendor named in the raw
 * `config.providers` never counts, whether amicus accepts the entry or skips it as invalid. A bare vendor with no
 * direct route is one amicus can only reach through OpenRouter, so an `openrouter/<vendor>/` id in the shipped list or
 * the cached catalog (a local file: no network) is its evidence.
 * @param {string|undefined} id @param {object} declared the raw `config.providers` @returns {boolean}
 */
function isHosted(id, declared) {
  const { vendor, isExplicitOpenRouter } = parseDescriptor(id); // no vendor: unresolved or malformed
  if (!vendor || Object.prototype.hasOwnProperty.call(declared, vendor)) { return false; }
  if (isExplicitOpenRouter || isDirectProvider(vendor)) { return true; }
  // Named mutant "ANYVENDORHOSTED": `return true` here; reddens tests/council/web-search-default.test.js "... does not count as hosted: off".
  const known = [...listCuratedRoutes().map((r) => r.model), ...((readCache() || {}).models || []).map((m) => m && m.id)];
  return known.some((k) => typeof k === 'string' && k.startsWith(`openrouter/${vendor}/`));
}

/**
 * True when a bench seat, the critic or the chair is known to run on a hosted provider. Reads the alias table, as
 * config.js :: classifyCouncilMembers does, not resolveModel, which repairs an empty alias by writing the config.
 * @param {{models?: string[], critic?: string|null, chair?: string}} run @returns {boolean}
 */
function hasHostedModel({ models, critic, chair }) {
  try {
    const aliases = getEffectiveAliases();
    const declared = (loadConfig() || {}).providers || {};
    return [...(models || []), critic, chair].some((name) => {
      const typed = typeof name === 'string' ? name.trim() : '';
      return isHosted(typed.includes('/') ? typed : aliases[typed], declared);
    });
  } catch { return false; } // evidence that cannot be read is no evidence. Named mutant "EVIDENCETHROWS": rethrow; reddens tests/council/web-search-default.test.js "evidence that cannot be read ...".
}

/**
 * The run's search service and page reader, or the refusal of a typed `websearch` that cannot be had. Reads the config
 * once: `vars` (never written to run.json) go to every engine the run starts, so a setting changed mid-run cannot split
 * them. The seats' tools are not known here: the engine uses AMICUS_PAGE_READER only for an agent that has webfetch.
 * A council that is local end to end is promised to run offline (README, PRIVACY), so the built-in default does not
 * reach one; the user's own choice (the config, an engine variable, a typed `websearch`) does.
 * @param {{tools?: string[]|null, models?: string[], critic?: string|null, chair?: string}} run
 * @returns {{service: 'parallel'|'exa'|null, problem: string|null, vars: Object<string,string>,
 *   pageReader: string|null, pageReaderProblem: string|null}|{refusal: string}} the refusal has no `Error: ` lead
 */
function settleWebSearch(run) {
  const read = readAmicusConfig();
  const resolved = resolveWebSearch({ read });
  const typed = normalizeIds(run.tools || []).includes('websearch');
  if (typed && !resolved.service) { return { refusal: webSearchRefusal(resolved, getConfigPath()) }; }
  // Named mutant "LOCALSEARCHES": make `offline` false; reddens tests/council/web-search-default.test.js
  // "by default: webfetch alone, no notice, no record".
  const offline = resolved.source === 'default' && !typed && !hasHostedModel(run);
  const service = offline ? null : resolved.service;
  // An explicit `pageReader` reaches an all-local council too: the user chose it.
  const reader = resolvePageReader({ ...read, webSearchService: service });
  const vars = { ...(offline ? {} : resolved.vars), ...(reader.setting && { AMICUS_PAGE_READER: reader.setting }) };
  return { service, problem: resolved.problem, vars, pageReader: reader.setting, pageReaderProblem: reader.problem };
}

/** @param {{seatTools?: string[], webSearch?: object|null}} run a settled run @returns {string|null} the service its seats search with */
function seatService({ seatTools, webSearch }) {
  return webSearch && (seatTools || []).includes('websearch') ? webSearch.service : null;
}

/** @param {{seatTools?: string[], webSearch?: object|null}} run @returns {object|null} the settled settings, when a seat can open a page */
function fetching({ seatTools, webSearch }) {
  // Named mutant "READERWITHOUTFETCH": drop the webfetch test; reddens tests/council/web-search-default.test.js "seats without webfetch ...".
  return webSearch && (seatTools || []).includes('webfetch') ? webSearch : null;
}

/**
 * The run's lines about web search and the page reader, joined by a newline, or null. Search: the service when a seat
 * can search, the problem when a task run lost its search to a bad setting. Page reader: who gets addresses when a seat
 * can open pages, or the bad value. A setting that is plainly off, and an --agent run (no `webSearch`), say nothing.
 * @param {{intent?: string, seatTools?: string[], webSearch?: object|null}} run @returns {string|null}
 */
function webSearchLine(run) {
  const service = seatService(run);
  const lost = run.intent === 'task' && run.webSearch && run.webSearch.problem;
  const search = service ? webSearchNotice(service, getConfigPath()) : lost ? webSearchOffNotice(lost) : null;
  const { pageReader, pageReaderProblem } = fetching(run) || {};
  const reader = pageReader ? pageReaderNotice(pageReader, getConfigPath())
    : pageReaderProblem ? pageReaderOffNotice(pageReaderProblem) : null;
  return [search, reader].filter(Boolean).join('\n') || null;
}

/** The run.json keys, each only when a seat has its tool. @returns {{webSearch?: 'parallel'|'exa', pageReader?: string}} */
function webSearchRecord(run) {
  const service = seatService(run);
  const { pageReader } = fetching(run) || {};
  return { ...(service && { webSearch: service }), ...(pageReader && { pageReader }) };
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
