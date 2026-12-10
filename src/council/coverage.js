// src/council/coverage.js
'use strict';

/**
 * @module council/coverage
 * #307: the coverage record says what the council was shown. The caller declares
 * the size of the material (`--coverage <file.json>`, MCP `coverage`); the engine
 * adds what it knows itself (the briefing's size, the seat and judge tools, whether
 * the seats could read the project folder) and writes one record to run.json and
 * verdict.json. Reports and the Workspace fold print it through `coverageLine`,
 * the one rendering, so the surfaces cannot word it two ways.
 *
 * The record is a statement by the caller, not a measurement: nothing here
 * checks the numbers against a tree. What IS checked is that the file is
 * well-formed, so a typo cannot print as a fact (refused before any launch).
 */

const fs = require('fs');
const { safeFragment, collapseExcerpt } = require('../utils/text-sanitize');
const { judgeMaterial } = require('./briefing-fence');
const { sanitizeTree, treeSeatsClause, treeUnavailableClause } = require('./coverage-tree');

const INVALID = 'council_coverage_invalid';
/** What a valid file looks like, appended to every refusal so the message stands alone. */
const VALID_SHAPE = 'a valid file is JSON like {"bytesShown": 239995, "bytesTotal": 2853750, "filesShown": 60, "filesTotal": 521}, four whole numbers with each shown no larger than its total';
/** A coverage file is four numbers; anything larger is not one. */
const MAX_COVERAGE_FILE_BYTES = 8192;
const ACCESS = ['briefing-only', 'tree'];
const KEYS = ['bytesShown', 'bytesTotal', 'filesShown', 'filesTotal'];

const isCount = (n) => Number.isSafeInteger(n) && n >= 0;
const refusal = (detail) => ({ ok: false, message: `${INVALID}: ${detail}; ${VALID_SHAPE}` });

/**
 * Read and validate a `--coverage` file.
 * @param {string} file absolute path
 * @returns {{ok: true, declared: {bytesShown: number, bytesTotal: number, filesShown: number, filesTotal: number}}
 *   | {ok: false, message: string}}
 */
function readCoverageFile(file) {
  let text;
  try {
    if (fs.statSync(file).size > MAX_COVERAGE_FILE_BYTES) { return refusal(`${collapseExcerpt(file, 200)} is larger than ${MAX_COVERAGE_FILE_BYTES} bytes`); }
    text = fs.readFileSync(file, 'utf-8');
  } catch (e) { return refusal(`cannot read ${collapseExcerpt(file, 200)}: ${collapseExcerpt(e.message, 200)}`); }
  let doc;
  try { doc = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return refusal(`${collapseExcerpt(file, 200)} is not valid JSON`); }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) { return refusal('the file must hold one JSON object'); }
  for (const k of KEYS) {
    if (!isCount(doc[k])) { return refusal(`"${k}" must be a non-negative whole number`); }
  }
  if (doc.bytesShown > doc.bytesTotal) { return refusal('"bytesShown" is larger than "bytesTotal"'); }
  if (doc.filesShown > doc.filesTotal) { return refusal('"filesShown" is larger than "filesTotal"'); }
  return { ok: true, declared: { bytesShown: doc.bytesShown, bytesTotal: doc.bytesTotal, filesShown: doc.filesShown, filesTotal: doc.filesTotal } };
}

/** The MCP object's twin of readCoverageFile's checks: `null` when valid, else the refusal message. */
function checkDeclared(doc) {
  if (!doc || typeof doc !== 'object') { return refusal('coverage must be an object').message; }
  for (const k of KEYS) { if (!isCount(doc[k])) { return refusal(`"${k}" must be a non-negative whole number`).message; } }
  if (doc.bytesShown > doc.bytesTotal) { return refusal('"bytesShown" is larger than "bytesTotal"').message; }
  if (doc.filesShown > doc.filesTotal) { return refusal('"filesShown" is larger than "filesTotal"').message; }
  return null;
}

/**
 * What the run's Stage-2 judge bundle is prepared to carry of the briefing, in characters: `{shown, total}`, or null
 * when none was prepared (an empty briefing). Recorded at preflight: it says what the bundle is
 * prepared to carry, not that a judge ran. A review bundle is capped (briefing-fence.js ::
 * judgeMaterial, the one decision the bundle is built from); a task bundle carries the whole
 * briefing, so there shown equals total.
 * @param {{briefing?: string, intent?: string}} o run options
 * @returns {?{shown: number, total: number}}
 */
function judgeMaterialOf(o) {
  const m = judgeMaterial(o.briefing);
  if (m.total === 0) { return null; }
  return o.intent === 'task' ? { shown: m.total, total: m.total } : { shown: m.shown, total: m.total };
}

/**
 * Was the WHOLE material prepared for this run's judges? Source of the tally input's `meta.judgeMaterial`,
 * the flag that lets two agreeing peers lift a raiser's mark. A cut material does not count: judges that
 * were not given all of it cannot be taken to have checked what the raiser could not.
 */
// Named mutant "CUTSTILLLIFTS": `m !== null && m.shown === m.total` becomes `m !== null`; reddens tests/council/judge-material-run.test.js "a briefing over the cap leaves meta.judgeMaterial out, so a marked finding with two agrees stays Unchecked".
const judgesSawMaterial = (o) => { const m = judgeMaterialOf(o); return m !== null && m.shown === m.total; };

/**
 * The coverage record for a run.
 * @param {{briefing: string, seatTools?: string[], seatToolsLocal?: boolean, agent?: string, tree?: object}} o run options
 * @param {?{bytesShown: number, bytesTotal: number, filesShown: number, filesTotal: number}} declared
 * @returns {{access: string, tools: {seats: string[], judges: string[]}, parts: Array<object>}}
 */
function buildCoverage(o, declared) {
  const agent = o.agent ? [`agent:${o.agent}`] : null;
  const material = judgeMaterialOf(o);   // emit-when-shown: a run whose judges saw no material keeps the record it had
  return {
    access: (o.seatToolsLocal || o.agent || o.tree) ? 'tree' : 'briefing-only',
    tools: { seats: agent || (Array.isArray(o.seatTools) ? o.seatTools.slice() : []), judges: agent ? agent.slice() : (o.judgeTree === true ? [...require('./seat-dir').TREE_TOOL_IDS] : []) },
    parts: [{ briefingBytes: Buffer.byteLength(String(o.briefing || ''), 'utf8'),
      ...(declared ? { shown: { bytes: declared.bytesShown, files: declared.filesShown },
        total: { bytes: declared.bytesTotal, files: declared.filesTotal } } : {}),
      ...(material ? { judgeMaterial: material } : {}) }],
    ...(o.tree ? { tree: require('./seat-dir').treeRecord(o.tree) } : {}),   // #307 3a: emit-when-present, never the copy's path
  };
}

/**
 * Validate the preflight and write the record, once, before any launch.
 * @param {object} o run options (briefing, seatTools, seatToolsLocal, agent, runDir, coverageFile?)
 * @returns {{coverage: ?object, error: ?{code: string, message: string}}}
 */
function prepareCoverage(o) {
  let declared = null;
  if (o.coverageFile) {
    const r = readCoverageFile(o.coverageFile);
    if (!r.ok) { return { coverage: null, error: { code: 'BAD_ARGS', message: r.message } }; }
    declared = r.declared;
  }
  const coverage = buildCoverage(o, declared);
  o.coverage = coverage;   // read by run-finish.js :: finishRun for the verdict
  require('./run-state').checkpoint(o.runDir, { coverage });
  return { coverage, error: null };
}

// A tool name is a plain token (read, webfetch, agent:Plan); a hand-edited file cannot smuggle markup into a report through one.
const TOOL_NAME = /^[A-Za-z0-9_.:-]{1,64}$/;
const toolNames = (a) => Array.isArray(a) && a.length <= 16 && a.every((s) => typeof s === 'string' && TOOL_NAME.test(s));
const countPair = (p) => p === undefined || (!!p && typeof p === 'object' && isCount(p.bytes) && isCount(p.files));
const copyPair = (p) => (p ? { bytes: p.bytes, files: p.files } : undefined);
// shown and total come together and shown never exceeds total; the judge-material pair is two whole numbers, shown <= total
const pairsAgree = (p) => (!p.shown && !p.total) || (!!p.shown && !!p.total && p.shown.bytes <= p.total.bytes && p.shown.files <= p.total.files);
const materialPair = (m) => m === undefined || (!!m && typeof m === 'object' && isCount(m.shown) && isCount(m.total) && m.shown <= m.total);

/**
 * A clean copy of a coverage record from a document on disk, or null when it is not one.
 * The shape is validated, not trusted: accepted are the two known `access` values, two
 * arrays of short strings, and a non-empty `parts` of objects with numeric fields.
 * @param {*} c
 * @returns {?object}
 */
function sanitizeCoverage(c) {
  if (!c || typeof c !== 'object' || !ACCESS.includes(c.access)) { return null; }
  if (!c.tools || !toolNames(c.tools.seats) || !toolNames(c.tools.judges)) { return null; }
  if (!Array.isArray(c.parts) || c.parts.length === 0 || c.parts.length > 16) { return null; }
  const ok = c.parts.every((p) => !!p && typeof p === 'object' && isCount(p.briefingBytes) && countPair(p.shown) && countPair(p.total) && pairsAgree(p) && materialPair(p.judgeMaterial));
  if (!ok) { return null; }
  // Named mutant TREEDROPPEDONREADBACK: dropping this branch loses the tree on every rebuild.
  const tree = c.tree === undefined ? null : sanitizeTree(c.tree);
  return { access: c.access, tools: { seats: c.tools.seats.slice(), judges: c.tools.judges.slice() },
    parts: c.parts.map((p) => ({ briefingBytes: p.briefingBytes,
      ...(p.shown ? { shown: copyPair(p.shown) } : {}), ...(p.total ? { total: copyPair(p.total) } : {}),
      ...(p.judgeMaterial ? { judgeMaterial: { shown: p.judgeMaterial.shown, total: p.judgeMaterial.total } } : {}) })),
    ...(tree ? { tree } : {}) };
}

/**
 * The coverage a Stage-5 rebuild carries forward: the run folder's own verdict.json is the
 * only source, a foreign runId never leaks (the guard readPriorVerdictSurfaces uses:
 * `!runId || prior.runId === runId`), and absence yields null, so a rebuild preserves and
 * never invents. A separate function: verdict.js :: readPriorVerdictSurfaces is pinned to
 * return exactly {seatLoss, degrades}.
 * @param {string} runDir
 * @param {string} [runId]
 * @returns {?object}
 */
function readPriorVerdictCoverage(runDir, runId) {
  try {
    const prior = JSON.parse(require('../utils/run-file-read').readRunFile(require('path').join(runDir, 'verdict.json')));
    if (!runId || prior.runId === runId) { return sanitizeCoverage(prior.coverage); }
  } catch { /* no prior verdict.json, or unreadable: nothing to carry */ }
  return null;
}

/**
 * The `coverage` option for a Stage-5 rebuild (CLI `council verdict`, MCP `amicus_verdict`): the
 * caller's own argument when it is a usable record, else the run folder's prior verdict.json (under
 * readPriorVerdictCoverage's runId guard), else nothing. An invalid argument is dropped, never thrown on.
 * `runDir` is the folder the caller already vetted; omit it to read none.
 * @param {{argument?: *, runDir?: ?string, runId?: string}} args
 * @returns {{coverage: object}|{}} spread into buildVerdict's options
 */
function verdictCoverageOpts({ argument, runDir, runId } = {}) {
  const c = sanitizeCoverage(argument) || (runDir ? readPriorVerdictCoverage(runDir, runId) : null);
  return c ? { coverage: c } : {};
}

/** Group thousands with a comma, whatever the machine's locale. */
const num = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/**
 * The one line every surface prints, or null when `c` is not a coverage record.
 * @param {*} c
 * @returns {?string}
 */
function coverageLine(c) {
  const k = sanitizeCoverage(c);
  if (!k) { return null; }
  const treeLost = !k.tree && c.tree !== undefined;   // a tree that did not validate is still a copy, never the live folder
  const bytes = num(k.parts.reduce((n, p) => n + p.briefingBytes, 0));
  const sum = (key, f) => num(k.parts.reduce((n, p) => n + p[key][f], 0));
  const declared = k.parts.every((p) => p.shown && p.total);
  const shown = declared ? `shown ${sum('shown', 'bytes')} of ${sum('total', 'bytes')} bytes and ${sum('shown', 'files')} of ${sum('total', 'files')} files` : null;
  const names = (a) => a.map((s) => safeFragment(s)).sort().join(', ');
  // Owner ruling 2026-12-06: what was prepared for the judges of the material (recorded at preflight, so a run that stops before Stage 2 still carries it). A record without it prints what it always did.
  const seen = k.parts.filter((p) => p.judgeMaterial);
  const mShown = seen.reduce((n, p) => n + p.judgeMaterial.shown, 0);
  const mTotal = seen.reduce((n, p) => n + p.judgeMaterial.total, 0);
  // Named mutant "MATERIALALWAYS": `seen.length === 0` becomes `false`, so a record without judgeMaterial prints a zero-character material suffix; reddens tests/council/judge-material.test.js "a record without judgeMaterial prints exactly what it printed".
  const material = seen.length === 0 ? '' : (mShown === mTotal ? ', material prepared for judges in full' : `, material prepared for judges: ${num(mShown)} of ${num(mTotal)} characters`);
  const judges = `judges: ${k.tools.judges.length ? names(k.tools.judges) : 'no tools'}${material}`;
  if (k.access === 'tree' && (k.tree || treeLost)) {
    const tools = k.tools.seats.length ? names(k.tools.seats) : 'no tools'; // m8: the seats' real tools (webfetch included when opted in)
    return `Coverage: ${k.tree ? treeSeatsClause(k.tree, num, tools) : treeUnavailableClause(tools)}; briefing ${bytes} bytes; ${shown || 'totals not declared'}; ${judges}`;
  }
  if (k.access === 'tree') {
    return `Coverage: seats could read the project folder (${k.tools.seats.length ? names(k.tools.seats) : 'no tools'}); briefing ${bytes} bytes; ${shown || 'totals not declared'}; ${judges}`;
  }
  const seats = `seats: ${k.tools.seats.length ? names(k.tools.seats) : 'no tools'}`;
  // a web tool reaches past the briefing, so "briefing only" would overstate; a tool that only ships work (todowrite) does not
  const web = k.tools.seats.some((t) => t === 'webfetch' || t === 'websearch');
  return declared
    ? `Coverage: ${web ? 'briefing plus web tools' : 'briefing only'}, ${bytes} bytes; ${shown}; ${seats}; ${judges}`
    : `Coverage: not declared; the council saw ${web ? 'the briefing and what its web tools fetched' : 'the briefing only'} (${bytes} bytes${web ? ' of briefing' : ''}); ${seats}; ${judges}`;
}

/** The report model's header field: {coverage: <line>} for a verdict carrying a record, else {} (so a header without one is unchanged). */
function headerField(c) {
  const line = coverageLine(c);
  return line === null ? {} : { coverage: line };
}

module.exports = { verdictCoverageOpts, headerField, readCoverageFile, checkDeclared, buildCoverage, prepareCoverage, sanitizeCoverage,
  readPriorVerdictCoverage, coverageLine, judgeMaterialOf, judgesSawMaterial, INVALID };
