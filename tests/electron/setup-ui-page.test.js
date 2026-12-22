'use strict';

/**
 * The setup page as a whole: the real HTML and its real inline script over the
 * fake DOM, with the main process (window.sidecarSetup.invoke) as the only
 * double. Covers what the page SAYS and what Finish SENDS when config.json could
 * not be read, was changed elsewhere, or could not be saved. The per-function
 * harnesses in setup-ui.test.js cannot see those: they span init, the step
 * change that auto-picks a card, the Review step and the Finish button.
 */

const { createFakeDocument } = require('../helpers/fake-dom');
const { buildSetupHTML } = require('../../electron/setup-ui');

const VOID = new Set(['META', 'INPUT', 'BR', 'PATH', 'HR', 'IMG']);

/** Build the page's elements in a fake document. The HTML is ours and well-formed. */
function loadBody(html) {
  const { document, body } = createFakeDocument();
  const src = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script>'));
  let at = body;
  for (const [, close, tag, attrs, selfClosed, text] of src.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g)) {
    if (text !== undefined) { if (text.trim()) { at.textContent += text.trim(); } continue; }
    if (close) { at = at.parentNode; continue; }
    const el = document.createElement(tag);
    for (const [, name, value = ''] of attrs.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) {
      el.setAttribute(name, value);
      if (name === 'class') { el.className = value; }
      if (['checked', 'disabled', 'hidden', 'selected', 'open'].includes(name)) { el[name] = true; }
      if (['value', 'type', 'name'].includes(name)) { el[name] = value; }
    }
    at.appendChild(el);
    if (!selfClosed && !VOID.has(el.tagName)) { at = el; }
  }
  return document;
}

const flush = async () => { for (let i = 0; i < 20; i += 1) { await Promise.resolve(); } };
const remote = (channel, message) => new Error(`Error invoking remote method '${channel}': Error: ${message}`);

/** Open the page; `main` maps a channel to its handler. Returns the page and every invoke. */
async function openPage(main) {
  const html = buildSetupHTML();
  const document = loadBody(html);
  const calls = [];
  const handlers = {
    'sidecar:get-api-keys': () => ({ status: { openrouter: true, google: true }, hints: {}, imported: [] }),
    'sidecar:get-catalog': () => ({ models: [], fetchedAt: null }),
    'sidecar:get-alias-review': () => ({ proposals: [], catalogAvailable: false, fetchedAt: null, fresh: false, freshUntil: null, gatedIds: [] }),
    ...main,
  };
  const window = {
    addEventListener: () => {},
    sidecarSetup: {
      invoke: async (channel, ...args) => { calls.push([channel, ...args]); return handlers[channel] ? handlers[channel](...args) : undefined; },
    },
  };
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', 'CSS', html.match(/<script>([\s\S]*)<\/script>/)[1])(window, document, { escape: String });
  await flush();
  const $ = (id) => document.getElementById(id);
  const text = (el) => [el.textContent, ...el.children.map(text)].join(' ');
  return {
    document, calls, $,
    checked: () => (document.querySelector('input[name="default-model"]:checked') || { value: null }).value,
    notice: () => text($('page-notice') || { textContent: '', children: [] }).replace('\u00d7', '').trim(),
    pick: (alias) => {
      document.querySelectorAll('input[name="default-model"]').forEach((r) => { r.checked = r.value === alias; });
      document.querySelector('input[name="default-model"]:checked').dispatch('change');
    },
    toReview: async () => { for (let i = 0; i < 3; i += 1) { $('next-btn').click(); await flush(); } },
    finish: async () => { $('finish-btn').click(); await flush(); },
    sent: (channel) => calls.filter((c) => c[0] === channel).map((c) => c.slice(1)),
  };
}

/** A main process over an in-memory config, answering save-config as ipc-setup.js does. */
function mainWith(disk) {
  return {
    'sidecar:get-config': () => JSON.parse(JSON.stringify(disk)),
    'sidecar:save-config': (def, writes) => {
      if (def) { disk.default = def; }
      for (const [k, v] of Object.entries(writes)) { if (v === null) { delete disk.aliases[k]; } else { disk.aliases[k] = v; } }
      return { success: true, default: disk.default };
    },
  };
}
const CAUSE = 'Could not read C:/x/config.json (EBUSY: busy), so nothing was written to it. Try again.';
const unreadable = (disk) => ({
  ...mainWith(disk),
  'sidecar:get-config': () => { throw remote('sidecar:get-config', CAUSE); },
});

describe('Finish reports the default that is on disk', () => {
  test('normal: a restored card is not re-sent, and setup-done names it', async () => {
    const page = await openPage(mainWith({ default: 'gemini', aliases: {} }));
    await page.toReview();
    expect(page.$('review-model').textContent).toBe('gemini');
    await page.finish();
    expect(page.sent('sidecar:save-config')[0][0]).toBeNull();
    expect(page.sent('sidecar:setup-done')).toEqual([['gemini', 2]]);
    expect(page.notice()).toBe('');
  });

  test('normal: a saved default with no card on the page is kept, not replaced by the first available card', async () => {
    const disk = { default: 'mine', aliases: { mine: 'openrouter/acme/model-1.0' } };
    const page = await openPage(mainWith(disk));
    await page.toReview();
    expect(page.checked()).toBeNull();
    expect(page.$('review-model').textContent).toBe('mine');
    await page.finish();
    expect(disk.default).toBe('mine');
    expect(page.sent('sidecar:setup-done')).toEqual([['mine', 2]]);
  });

  test('a first run still offers a card, saves it and reports it', async () => {
    const page = await openPage(mainWith({ aliases: {} }));
    await page.toReview();
    const card = page.checked();
    expect(card).toBeTruthy();
    await page.finish();
    expect(page.sent('sidecar:save-config')[0][0]).toBe(card);
    expect(page.sent('sidecar:setup-done')).toEqual([[card, 2]]);
  });

  test('changed elsewhere while the page was open: the new default stands and is the one reported', async () => {
    const disk = { default: 'gemini', aliases: {} };
    const page = await openPage(mainWith(disk));
    disk.default = 'opus';
    await page.toReview();
    await page.finish();
    expect(disk.default).toBe('opus');
    expect(page.sent('sidecar:setup-done')).toEqual([['opus', 2]]);
  });
});

describe('the config could not be read', () => {
  test('the page says so with the cause, and presents no card as the current or chosen default', async () => {
    const disk = { default: 'mine', aliases: {} };
    const page = await openPage(unreadable(disk));
    expect(page.notice()).toContain(CAUSE);
    expect(page.notice()).not.toContain('remote method');
    await page.toReview();
    expect(page.checked()).toBeNull();
    expect(page.document.querySelectorAll('.write-preview-active')).toHaveLength(0);
    expect(page.$('review-model').textContent).toMatch(/could not be read/);
    await page.finish();
    expect(page.sent('sidecar:save-config')[0].slice(0, 2)).toEqual([null, {}]);
    expect(page.sent('sidecar:setup-done')).toEqual([['mine', 2]]);
  });

  test('a card the user then picks is a choice: sent, and reported', async () => {
    const page = await openPage(unreadable({ default: 'mine', aliases: {} }));
    page.pick('gemini');
    await page.toReview();
    await page.finish();
    expect(page.sent('sidecar:save-config')[0][0]).toBe('gemini');
    expect(page.sent('sidecar:setup-done')).toEqual([['gemini', 2]]);
  });
});

test('a failed Finish shows the reason, re-enables the button and does not report completion', async () => {
  const main = mainWith({ default: 'gemini', aliases: {} });
  main['sidecar:save-config'] = () => { throw remote('sidecar:save-config', CAUSE); };
  const page = await openPage(main);
  await page.toReview();
  await page.finish();
  await page.finish();
  expect(page.notice().split(CAUSE)).toHaveLength(2);        // shown once, not stacked per attempt
  expect(page.$('finish-btn').disabled).toBe(false);
  expect(page.sent('sidecar:setup-done')).toEqual([]);
});
