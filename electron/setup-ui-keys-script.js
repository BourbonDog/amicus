/**
 * Setup UI - Step 1 Key Management Script
 *
 * Returns the inline JS for provider selection, key input,
 * test/save, eye toggle, and remove handlers.
 * Extracted from setup-ui.js to keep file sizes under 300 lines.
 */

/**
 * Build the key management JS for inline inclusion in the wizard script
 * @returns {string} JavaScript source (no <script> tags)
 */
function buildKeysScript() {
  return `
  // Step 1: Provider selection & key management
  document.querySelectorAll('.provider-btn').forEach(function(btn) {
    btn.addEventListener('click', function() {
      var id = this.getAttribute('data-provider');
      var prov = providers.find(function(p) { return p.id === id; });
      if (!prov) { return; }
      selectedProvider = prov; showNotes([]);
      // Task 8: a picker rendered for the previously-selected provider is stale here.
      if (window.hideProviderDefaultPicker) { window.hideProviderDefaultPicker(); }
      document.querySelectorAll('.provider-btn').forEach(function(b) { b.classList.remove('selected'); });
      this.classList.add('selected');
      keySection.classList.add('visible');
      document.getElementById(prov.service ? 'service-section' : 'keys-step').appendChild(keySection); // under the card that was picked
      keyLabel.textContent = prov.name + ' API Key';
      keyInput.placeholder = prov.placeholder;
      if (keyHints[prov.id]) {
        // The masked hint (8 chars + bullets) is the PLACEHOLDER, never the
        // value. As the value it was sent as the key by Save & Test, and a
        // paste APPENDED to it; now typing replaces it, and Save & Test on the
        // empty box re-tests the stored key (testStoredKey below).
        keyInput.value = ''; keyInput.placeholder = keyHints[prov.id]; keyInput.type = 'password'; keyValid = false;
        setInputState('valid');
        statusMsg.textContent = 'Key configured \\u2714'; statusMsg.className = 'status-valid';
        removeBtn.style.display = '';
      } else {
        keyInput.value = ''; keyInput.type = 'password'; keyValid = false;
        setInputState(null);
        statusMsg.textContent = ''; statusMsg.className = '';
        removeBtn.style.display = 'none';
      }
      eyeBtn.classList.remove('active'); keyInput.focus();
      var a = document.createElement('a');
      a.href = prov.helpUrl; a.textContent = prov.helpLabel;
      helpLink.textContent = "Don't have a key? Get one at ";
      helpLink.appendChild(a);
      a.addEventListener('click', function(e) {
        e.preventDefault();
        if (window.sidecarSetup && window.sidecarSetup.openExternal) { window.sidecarSetup.openExternal(this.href); }
      });
    });
  });

  function setInputState(state) {
    keyInput.classList.remove('input-valid', 'input-invalid', 'input-testing');
    if (state) { keyInput.classList.add('input-' + state); }
  }

  // The user can pick another provider while a probe is in flight (only the
  // key buttons are disabled). So a click works on the provider it was MADE
  // for: the IPC calls and that provider's records (check mark, hint) use
  // it, and the shared box UI is touched only if it is still the one shown.
  // Reading selectedProvider after an await saved a key under whichever
  // provider was picked meanwhile. Council review of PR 288 (A1/D2).
  // Compared by ID, not object: switching away and back must still show the
  // verdict however the provider list is built (council round 2, A1/C1).
  function isShown(prov) { return !!selectedProvider && selectedProvider.id === prov.id; }
  function showVerdict(prov, text, cls, state) {
    if (!isShown(prov)) { return false; }
    statusMsg.textContent = text; statusMsg.className = cls; setInputState(state);
    return true;
  }

  // What the main process says beside the verdict of a web service's key (ipc-service-keys.js), one line each.
  function showNotes(lines) {
    var box = document.getElementById('key-notes');
    while (box.firstChild) { box.firstChild.remove(); }
    (lines || []).forEach(function(line) {
      var div = document.createElement('div');
      div.textContent = line; box.appendChild(div);
    });
  }

  // One key action at a time: while a test, a save or a Remove is in flight,
  // neither button can start another. A Remove landing under a stored-key
  // test left "Stored key verified" on a box whose key was gone (council
  // round 2 on PR 288, A2).
  function setBusy(on) { testBtn.disabled = on; removeBtn.disabled = on; }

  // An empty box on a provider that has a stored key: test THAT key, in the
  // main process. The renderer never holds it (only its masked hint), and
  // nothing is saved.
  async function testStoredKey(prov) {
    setBusy(true); testBtn.textContent = 'Testing...';
    statusMsg.textContent = ''; statusMsg.className = ''; setInputState('testing');
    try {
      var res = await window.sidecarSetup.invoke('sidecar:test-stored-key', prov.id);
      if (res && res.valid) {
        showVerdict(prov, 'Stored key verified \\u2713', 'status-valid', 'valid');
      } else {
        showVerdict(prov, (res && res.error) || 'Stored key failed the test', 'status-invalid', 'invalid');
      }
    } catch (_e) {
      showVerdict(prov, 'Connection failed', 'status-invalid', 'invalid');
    }
    setBusy(false); testBtn.textContent = 'Save \\u0026 Test';
  }

  testBtn.addEventListener('click', async function() {
    var prov = selectedProvider;
    if (!prov) { return; }
    var key = keyInput.value.trim();
    if (!key && keyHints[prov.id]) { await testStoredKey(prov); return; }
    if (!key) {
      statusMsg.textContent = 'Please enter an API key'; statusMsg.className = 'status-invalid';
      setInputState('invalid'); return;
    }
    setBusy(true); testBtn.textContent = 'Testing...'; showNotes([]);
    statusMsg.textContent = ''; statusMsg.className = ''; setInputState('testing');
    try {
      // A web service's key is tested once, by the save: the main process refuses a bad one, and a key it could not test is saved with a note.
      var res = prov.service ? { valid: true } : await window.sidecarSetup.invoke('sidecar:validate-key', prov.id, key);
      if (res.valid) {
        var saveResult = await window.sidecarSetup.invoke('sidecar:save-key', prov.id, key);
        // Issue 212: the main process validates again before it persists, so a save
        // can be REFUSED even after this probe passed (a key revoked between
        // the two calls, or a second probe that answered 401). Reporting
        // 'Saved' on a refusal -- which this branch did unconditionally, for
        // every failed save -- is exactly the silent credential loss issue
        // 212 is about, so the outcome of the save now decides what is shown.
        if (saveResult && saveResult.success === false) {
          if (showVerdict(prov, saveResult.error || 'Save failed', 'status-invalid', 'invalid')) { keyValid = false; }
        } else {
          // Next, the model cards and the key count read configuredKeys: model keys only.
          // Named mutant "SERVICECOUNTS": drop the condition; reddens tests/electron/setup-ui-page.test.js "saving it alone leaves Next off ...".
          if (!prov.service) { configuredKeys[prov.id] = true; }
          var c = document.getElementById('check-' + prov.id);
          if (c) { c.textContent = '\\u2713'; }
          // Same mask as env-raw-store.js :: maskKey.
          var shown = Math.max(0, Math.min(8, key.length - 4));
          keyHints[prov.id] = key.slice(0, shown) + '\\u2022'.repeat(Math.min(key.length - shown, 12));
          updateNextState();
          if (showVerdict(prov, 'Saved \\u2713', 'status-valid', 'valid')) {
            keyValid = true; validatedKey = key; showNotes(saveResult && saveResult.notes);
            // The NEW key's hint, so an emptied box says which key Save &
            // Test would re-test (council review of PR 288, D1).
            keyInput.placeholder = keyHints[prov.id];
            removeBtn.style.display = '';
            // Task 8: inline per-provider default picker beneath the just-saved key.
            if (window.renderProviderDefaultPicker) {
              window.renderProviderDefaultPicker(prov.id, prov.name, saveResult && saveResult.providerDefault);
            }
          }
        }
      } else {
        if (showVerdict(prov, res.error || 'Invalid key', 'status-invalid', 'invalid')) { keyValid = false; }
      }
    } catch (_e) {
      if (showVerdict(prov, 'Connection failed', 'status-invalid', 'invalid')) { keyValid = false; }
    }
    setBusy(false); testBtn.textContent = 'Save \\u0026 Test';
  });

  keyInput.addEventListener('input', function() {
    if (keyInput.type === 'text') { keyInput.type = 'password'; }
    if (keyValid && keyInput.value.trim() !== validatedKey) { keyValid = false; statusMsg.textContent = ''; setInputState(null); showNotes([]); }
    if (!keyInput.value.trim()) { statusMsg.textContent = ''; statusMsg.className = ''; setInputState(null); }
  });
  keyInput.addEventListener('keydown', function(e) { if (e.key === 'Enter') { testBtn.click(); } });

  eyeBtn.addEventListener('click', function() {
    if (keyInput.type === 'password') { keyInput.type = 'text'; eyeBtn.classList.add('active'); }
    else { keyInput.type = 'password'; eyeBtn.classList.remove('active'); }
    keyInput.focus();
  });

  removeBtn.addEventListener('click', async function() {
    var prov = selectedProvider;   // the provider this click was made for (see showVerdict)
    if (!prov) { return; }
    setBusy(true);
    try {
      var removed = await window.sidecarSetup.invoke('sidecar:remove-key', prov.id);
      if (removed && removed.success === false) { throw new Error(removed.error); }
      if (!prov.service) { delete configuredKeys[prov.id]; } // a local server may have the same id
      delete keyHints[prov.id];
      var c = document.getElementById('check-' + prov.id);
      if (c) { c.textContent = ''; }
      updateNextState();
      if (isShown(prov)) {
        keyInput.value = ''; keyInput.placeholder = prov.placeholder;
        keyInput.type = 'password'; keyValid = false; setInputState(null);
        statusMsg.textContent = (removed && removed.message) || 'Key removed'; statusMsg.className = 'status-testing';
        showNotes(removed && removed.notes);
        removeBtn.style.display = 'none';
        if (window.hideProviderDefaultPicker) { window.hideProviderDefaultPicker(); }
      }
    } catch (_e) {
      if (isShown(prov)) { statusMsg.textContent = (_e && _e.message) || 'Failed to remove'; statusMsg.className = 'status-invalid'; }
    }
    setBusy(false);
  });`;
}

module.exports = { buildKeysScript };
