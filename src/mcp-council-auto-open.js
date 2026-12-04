// src/mcp-council-auto-open.js
'use strict';

/**
 * @module mcp-council-auto-open
 * The Workspace auto-open step of `amicus_council_run` (v4.5 spec §6), moved verbatim out of
 * `mcp-council-run.js :: handleCouncilRunTool` for the 300-line size gate: decide via the pure
 * helper, launch detached, never await, never fail the run. `helpers.autoOpen` stays the test seam.
 */

/**
 * @param {object} input the tool input (`ui` is read)
 * @param {string} project the resolved project directory
 * @param {string} runId
 * @param {{clientName: string, autoOpen?: {decide: Function, launch: Function}}} helpers
 * @returns {{workspaceOpened: boolean, workspaceOpenReason: string|null}}
 */
function autoOpenWorkspace(input, project, runId, helpers) {
  // ★ v4.5 auto-open (spec §6): decide via the pure helper, launch detached,
  // never await, never fail the run. helpers.autoOpen is a test seam.
  const ao = helpers.autoOpen || {
    decide: (ctx) => require('./sidecar/workspace-auto-open').shouldAutoOpenWorkspace(ctx),
    launch: (opts) => require('./sidecar/workspace-window').launchWorkspaceWindowDetached(opts),
  };
  let workspaceOpened = false;
  let workspaceOpenReason = null;
  try {
    const { probeElectronState } = require('./sidecar/electron-state');
    const { getWorkspaceAutoOpen } = require('./utils/config');
    const es = probeElectronState(); // 3-state (#76): splits absent vs broken
    const decision = ao.decide({
      client: helpers.clientName,
      electronState: es.state,
      electronDir: es.electronDir,
      platform: process.platform,
      env: process.env,
      autoOpenConfig: getWorkspaceAutoOpen(),
      uiParam: input.ui,
    });
    if (decision.open) {
      const r = ao.launch({ project, runId });
      if (r && r.launched === false) {
        workspaceOpenReason = r.reason;
      } else {
        workspaceOpened = true;
      }
    } else {
      workspaceOpenReason = decision.reason;
    }
  } catch (err) {
    workspaceOpenReason = `auto-open-failed: ${err.message}`;
  }
  return { workspaceOpened, workspaceOpenReason };
}

module.exports = { autoOpenWorkspace };
