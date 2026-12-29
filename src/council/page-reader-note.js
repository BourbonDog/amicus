'use strict';

/**
 * @module council/page-reader-note
 * Issue 377: the one note of a run about its page reader: the pages an outside service read and the refusals for too many
 * requests (`page-reader`), or that the reader never ran (`page-reader-not-loaded`). `kind: 'info'`: the seats still
 * answered. It counts what the recorded rows count (seat-sources.js) and never names an address.
 */
const { READERS: NAMES, plural } = require('./source-lines');
const { webSearchRecord } = require('./seat-web-search');
const { keyState, howToAdd } = require('./search-limited-note');
const { READERS } = require('../utils/sources-record');

/** Calls in which a reader refused, over all rows. */
const refusalsOf = (rows, id) => rows.reduce((n, row) => n + (row.readerLimited?.[id] || 0), 0);

/**
 * @param {{sources?: Array<?object>, seatTools?: string[], webSearch?: ?object}} o the run's options, after recordSeatSources set `sources`
 * @param {object} [env]
 * @returns {?object} a degrade input for `ctx.degrade.note`; null when there is nothing to say
 */
function pageReaderNote(o, env = process.env) {
  const rows = (o.sources || []).filter(Boolean);
  const pages = rows.flatMap(row => row.pages);
  const opened = pages.filter(p => p.status === 'opened');
  const read = READERS.map(id => [id, opened.filter(p => p.by === id).length]).filter(([, n]) => n);
  const limited = READERS.map(id => [id, refusalsOf(rows, id)]).filter(([, n]) => n);
  if (!read.length && !limited.length) {
    // The plugin marks every page it sees but one behind a sign-in, so no mark on any means it never ran; some without one says nothing.
    // Named mutant "NOTLOADEDONEPAGE": `every` for `some`; reddens tests/council/page-reader-note.test.js "pages opened and not one marked: ...".
    // Named mutant "NOTLOADEDOPENEDONLY": `opened` for `seen`; reddens tests/council/page-reader-note.test.js "every page failed and none shows that the reader was asked: it did not run".
    const seen = pages.filter(p => ![401, 407].includes(p.code));
    if (!webSearchRecord(o).pageReader || !seen.length || seen.some(p => p.by || p.tried)) { return null; }
    return { kind: 'info', channel: 'page-reader-not-loaded',
      what: 'The page reader did not run',
      why: 'the engine did not load amicus\'s page reader plugin, or it could not start. Known causes: an OpenCode config folder is not prepared (see "Engine prepared" and "Page reader" in `amicus doctor`), or OPENCODE_PURE is set, which turns plugins off',
      effect: 'Pages that failed or came back empty were not read another way' };
  }

  const readPages = read.reduce((n, [, count]) => n + count, 0);
  const what = [
    ...(readPages ? [`${plural(readPages, 'page was', 'pages were')} read through an outside page reader (${read.map(([id, n]) => `${NAMES[id]} ${n}`).join(', ')})`] : []),
    ...limited.map(([id, n]) => `${NAMES[id]} refused ${plural(n, 'page reader call', 'page reader calls')} for too many requests`),
  ].join('; ');
  const keys = limited.map(([id]) => [id, keyState(id, env)]);
  const why = keys.map(([id, { hasKey }]) => (hasKey ? `the ${NAMES[id]} account your key belongs to reached its limit`
    : `${NAMES[id]} takes only so many without a key, and a ${NAMES[id]} key of your own raises the limit`)).join('; ');
  const remedy = keys.filter(([, { hasKey, held }]) => !hasKey && !held).map(([id]) => howToAdd(id)).join('; ');
  const effect = [readPages && 'The seats got the reader\'s text', limited.length && 'some pages may not have been read'].filter(Boolean).join('; ');
  return { kind: 'info', channel: 'page-reader', what,
    why: why || `${readPages === 1 ? 'it' : 'they'} failed, came back nearly empty or ${readPages === 1 ? 'is a PDF' : 'are PDFs'}`,
    effect: effect[0].toUpperCase() + effect.slice(1),
    ...(remedy && { remedy }),
    data: { ...(read.length && { read: Object.fromEntries(read) }), ...(limited.length && { limited: Object.fromEntries(limited) }) } };
}

module.exports = { pageReaderNote };
