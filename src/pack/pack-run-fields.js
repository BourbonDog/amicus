/**
 * What `pack save --from-run` may keep from a run's own documents.
 *
 * A council run.json and a fanout wave's metadata.json are files in the project tree, so anyone who
 * can write the tree can write them. Of the fields buildPackFromRun copies into a pack, the briefing
 * template is the one that is later resolved on disk: template/store.js :: resolveTemplate reads any
 * value containing a separator or ending in `.md` as a file path. Writers record the template's NAME
 * (the basename, sans `.md`), so a template from a run is kept only when it is a plain name; anything
 * else is dropped before validation can resolve it, with a fixed warning that repeats none of it.
 * Every other copied string (bench, chair, critic, lenses, options, model) is a name looked up in the
 * user's config, never a path, and loses its control and bidi characters (council/run-text.js) so the
 * errors and warnings that quote it print clean.
 */
'use strict';

const { sanitizeRunText } = require('../council/run-text');

/** A template NAME: the shape of a pack name (pack/pack-store.js), with no `.md` suffix. A leading
 *  letter or digit rules out `.`, `..` and hidden names; no separator, colon or space can appear. */
const TEMPLATE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const DROPPED_TEMPLATE_WARNING = 'Warning: the source run records a briefing template that is not a plain template name; the pack is saved without it.\n';

/** @param {unknown} v @returns {boolean} */
function isBareTemplateName(v) {
  return typeof v === 'string' && TEMPLATE_NAME_RE.test(v) && !/\.md$/i.test(v);
}

/**
 * The pack built from a run's documents, made safe to keep: a briefing template that is not a plain
 * name is removed (judged on the RAW value, before any character is stripped), then every string is
 * passed through sanitizeRunText.
 * @param {object} pack
 * @returns {{pack: object, droppedTemplate: boolean}}
 */
function fenceRunPack(pack) {
  const tpl = pack.briefing && pack.briefing.template;
  const droppedTemplate = tpl !== undefined && tpl !== null && !isBareTemplateName(tpl);
  const kept = { ...pack };
  if (droppedTemplate) { delete kept.briefing; }
  return { pack: sanitizeRunText(kept), droppedTemplate };
}

module.exports = { isBareTemplateName, fenceRunPack, DROPPED_TEMPLATE_WARNING };
