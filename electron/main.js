/**
 * Amicus Electron Shell - v3
 *
 * Uses WebContentsView to split the window into two physical areas:
 *   - Top: OpenCode Web UI (gets its own viewport, no CSS conflicts)
 *   - Bottom 40px: Amicus toolbar (branding, task ID, timer, fold button)
 *
 * Supports two modes via AMICUS_MODE env var:
 *   - 'sidecar' (default): OpenCode conversation with fold toolbar
 *   - 'setup': API key configuration form
 *
 * Spec Reference: §4.4 Electron Wrapper
 */

// Programs are looked up on PATH, never in the current folder (src/utils/exe-search-guard.js).
require('../src/utils/exe-search-guard').applyExeSearchGuard();
const { app, BrowserWindow, WebContentsView, globalShortcut, ipcMain, screen } = require('electron');
const path = require('path');
const { logger } = require('../src/utils/logger');
const { buildToolbarHTML, TOOLBAR_H, getBrandName } = require('./toolbar');
const { createFoldHandler } = require('./fold');
const { createCloseGuard } = require('./close-guard');
const { registerSetupHandlers } = require('./ipc-setup');
const { computeWindowPosition } = require('./window-position');
const { attachLoadFailsafe, buildLoadErrorHTML } = require('./load-failsafe');
const { buildSessionRoute } = require('./session-route');
const { buildOpencodeThemeCSS } = require('./opencode-theme');
const { TOKENS } = require('../src/design/tokens');
const {
  isPrivilegedSender,
  isAllowedContentNavigation,
  handleFatalException,
} = require('./ipc-guard');

const ICON_PATH = path.join(__dirname, 'assets', 'icon.png');

// ============================================================================
// EPIPE Error Handling
// ============================================================================

process.stdout.on('error', (err) => {
  if (err.code === 'EPIPE') { return; }
  console.error('stdout error:', err);
});
process.stderr.on('error', (err) => {
  if (err.code === 'EPIPE') { return; }
});
process.on('uncaughtException', (err) => {
  // EPIPE stays a benign no-op; any other uncaught exception is logged and then
  // quits the app so a genuinely unexpected error cannot leave a wedged,
  // invisible shell hanging in the background (L10).
  handleFatalException(err, { quit: () => app.quit() });
});
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection:', reason);
});

// ============================================================================
// Configuration from Environment (set by src/sidecar/start.js)
// ============================================================================

const MODE = process.env.AMICUS_MODE || 'sidecar';
const TASK_ID = process.env.AMICUS_TASK_ID || 'unknown';
const MODEL = process.env.AMICUS_MODEL || 'unknown';
const CWD = process.env.AMICUS_CWD || process.cwd();
// The directory the OpenCode session was actually scoped to (#45). Set by the
// interactive launcher as canonicalProjectPath(--cwd) so the Web-UI route is
// built from the SAME directory createSession used. Falls back to CWD for
// back-compat with launchers that predate this env var.
const SESSION_DIRECTORY = process.env.AMICUS_SESSION_DIRECTORY || CWD;
const CLIENT = process.env.AMICUS_CLIENT || 'code-local';
const OPENCODE_PORT = parseInt(process.env.AMICUS_OPENCODE_PORT || '4096', 10);
const OPENCODE_SESSION_ID = process.env.AMICUS_SESSION_ID;
const FOLD_SHORTCUT = process.env.AMICUS_FOLD_SHORTCUT || 'CommandOrControl+Shift+F';
const WINDOW_POSITION = process.env.AMICUS_WINDOW_POSITION || 'right';
// 15b.3: per-run fold nonce (#BL-7 residual). Set by the interactive launcher
// (src/sidecar/interactive-process.js buildElectronEnv) from the SAME value
// baked into the system prompt's fold instruction. undefined when a launcher
// predates this env var — fold.js then falls back to a freshly generated nonce
// (createFoldHandler: `state.nonce || generateFoldNonce()`), NOT the legacy bare
// marker. That's safe here because the GUI fold write is exit-code driven, not
// marker-detected, so an un-advertised fallback nonce can't be exploited.
const FOLD_NONCE = process.env.AMICUS_FOLD_NONCE;
// v4.4 Council Workspace mode (AMICUS_MODE=council-workspace). Set by
// src/sidecar/workspace-window.js; PROJECT defaults to cwd for direct launches.
const PROJECT = process.env.AMICUS_PROJECT || process.cwd();
const RUN_ID = process.env.AMICUS_RUN_ID || '';

const OPENCODE_URL = `http://localhost:${OPENCODE_PORT}`;

// ============================================================================
// State
// ============================================================================

let mainWindow = null;
let opencodeView = null;
let currentToolbarH = TOOLBAR_H;

const foldHandler = createFoldHandler({
  model: MODEL,
  client: CLIENT,
  cwd: CWD,
  sessionId: OPENCODE_SESSION_ID,
  taskId: TASK_ID,
  port: OPENCODE_PORT,
  nonce: FOLD_NONCE
});
// Auto-fold on close (backlog B01): a user-initiated window close with no
// fold yet run must not silently discard the session summary. See
// close-guard.js for the full design (latch, fallback, abort isolation).
const closeGuard = createCloseGuard({
  hasFolded: foldHandler.hasFolded,
  isFolding: foldHandler.isFolding,
  hasCompleted: foldHandler.hasCompleted,
  triggerFold: foldHandler.triggerFold,
});

// ============================================================================
// Amicus Window (OpenCode + Toolbar)
// ============================================================================

function createAmicusWindow() {
  const shortcutLabel = FOLD_SHORTCUT.replace('CommandOrControl', 'Cmd');

  const WIN_W = 720;
  const WIN_H = 850;
  const { workArea } = screen.getPrimaryDisplay();
  const { x: winX, y: winY } = computeWindowPosition(workArea, WIN_W, WIN_H, WINDOW_POSITION);

  mainWindow = new BrowserWindow({
    width: WIN_W, height: WIN_H, minWidth: 550, minHeight: 600,
    x: winX, y: winY,
    show: false,
    frame: true, backgroundColor: TOKENS.bg,
    title: 'Amicus',
    icon: ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    }
  });

  // Check for updates: prefer env var from CLI (cache is one-shot), fallback to direct check
  let updateInfo = null;
  const updateInfoRaw = process.env.AMICUS_UPDATE_INFO;
  if (updateInfoRaw) {
    try { updateInfo = JSON.parse(updateInfoRaw); } catch (_) {
      // A malformed AMICUS_UPDATE_INFO is not worth failing launch over:
      // updateInfo stays null and the direct check below takes over.
    }
  }
  if (!updateInfo) {
    const { getUpdateInfo, initUpdateCheck } = require('../src/utils/updater');
    // initUpdateCheck is async (update-notifier is ESM-only). Fire-and-forget
    // here: it seeds update-notifier's cache for the next launch, and the
    // synchronous read below still serves the mock-mode banner. Real runs get
    // update info via the CLI env var above.
    initUpdateCheck();
    updateInfo = getUpdateInfo();
  }
  if (updateInfo) {
    currentToolbarH = TOOLBAR_H + 32; // Expand for 32px update banner
    logger.info('Update available', { current: updateInfo.current, latest: updateInfo.latest });
  }

  const toolbarHtml = buildToolbarHTML({
    mode: 'sidecar', taskId: TASK_ID, foldShortcut: shortcutLabel, client: CLIENT, updateInfo
  });
  mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(toolbarHtml)}`);
  mainWindow.webContents.on('page-title-updated', (e) => e.preventDefault());

  // WebContentsView for OpenCode content. It uses a MINIMAL preload that exposes no
  // privileged bridge — the OpenCode page must not be able to reach the fold /
  // settings / update IPC (M9). The toolbar window keeps preload.js.
  opencodeView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload-content.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    }
  });

  // Pin the content view to the OpenCode localhost origin: block any attempt to
  // navigate it off-origin or open new windows (defense-in-depth, M9). data:
  // URLs (the in-app load-error page) are still allowed by the guard.
  opencodeView.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedContentNavigation(targetUrl, OPENCODE_URL)) {
      logger.warn('Blocked content-view navigation', { targetUrl });
      event.preventDefault();
    }
  });
  opencodeView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Load OpenCode off-screen first; only attach WebContentsView after rebranding
  // to prevent the OpenCode logo/splash from flashing during load.
  mainWindow.on('resize', updateContentBounds);

  logger.info('Loading OpenCode Web UI', {
    url: OPENCODE_URL, sessionId: OPENCODE_SESSION_ID, taskId: TASK_ID
  });

  // Use Electron's insertCSS API on dom-ready to hide OpenCode branding AND
  // theme the embedded chat surface to the clay/gold tokens (#49). The theme
  // is token-driven — it inlines tokenCss() and remaps OpenCode's own :root
  // custom properties — so it tracks the toolbar without brittle class
  // selectors. insertCSS is more reliable than preload DOM injection in a
  // WebContentsView. NOTE: the live visual match is a user-side CDP/manual check.
  opencodeView.webContents.on('dom-ready', () => {
    opencodeView.webContents.insertCSS(buildOpencodeThemeCSS()).catch(() => {});
  });

  // Navigate directly to the session URL to bypass the project selection screen.
  // Build the route from SESSION_DIRECTORY — the directory the session was
  // actually scoped to — NOT a fresh base64url(CWD) guess, so Web-UI follow-up
  // prompts resolve the session even when process cwd != --cwd (#45).
  const contentUrl = buildSessionRoute(OPENCODE_URL, OPENCODE_SESSION_ID, SESSION_DIRECTORY);

  // The window only becomes visible on the success path below. Without this
  // failsafe, a failed/stalled UI load leaves an invisible window and a
  // silently hung process (the historical "Starting up... | 0 messages" bug).
  const failsafe = attachLoadFailsafe({
    webContents: opencodeView.webContents,
    timeoutMs: parseInt(process.env.AMICUS_GUI_LOAD_TIMEOUT_MS || '', 10) || undefined,
    onFail: ({ reason, errorCode, errorDescription, validatedURL }) => {
      logger.error('OpenCode UI failed to load', {
        reason, errorCode, errorDescription, validatedURL, url: contentUrl
      });
      if (reason === 'load-failed') {
        const html = buildLoadErrorHTML({
          url: validatedURL || contentUrl, errorCode, errorDescription
        });
        opencodeView.webContents
          .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
          .catch(() => {});
      }
      // On timeout, show whatever is in flight rather than aborting the load.
      mainWindow.contentView.addChildView(opencodeView);
      updateContentBounds();
      if (!process.env.AMICUS_HEADLESS_TEST) {
        mainWindow.show();
      }
    }
  });

  opencodeView.webContents.loadURL(contentUrl);

  opencodeView.webContents.on('did-finish-load', () => {
    // Wait for React to render, then rebrand and show window
    setTimeout(() => {
      rebrandUI().then(() => {
        // Disarm only once the window is actually about to show, so a wedged
        // rebrand/executeJavaScript is still covered by the timeout.
        failsafe.cancel();
        mainWindow.contentView.addChildView(opencodeView);
        updateContentBounds();
        if (!process.env.AMICUS_HEADLESS_TEST) {
          mainWindow.show();
        }
      });
    }, 500);
  });

  globalShortcut.register(FOLD_SHORTCUT, () => {
    foldHandler.triggerFold(mainWindow, opencodeView);
  });

  // Poll toolbar for button clicks (IPC doesn't work with data: URLs).
  // Fold, settings, and update actions all use window.__amicus*Action flags.
  const toolbarPoll = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) { clearInterval(toolbarPoll); return; }
    mainWindow.webContents.executeJavaScript('window.__amicusToolbarAction').then(action => {
      if (!action) { return; }
      mainWindow.webContents.executeJavaScript('window.__amicusToolbarAction = null');
      if (action === 'fold') {
        foldHandler.triggerFold(mainWindow, opencodeView);
      } else if (action === 'open-settings') {
        createSettingsChildWindow();
      }
    }).catch(() => {});
  }, 300);

  if (updateInfo) {
    const updatePoll = setInterval(() => {
      if (!mainWindow || mainWindow.isDestroyed()) { clearInterval(updatePoll); return; }
      mainWindow.webContents.executeJavaScript('window.__amicusUpdateAction').then(action => {
        if (action === 'perform-update') {
          mainWindow.webContents.executeJavaScript('window.__amicusUpdateAction = null');
          const { performUpdate } = require('../src/utils/updater');
          performUpdate().then(result => {
            if (!mainWindow || mainWindow.isDestroyed()) { return; }
            if (result.success) {
              mainWindow.webContents.executeJavaScript(`
                document.getElementById('update-text').textContent = 'Updated! Your next amicus session will use the new version.';
                document.getElementById('update-btn').style.display = 'none';
                document.getElementById('dismiss-btn').style.display = '';
              `);
            } else {
              mainWindow.webContents.executeJavaScript(`
                document.getElementById('update-text').textContent = 'Update failed: ${(result.error || 'unknown').replace(/'/g, "\\'")}';
                document.getElementById('update-btn').textContent = 'Retry';
                document.getElementById('update-btn').disabled = false;
                document.getElementById('dismiss-btn').style.display = '';
              `);
            }
          });
        } else if (action === 'dismiss') {
          mainWindow.webContents.executeJavaScript('window.__amicusUpdateAction = null');
          currentToolbarH = TOOLBAR_H;
          updateContentBounds();
          clearInterval(updatePoll);
        }
      }).catch(() => {});
    }, 500);
  }

  mainWindow.on('close', (event) => {
    closeGuard.handleClose(event, mainWindow, opencodeView);
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    opencodeView = null;
    globalShortcut.unregisterAll();
    app.quit();
  });
}

// ============================================================================
// Setup Window (API Key Form)
// ============================================================================

async function createSetupWindow() {
  // Lazy-load setup UI to avoid loading it for sidecar mode
  const { buildSetupHTML } = require('./setup-ui');
  const { resolveQuickPicks, canonicalRoutesFor, toStorableRoute } = require('../src/utils/quick-picks');
  let quickPicks;
  const shortlists = {};
  try {
    // issue 208: getCatalogInfo (not getCatalog) -- the shortlist needs the
    // per-provider fetch outcomes, or directFormIfSafe's namespace-failure
    // gate cannot fire and a rejected namespace still yields bare direct ids.
    const catalogInfo = await require('../src/utils/model-catalog').getCatalogInfo();
    const catalog = catalogInfo.models;
    quickPicks = resolveQuickPicks(catalog);
    // issue 214: decide each pick's safe storable form HERE, with the catalog in
    // hand, and ship it as data. The page cannot require() the canonicalisation
    // primitives, and its hand-copy of them dropped their guards.
    for (const p of quickPicks) { p.canonicalRoutes = canonicalRoutesFor(p, catalogInfo); }

    // issue 138: one vendor shortlist per family card, resolved server-side from
    // the same catalog the quick picks came from (no extra IPC round-trip).
    const { buildModelShortlist } = require('../src/utils/model-shortlist');
    for (const p of quickPicks) {
      try {
        shortlists[p.alias] = buildModelShortlist(p.vendorPath, {
          catalog,
          providerFailures: catalogInfo.providerFailures,
          recommendedId: toStorableRoute(p, catalogInfo),
        });
      } catch (_e) { /* a shortlist failure must never block the wizard */ }
    }
  } catch (_err) {
    quickPicks = undefined;  // buildSetupHTML falls back to pinned
  }

  mainWindow = new BrowserWindow({
    width: 560, height: 680, minWidth: 480, minHeight: 580,
    frame: true, backgroundColor: TOKENS.bg,
    title: `${getBrandName(CLIENT)} Setup`,
    icon: ICON_PATH,
    resizable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload-setup.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false, // preload-setup.js require()s shell (not sandbox-safe)
    }
  });

  // issue 213: render Step 3 from the user's EFFECTIVE aliases (defaults merged
  // with config), not the 21 built-in defaults. Custom aliases used to get no
  // row at all -- and the config arriving later over IPC could not add one,
  // since applyAliasEditsToUI only rewrites rows that already exist. Its own
  // try/catch: an unreadable config must cost the alias list, not the window.
  let aliases;
  try {
    aliases = require('../src/utils/config').getEffectiveAliases();
  } catch (_err) {
    aliases = undefined;  // buildSetupHTML falls back to the defaults
  }

  // issue 238 D4: `amicus aliases --ui` asks for the Routing step (setup-window.js sets the token).
  const html = buildSetupHTML({ client: CLIENT, quickPicks, shortlists, aliases, initialPane: process.env.AMICUS_SETUP_PANE || '' });
  mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  mainWindow.webContents.on('page-title-updated', (e) => e.preventDefault());

  mainWindow.on('closed', () => {
    mainWindow = null;
    app.quit();
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    logger.error('Setup renderer crashed', details);
  });
}

// ============================================================================
// Shared Helpers
// ============================================================================

function updateContentBounds() {
  if (!mainWindow || !opencodeView) { return; }
  const [w, h] = mainWindow.getContentSize();
  opencodeView.setBounds({ x: 0, y: 0, width: w, height: h - currentToolbarH });
}

// Amicus wordmark SVG in the same pixel/block art style as the OpenCode logo.
// Uses the same CSS variables (--icon-base, --icon-weak-base) and viewBox
// proportions. Built on a 6px grid: each letter 24px wide, 30px tall (y:6-36),
// 6px gaps between letters (letter N starts at x = N*30). 6 letters end at
// x=174; ~30px right padding -> viewBox 0 0 204 43.
const AMICUS_WORDMARK = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 204 43" fill="none" class="CLASS">',
  '<g>',
  // A (x:0-24): peak, walls, crossbar with lighter inner
  '<path d="M18 30H6V24H18Z" fill="var(--icon-weak-base)"/>',
  '<path d="M18 12H6V6H18ZM6 36H0V12H6ZM24 36H18V12H24ZM24 24H0V18H24Z" fill="var(--icon-base)"/>',
  // M (x:30-54): full top bar, left+right walls, hanging center tooth (lighter)
  '<path d="M45 24H39V12H45Z" fill="var(--icon-weak-base)"/>',
  '<path d="M54 12H30V6H54ZM36 36H30V12H36ZM54 36H48V12H54Z" fill="var(--icon-base)"/>',
  // I (x:60-84): top bar, center stem, bottom bar
  '<path d="M84 12H60V6H84ZM78 30H66V12H78ZM84 36H60V30H84Z" fill="var(--icon-base)"/>',
  // C (x:90-114): top bar, left wall, bottom bar
  '<path d="M114 12H90V6H114ZM96 30H90V12H96ZM114 36H90V30H114Z" fill="var(--icon-base)"/>',
  // U (x:120-144): left wall, right wall, bottom bar (open top)
  '<path d="M126 30H120V6H126ZM144 30H138V6H144ZM144 36H120V30H144Z" fill="var(--icon-base)"/>',
  // S (x:150-174): top-right bar, left arm, full middle, right arm, bottom-left bar
  '<path d="M174 12H156V6H174ZM156 18H150V12H156ZM174 24H150V18H174ZM174 30H168V24H174ZM168 36H150V30H168Z" fill="var(--icon-base)"/>',
  '</g></svg>',
].join('');

function rebrandUI() {
  if (!opencodeView) { return Promise.resolve(); }
  const brandName = getBrandName(CLIENT);
  // The OpenCode logo may be hidden (display:none/visibility:hidden) by preload.js
  // or insertCSS before this runs. Use a MutationObserver with a fallback timeout
  // to catch it whenever React renders it into the DOM.
  return opencodeView.webContents.executeJavaScript(`
    (function() {
      document.title = '${brandName}';
      var header = document.querySelector('#root > div > header');
      if (header) { header.style.display = 'none'; }

      function replaceLogo() {
        // Match both visible and hidden logos
        var logo = document.querySelector('svg[viewBox="0 0 234 42"]');
        if (!logo) { return false; }
        var cls = logo.getAttribute('class') || '';
        var markup = ${JSON.stringify(AMICUS_WORDMARK)}.replace('CLASS', cls);
        logo.insertAdjacentHTML('afterend', markup);
        logo.remove();
        return true;
      }

      // Try immediately
      if (replaceLogo()) { return 'replaced'; }

      // Observe DOM for the logo appearing (React may render it after initial load)
      return new Promise(function(resolve) {
        var observer = new MutationObserver(function() {
          if (replaceLogo()) {
            observer.disconnect();
            resolve('replaced-observed');
          }
        });
        observer.observe(document.body, { childList: true, subtree: true });
        // Give up after 5s
        setTimeout(function() {
          observer.disconnect();
          resolve(replaceLogo() ? 'replaced-late' : 'logo-not-found');
        }, 5000);
      });
    })();
  `).catch(() => {});
}

// ============================================================================
// IPC Handlers
// ============================================================================

// These handlers are privileged (fold/settings/update/resize). Only the toolbar
// window may invoke them — the OpenCode content WebContentsView must not (M9). The
// content view no longer gets a bridge preload, but we still validate the
// sender as belt-and-suspenders in case a future preload change reintroduces one.
const fromToolbar = (event) => isPrivilegedSender(event, () => mainWindow);

// Amicus mode: fold
ipcMain.handle('sidecar:fold', (event) => {
  if (!fromToolbar(event)) { return; }
  return foldHandler.triggerFold(mainWindow, opencodeView);
});

// Amicus mode: open settings in a child window
ipcMain.handle('sidecar:open-settings', (event) => {
  if (!fromToolbar(event)) { return; }
  createSettingsChildWindow();
});

// Update check
ipcMain.handle('sidecar:get-update-info', async (event) => {
  if (!fromToolbar(event)) { return null; }
  const { getUpdateInfo, initUpdateCheck } = require('../src/utils/updater');
  await initUpdateCheck();
  return getUpdateInfo();
});

// Perform update
ipcMain.handle('sidecar:perform-update', async (event) => {
  if (!fromToolbar(event)) { return { success: false, error: 'unauthorized' }; }
  const { performUpdate } = require('../src/utils/updater');
  const result = await performUpdate();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('sidecar:update-result', result);
  }
  return result;
});

// Resize toolbar area (called when update banner shows/hides)
ipcMain.handle('sidecar:resize-toolbar', (event, height) => {
  if (!fromToolbar(event)) { return; }
  currentToolbarH = height;
  updateContentBounds();
});

// Setup mode: all setup IPC handlers (extracted to ipc-setup.js)
registerSetupHandlers(() => mainWindow);

// ============================================================================
// Settings Child Window (opened from sidecar toolbar gear button)
// ============================================================================

function createSettingsChildWindow() {
  const { buildSetupHTML } = require('./setup-ui');

  // issue 138: mirror createSetupWindow's catalog resolution so Step 2 shows
  // live per-model options here too, instead of falling back to the pinned
  // `[offline list]` badge. This window must stay synchronous (opening
  // Settings must never trigger a network fetch), so read the on-disk cache
  // directly with readCache() rather than the async fetch-and-refresh helper
  // createSetupWindow awaits. A missing or corrupt cache reads back as null
  // and degrades to the same pinned fallback buildSetupHTML already applies
  // when no quickPicks are given.
  const { resolveQuickPicks, canonicalRoutesFor, toStorableRoute } = require('../src/utils/quick-picks');
  const { readCache } = require('../src/utils/model-catalog');
  let quickPicks;
  const shortlists = {};
  try {
    const cacheDoc = readCache();
    const catalog = cacheDoc ? cacheDoc.models : [];
    // issue 208: the cache doc carries the fetch outcomes for THESE rows.
    const providerFailures = (cacheDoc && cacheDoc.providerFailures) || [];
    quickPicks = resolveQuickPicks(catalog);
    // issue 214: see the note at the other resolveQuickPicks site.
    for (const p of quickPicks) { p.canonicalRoutes = canonicalRoutesFor(p, { models: catalog, providerFailures }); }

    const { buildModelShortlist } = require('../src/utils/model-shortlist');
    for (const p of quickPicks) {
      try {
        shortlists[p.alias] = buildModelShortlist(p.vendorPath, {
          catalog,
          providerFailures,
          recommendedId: toStorableRoute(p, { models: catalog, providerFailures }),
        });
      } catch (_e) { /* a shortlist failure must never block the wizard */ }
    }
  } catch (_err) {
    quickPicks = undefined;  // buildSetupHTML falls back to pinned
  }

  const settingsWin = new BrowserWindow({
    width: 560, height: 680,
    parent: mainWindow, modal: false,
    frame: true, backgroundColor: TOKENS.bg,
    title: `${getBrandName(CLIENT)} Settings`,
    icon: ICON_PATH,
    resizable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload-setup.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false, // shares preload-setup.js (shell)
    }
  });

  // issue 213: mirror createSetupWindow -- Step 3 renders the user's EFFECTIVE
  // aliases, not just the built-in defaults. getEffectiveAliases() reads the
  // config file synchronously (loadConfig), so this keeps the "Settings must
  // never trigger a network fetch / stay synchronous" property intact.
  let aliases;
  try {
    aliases = require('../src/utils/config').getEffectiveAliases();
  } catch (_err) {
    aliases = undefined;  // buildSetupHTML falls back to the defaults
  }

  const html = buildSetupHTML({ client: CLIENT, quickPicks, shortlists, aliases });
  settingsWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  settingsWin.webContents.on('page-title-updated', (e) => e.preventDefault());
}

// ============================================================================
// Council Workspace (v4.4) — third mode; window body lives in workspace-shell.js
// ============================================================================

function createCouncilWorkspace() {
  const { createWorkspaceWindow } = require('./workspace-shell');
  const { registerWorkspaceHandlers, createFoldGate } = require('./ipc-workspace');
  const { generateFoldNonce } = require('../src/utils/fold-marker');
  const gate = createFoldGate();
  registerWorkspaceHandlers(() => mainWindow, {
    project: PROJECT,
    nonce: FOLD_NONCE || generateFoldNonce(),
    gate,
  });
  mainWindow = createWorkspaceWindow({ runId: RUN_ID, gate, headless: !!process.env.AMICUS_HEADLESS_TEST });
  mainWindow.on('closed', () => {
    mainWindow = null;
    app.quit();
  });
}

// ============================================================================
// App Lifecycle
// ============================================================================

app.whenReady().then(() => {
  if (process.platform === 'darwin') {
    const { nativeImage } = require('electron');
    const icon = nativeImage.createFromPath(ICON_PATH);
    if (!icon.isEmpty()) { app.dock.setIcon(icon); }
  }

  if (MODE === 'setup') {
    createSetupWindow().catch((err) => { logger.error('createSetupWindow failed', err); });
  } else if (MODE === 'council-workspace') {
    createCouncilWorkspace();
  } else {
    createAmicusWindow();
  }
});

app.on('window-all-closed', () => {
  globalShortcut.unregisterAll();
  app.quit();
});
