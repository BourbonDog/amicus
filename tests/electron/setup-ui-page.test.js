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
  const checkedRadio = {}; // group name -> the one checked radio, as in a browser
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
    if (el.type === 'radio') {
      if (el.checked) { checkedRadio[el.name] = el; }
      Object.defineProperty(el, 'checked', {
        get: () => checkedRadio[el.name] === el,
        set: (on) => { if (on) { checkedRadio[el.name] = el; } else if (el.checked) { checkedRadio[el.name] = null; } },
      });
    }
    at.appendChild(el);
    if (!selfClosed && !VOID.has(el.tagName)) { at = el; }
  }
  return document;
}

const flush = async () => { for (let i = 0; i < 20; i += 1) { await Promise.resolve(); } };
const remote = (channel, message) => new Error(`Error invoking remote method '${channel}': Error: ${message}`);

/** Open the page; `main` maps a channel to its handler. Returns the page and every invoke. */
async function openPage(main, options) {
  const html = buildSetupHTML(options);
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

describe('the saved default has no key', () => {
  const keys = (status) => ({ 'sidecar:get-api-keys': () => ({ status, hints: {}, imported: [] }) });

  test('clicking through keeps it, and the Review step names it, not another card', async () => {
    const disk = { default: 'gpt', aliases: {} };
    const page = await openPage({ ...mainWith(disk), ...keys({ google: true }) });
    await page.toReview();
    expect(page.document.querySelector('input[name="default-model"][value="gpt"]').disabled).toBe(true); // its key is gone
    expect(page.$('review-model').textContent).toBe('gpt');
    await page.finish();
    expect(page.sent('sidecar:save-config')[0].slice(0, 2)).toEqual([null, {}]);
    expect(disk).toEqual({ default: 'gpt', aliases: {} });
    expect(page.sent('sidecar:setup-done')).toEqual([['gpt', 1]]);
  });

  test('no key shows at all (.env could not be read): it is kept too', async () => {
    const disk = { default: 'gpt', aliases: {} };
    const page = await openPage({ ...mainWith(disk), ...keys({}) }, { initialPane: 'aliases' });
    page.$('back-btn').click();
    page.$('next-btn').click();
    page.$('next-btn').click();
    await flush();
    expect(page.$('review-model').textContent).toBe('gpt');
    await page.finish();
    expect(disk.default).toBe('gpt');
  });

  test('keys that could not be read are said to be unread, with the reason; otherwise nothing is said', async () => {
    const shown = async (unreadable) => {
      const page = await openPage({ ...mainWith({}), 'sidecar:get-api-keys': () => ({ status: {}, hints: {}, imported: [], unreadable }) });
      return page.$('import-notice').children.map((c) => c.textContent).join('');
    };
    expect(await shown('EBUSY: locked')).toMatch(/could not be read.*EBUSY: locked.*open setup again/);
    expect(await shown(null)).toBe('');
  });

  test('a card the user picks instead is saved', async () => {
    const disk = { default: 'gpt', aliases: {} };
    const page = await openPage({ ...mainWith(disk), ...keys({ google: true }) });
    page.$('next-btn').click();
    page.pick('gemini');
    page.$('next-btn').click();
    page.$('next-btn').click();
    await flush();
    expect(page.$('review-model').textContent).toBe('gemini');
    await page.finish();
    expect(disk.default).toBe('gemini');
  });

  test('a first run is still offered a card it has a key for', async () => {
    const page = await openPage({ ...mainWith({ aliases: {} }), ...keys({ anthropic: true }) });
    await page.toReview();
    expect(page.checked()).toBe('opus');
    await page.finish();
    expect(page.sent('sidecar:save-config')[0][0]).toBe('opus');
  });
});

describe('the default model offered with a saved key', () => {
  const rows = ['openai/gpt-a', 'openai/gpt-b'].map((id, i) => ({ id, name: id, contextLength: 1, pricePerMInput: 1, isPreselected: i === 0 }));
  /** Save an OpenAI key on a page whose set-provider-default answers with `apply`. */
  async function saveKey(apply) {
    const page = await openPage({
      ...mainWith({ default: 'gemini', aliases: {} }),
      'sidecar:validate-key': () => ({ valid: true }),
      'sidecar:save-key': () => ({ success: true, providerDefault: { preselectedId: rows[0].id, rows } }),
      'sidecar:set-provider-default': apply,
    });
    page.document.querySelector('.provider-btn[data-provider="openai"]').click();
    page.$('api-key-input').value = 'sk-test';
    page.$('test-btn').click();
    await flush();
    expect(page.$('status-msg').textContent).toContain('Saved');
    expect(page.sent('sidecar:set-provider-default')).toEqual([['openai', rows[0].id]]);
    return page;
  }

  test.each([
    ['refused', () => ({ success: false, error: CAUSE })],
    ['rejected', () => { throw remote('sidecar:set-provider-default', CAUSE); }],
  ])('a choice that is %s is reported: the key was saved, the default was not, and why', async (_name, apply) => {
    const page = await saveKey(apply);
    expect(page.notice()).toContain('OpenAI key was saved');
    expect(page.notice()).toContain('default model was not');
    expect(page.notice()).toContain(CAUSE);
    expect(page.notice()).not.toContain('remote method');
    expect(page.$('page-notice').children[0].className).toContain('notice-error');
  });

  test('a stored choice shows no notice, and clears the one of an earlier failure', async () => {
    let busy = true;
    const page = await saveKey(() => (busy ? { success: false, error: CAUSE } : { alias: 'openai', setAsDefault: false }));
    expect(page.notice()).not.toBe('');
    busy = false;
    const second = page.$('provider-default-list').querySelectorAll('input')[1];
    second.checked = true;
    second.dispatch('change');
    await flush();
    expect(page.sent('sidecar:set-provider-default')[1]).toEqual(['openai', rows[1].id]);
    expect(page.notice()).toBe('');
  });
});

// Issue 377: the web search key. It is no model key, so nothing that asks "is there a key?" may count it.
describe('the Parallel search key', () => {
  const HINT = 'made-up-' + '\u2022'.repeat(12);
  const KEY = 'made-up-parallel-key';
  const open = (main, hints = {}, status = {}) => openPage({
    ...mainWith({ aliases: {} }), 'sidecar:get-api-keys': () => ({ status, hints, imported: [] }), ...main,
  });
  const pickCard = (page, id = 'parallel') => page.document.querySelector(`.provider-btn[data-provider="${id}"]`).click();
  const notes = (page) => page.$('key-notes').children.map((c) => c.textContent);
  async function save(page) {
    pickCard(page);
    page.$('api-key-input').value = KEY;
    page.$('test-btn').click();
    await flush();
  }

  test('the Firecrawl card sits beside it, under one heading for both', async () => {
    const page = await open();
    const section = page.$('service-section');
    expect(section.querySelector('.service-heading').textContent).toBe('Web search and page reader (optional)');
    expect(section.querySelector('[data-provider="firecrawl"] .provider-name').textContent).toBe('Firecrawl (page reader)');
    pickCard(page, 'firecrawl');
    expect(page.$('api-key-input').placeholder).toBe('fc-...');
    expect(page.$('help-link').children[0].href).toBe('https://www.firecrawl.dev/app/api-keys');
  });

  test('each card says what its key is for', async () => {
    const page = await open();
    const desc = (id) => page.$('service-section').querySelector(`[data-provider="${id}"] .provider-desc`).textContent;
    expect(desc('parallel')).toBe('For web search and the page reader. Both work without a key; with one, use is billed to your Parallel account.');
    expect(desc('firecrawl')).toBe('Lets the page reader read failed pages and PDFs beyond the free daily limit, using your Firecrawl credits.');
  });

  test('is a card of its own, outside the model providers', async () => {
    const page = await open();
    expect(page.$('provider-list').querySelector('[data-provider="parallel"]')).toBeNull();
    expect(page.$('service-section').querySelector('[data-provider="parallel"]')).not.toBeNull();
    pickCard(page);
    expect(page.$('help-link').children[0].textContent).toBe('platform.parallel.ai');
    expect(page.$('help-link').children[0].href).toBe('https://platform.parallel.ai');
    expect(page.$('service-section').querySelector('#api-key-input')).not.toBeNull(); // the key box opens under the picked card
    pickCard(page, 'openai');
    expect(page.$('keys-step').querySelector('#api-key-input')).not.toBeNull();
  });

  test('a stored one shows its hint as the placeholder and a check mark, and Next stays off', async () => {
    const page = await open({ 'sidecar:test-stored-key': () => ({ valid: true, status: 200 }) }, { parallel: HINT });
    expect(page.$('check-parallel').textContent).toBe('\u2713');
    pickCard(page);
    expect([page.$('api-key-input').value, page.$('api-key-input').placeholder]).toEqual(['', HINT]);
    expect(page.$('next-btn').disabled).toBe(true);
    page.$('test-btn').click();
    await flush();
    expect(page.sent('sidecar:test-stored-key')).toEqual([['parallel']]);
    expect(page.$('status-msg').textContent).toContain('Stored key verified');
  });

  // Named mutant "SERVICECOUNTS" (setup-ui-keys-script.js): record the service in configuredKeys too.
  test('saving it alone leaves Next off, asks once, offers no default model, and shows what the main process says', async () => {
    const page = await open({ 'sidecar:save-key': () => ({ success: true, notes: ['One.', 'Two.'] }) });
    await save(page);
    expect(page.calls.filter((c) => /key$/.test(c[0]))).toEqual([['sidecar:save-key', 'parallel', KEY]]);
    expect(page.$('status-msg').textContent).toBe('Saved \u2713');
    expect(notes(page)).toEqual(['One.', 'Two.']);
    expect(page.$('check-parallel').textContent).toBe('\u2713');
    expect(page.$('api-key-input').placeholder).toBe(HINT);
    expect(page.$('next-btn').disabled).toBe(true);
    expect(page.$('provider-default-section').style.display).toBe('none');
  });

  test('the notes go when another card is picked, and never land on one', async () => {
    let answer;
    const page = await open({ 'sidecar:save-key': () => new Promise((r) => { answer = r; }) });
    await save(page);
    pickCard(page, 'openai');
    answer({ success: true, notes: ['One.'] });
    await flush();
    expect(notes(page)).toEqual([]);
    const second = await open({ 'sidecar:save-key': () => ({ success: true, notes: ['One.'] }) });
    await save(second);
    pickCard(second, 'openai');
    expect(notes(second)).toEqual([]);
  });

  test('a refused key shows the reason and no check mark', async () => {
    const page = await open({ 'sidecar:save-key': () => ({ success: false, error: 'Invalid API key (401)' }) });
    await save(page);
    expect(page.$('status-msg').textContent).toBe('Invalid API key (401)');
    expect(page.$('check-parallel').textContent).toBe('');
    expect(page.$('remove-btn').style.display).toBe('none');
  });

  test('beside a model key: it is not counted, and removing it leaves Next on and shows the notes', async () => {
    const page = await open({ 'sidecar:remove-key': () => ({ success: true, notes: ['Still set.'] }) }, { parallel: HINT }, { google: true });
    pickCard(page);
    page.$('remove-btn').click();
    await flush();
    expect(page.$('status-msg').textContent).toBe('Key removed');
    expect(notes(page)).toEqual(['Still set.']);
    expect(page.$('check-parallel').textContent).toBe('');
    expect(page.$('next-btn').disabled).toBe(false);
    await page.toReview();
    await page.finish();
    expect(page.$('review-keys').textContent).toBe('google \u2713');
    expect(page.sent('sidecar:setup-done')[0][1]).toBe(1);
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
