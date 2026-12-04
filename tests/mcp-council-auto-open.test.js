// tests/mcp-council-auto-open.test.js
'use strict';

/**
 * src/mcp-council-auto-open.js :: autoOpenWorkspace, moved verbatim out of mcp-council-run.js. Every
 * call injects a fake {decide, launch} pair (the `helpers.autoOpen` seam), so nothing launches.
 * The wiring through amicus_council_run stays judged by tests/pack/mcp-auto-open.test.js.
 */
const { autoOpenWorkspace } = require('../src/mcp-council-auto-open');

const helpers = (autoOpen) => ({ clientName: 'claude-code', autoOpen });

test('an open decision launches once with the project and run id, and reports it opened', () => {
  const launches = []; let seen = null;
  const r = autoOpenWorkspace({ ui: true }, 'P', 'r1', helpers({
    decide: (ctx) => { seen = ctx; return { open: true, reason: 'ok' }; },
    launch: (opts) => { launches.push(opts); },
  }));
  expect(launches).toEqual([{ project: 'P', runId: 'r1' }]);
  expect(r).toEqual({ workspaceOpened: true, workspaceOpenReason: null });
  expect(seen.client).toBe('claude-code');
  expect(seen.uiParam).toBe(true);
  expect(seen.platform).toBe(process.platform);
});

test('a launch that reports launched:false keeps its reason and is not opened', () => {
  const r = autoOpenWorkspace({}, 'P', 'r1', helpers({
    decide: () => ({ open: true }), launch: () => ({ launched: false, reason: 'no-display' }),
  }));
  expect(r).toEqual({ workspaceOpened: false, workspaceOpenReason: 'no-display' });
});

test('a closed decision carries its reason and never launches', () => {
  const launches = [];
  const r = autoOpenWorkspace({ ui: false }, 'P', 'r1', helpers({
    decide: () => ({ open: false, reason: 'ui-false' }), launch: (o) => { launches.push(o); },
  }));
  expect(launches).toEqual([]);
  expect(r).toEqual({ workspaceOpened: false, workspaceOpenReason: 'ui-false' });
});

test('a throw is a reason, never a failed run', () => {
  const r = autoOpenWorkspace({}, 'P', 'r1', helpers({
    decide: () => { throw new Error('boom'); }, launch: () => {},
  }));
  expect(r).toEqual({ workspaceOpened: false, workspaceOpenReason: 'auto-open-failed: boom' });
});
