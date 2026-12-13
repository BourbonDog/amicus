// tests/cli-handlers-init.test.js
//
// `amicus init` (src/cli-handlers-init.js). Every dependency
// (claude-register, cli-handlers-doctor, doctor-summary) is replaced via
// jest.doMock before the module under test is required, so this file NEVER
// loads the real src/utils/claude-register.js and NEVER touches
// ~/.claude.json, the real Claude Desktop config, or ~/.claude/skills.
'use strict';

describe('handleInit', () => {
  afterEach(() => jest.resetModules());

  test('no flags -> runs both targets and reports per-step status', async () => {
    jest.resetModules();
    const calls = [];
    jest.doMock('../src/utils/claude-register', () => ({
      installSkill: () => calls.push('skill'),
      installCouncilSkill: () => calls.push('council'),
      registerClaudeCode: () => { calls.push('code'); return 'added'; },
      registerClaudeDesktop: () => { calls.push('desktop'); return 'updated'; },
      migrateLegacyMcp: () => calls.push('migrate'),
      MCP_CONFIG: {},
    }));
    jest.doMock('../src/cli-handlers-doctor', () => ({ runDoctorChecks: async () => [{ status: 'ok' }] }));
    jest.doMock('../src/utils/doctor-summary', () => ({ summarizeDoctor: () => 'doctor: all 1 checks pass' }));
    const out = [];
    const { handleInit } = require('../src/cli-handlers-init');
    const code = await handleInit({ _: ['init'], json: true }, { emitJson: (o) => out.push(o), print: () => {} });
    expect(calls).toEqual(expect.arrayContaining(['skill', 'council', 'code', 'desktop', 'migrate']));
    expect(code).toBe(0);
    expect(out[0].steps.claudeCode).toBe('added');
    expect(out[0].steps.claudeDesktop).toBe('updated');
    expect(out[0].ok).toBe(true);
  });

  test('an unreadable target config is reported and fails init', async () => {
    jest.resetModules();
    jest.doMock('../src/utils/claude-register', () => ({
      installSkill: () => {}, installCouncilSkill: () => {},
      registerClaudeCode: () => 'added', registerClaudeDesktop: () => 'unreadable',
      migrateLegacyMcp: () => {}, MCP_CONFIG: {},
    }));
    jest.doMock('../src/cli-handlers-doctor', () => ({ runDoctorChecks: async () => [] }));
    jest.doMock('../src/utils/doctor-summary', () => ({ summarizeDoctor: () => '' }));
    const out = [];
    const { handleInit } = require('../src/cli-handlers-init');
    const code = await handleInit({ _: ['init'], json: true }, { emitJson: (o) => out.push(o), print: () => {} });
    expect(out[0].steps.claudeDesktop).toBe('unreadable');
    expect(code).toBe(1);
  });

  test('--claude narrows to Claude Code only (desktop not called)', async () => {
    jest.resetModules();
    const calls = [];
    jest.doMock('../src/utils/claude-register', () => ({
      installSkill: () => calls.push('skill'), installCouncilSkill: () => calls.push('council'),
      registerClaudeCode: () => { calls.push('code'); return 'unchanged'; },
      registerClaudeDesktop: () => { calls.push('desktop'); return 'added'; },
      migrateLegacyMcp: () => calls.push('migrate'), MCP_CONFIG: {},
    }));
    jest.doMock('../src/cli-handlers-doctor', () => ({ runDoctorChecks: async () => [] }));
    jest.doMock('../src/utils/doctor-summary', () => ({ summarizeDoctor: () => '' }));
    const { handleInit } = require('../src/cli-handlers-init');
    await handleInit({ _: ['init'], claude: true, json: true }, { emitJson: () => {}, print: () => {} });
    expect(calls).toContain('code');
    expect(calls).not.toContain('desktop');
  });

  test('--desktop narrows to Claude Desktop only (code not called)', async () => {
    jest.resetModules();
    const calls = [];
    jest.doMock('../src/utils/claude-register', () => ({
      installSkill: () => calls.push('skill'), installCouncilSkill: () => calls.push('council'),
      registerClaudeCode: () => { calls.push('code'); return 'added'; },
      registerClaudeDesktop: () => { calls.push('desktop'); return 'added'; },
      migrateLegacyMcp: () => calls.push('migrate'), MCP_CONFIG: {},
    }));
    jest.doMock('../src/cli-handlers-doctor', () => ({ runDoctorChecks: async () => [] }));
    jest.doMock('../src/utils/doctor-summary', () => ({ summarizeDoctor: () => '' }));
    const { handleInit } = require('../src/cli-handlers-init');
    await handleInit({ _: ['init'], desktop: true, json: true }, { emitJson: () => {}, print: () => {} });
    expect(calls).toContain('desktop');
    expect(calls).not.toContain('code');
  });

  // M18: handleInit's own '|| done' fallback must stay honest when a dep
  // returns undefined (e.g. a stale/incompatible claude-register) — it must
  // NOT fabricate a specific added/updated/unchanged value it cannot back up.
  test('a registerClaudeCode/Desktop that returns undefined is reported as the honest "done" fallback, not a fabricated status', async () => {
    jest.resetModules();
    jest.doMock('../src/utils/claude-register', () => ({
      installSkill: () => {}, installCouncilSkill: () => {},
      registerClaudeCode: () => undefined,
      registerClaudeDesktop: () => undefined,
      migrateLegacyMcp: () => {}, MCP_CONFIG: {},
    }));
    jest.doMock('../src/cli-handlers-doctor', () => ({ runDoctorChecks: async () => [] }));
    jest.doMock('../src/utils/doctor-summary', () => ({ summarizeDoctor: () => '' }));
    const out = [];
    const { handleInit } = require('../src/cli-handlers-init');
    await handleInit({ _: ['init'], json: true }, { emitJson: (o) => out.push(o), print: () => {} });
    expect(out[0].steps.claudeCode).toBe('done');
    expect(out[0].steps.claudeDesktop).toBe('done');
    expect(['added', 'updated', 'unchanged']).not.toContain(out[0].steps.claudeCode);
  });

  test('a throwing step is reported gracefully, other steps still run, exit code is 1', async () => {
    jest.resetModules();
    const calls = [];
    jest.doMock('../src/utils/claude-register', () => ({
      installSkill: () => calls.push('skill'), installCouncilSkill: () => calls.push('council'),
      registerClaudeCode: () => { throw new Error('disk full'); },
      registerClaudeDesktop: () => { calls.push('desktop'); return 'added'; },
      migrateLegacyMcp: () => calls.push('migrate'), MCP_CONFIG: {},
    }));
    jest.doMock('../src/cli-handlers-doctor', () => ({ runDoctorChecks: async () => [] }));
    jest.doMock('../src/utils/doctor-summary', () => ({ summarizeDoctor: () => '' }));
    const out = [];
    const { handleInit } = require('../src/cli-handlers-init');
    const code = await handleInit({ _: ['init'], json: true }, { emitJson: (o) => out.push(o), print: () => {} });
    expect(code).toBe(1);
    expect(out[0].ok).toBe(false);
    expect(out[0].steps.claudeCode).toMatch(/failed.*disk full/);
    // Claude Desktop registration + legacy migration still ran despite Claude
    // Code's failure -- graceful, per-step degradation, not an all-or-nothing abort.
    expect(calls).toContain('desktop');
    expect(calls).toContain('migrate');
  });

  // Guarded polish: a bug in the doctor check / summary formatting must never
  // crash `init` itself -- registration already happened; the summary is a
  // best-effort bonus tacked on at the end.
  test('a throwing summarizeDoctor does not crash handleInit', async () => {
    jest.resetModules();
    jest.doMock('../src/utils/claude-register', () => ({
      installSkill: () => {}, installCouncilSkill: () => {},
      registerClaudeCode: () => 'added', registerClaudeDesktop: () => 'added',
      migrateLegacyMcp: () => {}, MCP_CONFIG: {},
    }));
    jest.doMock('../src/cli-handlers-doctor', () => ({ runDoctorChecks: async () => [{ status: 'ok' }] }));
    jest.doMock('../src/utils/doctor-summary', () => ({ summarizeDoctor: () => { throw new Error('boom'); } }));
    const out = [];
    const { handleInit } = require('../src/cli-handlers-init');
    const code = await handleInit({ _: ['init'], json: true }, { emitJson: (o) => out.push(o), print: () => {} });
    expect(code).toBe(0);
    expect(out[0].ok).toBe(true);
  });

  test('a throwing runDoctorChecks does not crash handleInit', async () => {
    jest.resetModules();
    jest.doMock('../src/utils/claude-register', () => ({
      installSkill: () => {}, installCouncilSkill: () => {},
      registerClaudeCode: () => 'added', registerClaudeDesktop: () => 'added',
      migrateLegacyMcp: () => {}, MCP_CONFIG: {},
    }));
    jest.doMock('../src/cli-handlers-doctor', () => ({ runDoctorChecks: async () => { throw new Error('probe failed'); } }));
    jest.doMock('../src/utils/doctor-summary', () => ({ summarizeDoctor: () => 'unreachable' }));
    const out = [];
    const { handleInit } = require('../src/cli-handlers-init');
    const code = await handleInit({ _: ['init'], json: true }, { emitJson: (o) => out.push(o), print: () => {} });
    expect(code).toBe(0);
    expect(out[0].ok).toBe(true);
  });

  test('non-json mode prints per-step lines and the doctor summary via the injected print fn', async () => {
    jest.resetModules();
    jest.doMock('../src/utils/claude-register', () => ({
      installSkill: () => {}, installCouncilSkill: () => {},
      registerClaudeCode: () => 'added', registerClaudeDesktop: () => 'unchanged',
      migrateLegacyMcp: () => {}, MCP_CONFIG: {},
    }));
    jest.doMock('../src/cli-handlers-doctor', () => ({ runDoctorChecks: async () => [{ status: 'ok' }] }));
    jest.doMock('../src/utils/doctor-summary', () => ({ summarizeDoctor: () => 'doctor: all 1 checks pass' }));
    const lines = [];
    const { handleInit } = require('../src/cli-handlers-init');
    const code = await handleInit({ _: ['init'] }, { print: (l) => lines.push(l), emitJson: () => {} });
    expect(code).toBe(0);
    expect(lines.some((l) => l.includes('claudeCode') && l.includes('added'))).toBe(true);
    expect(lines.some((l) => l.includes('doctor: all 1 checks pass'))).toBe(true);
  });

  test('default deps shape: handleInit is callable with no injected deps at all (uses realDeps internally)', () => {
    jest.resetModules();
    const { handleInit } = require('../src/cli-handlers-init');
    expect(typeof handleInit).toBe('function');
  });

  describe('engine step', () => {
    const run = async (args, prepareEngine) => {
      jest.resetModules();
      jest.doMock('../src/utils/claude-register', () => ({
        installSkill: () => {}, installCouncilSkill: () => {}, registerClaudeCode: () => 'added',
        registerClaudeDesktop: () => 'added', migrateLegacyMcp: () => {}, MCP_CONFIG: {},
      }));
      jest.doMock('../src/cli-handlers-doctor', () => ({ runDoctorChecks: async () => [] }));
      jest.doMock('../src/utils/doctor-summary', () => ({ summarizeDoctor: () => '' }));
      const out = []; const printed = [];
      const { handleInit } = require('../src/cli-handlers-init');
      // R13: the enabled step shapes switch the off switch off through its seam (the unit-run global setup
      // turns preparation off in process.env, and init honours that).
      const code = await handleInit({ _: ['init'], ...args },
        { emitJson: (o) => out.push(o), print: (l) => printed.push(l), prepareEngine, preparationDisabled: () => false });
      return { code, out, printed };
    };

    test.each([
      [{ state: 'ready', folders: [] }, 'already prepared'],
      [{ state: 'prepared', ms: 6200, folders: [] }, 'prepared in 6 s'],
      [{ state: 'failed', cause: 'offline', folders: [] }, 'failed: offline'],
      [{ state: 'skipped', cause: 'offline', folders: [] }, 'failed: offline'],
      [{ state: 'disabled', folders: [] }, 'turned off'],
    ])('%j -> steps.engine %s, exit code 0', async (result, expected) => {
      const { code, out } = await run({ json: true }, async () => result);
      expect(out[0].steps.engine).toBe(expected);
      expect(out[0].ok).toBe(true);
      expect(code).toBe(0);
    });

    test('a throwing prepareEngine is a failed step, still exit 0', async () => {
      const { code, out } = await run({ json: true }, async () => { throw new Error('boom'); });
      expect(out[0].steps.engine).toBe('failed: boom');
      expect(code).toBe(0);
    });

    test('notices are printed as "  Notice: <line>" in text mode', async () => {
      const { printed } = await run({}, async ({ notify }) => { notify('Preparing the engine.'); return { state: 'prepared', ms: 1000, folders: [] }; });
      expect(printed).toContain('  Notice: Preparing the engine.');
      expect(printed).toContain('  engine: prepared in 1 s');
    });

    // R13: in a unit run (the global setup turns preparation off) the step is turned off, whatever env the deps
    // carry. The real preparation and folder functions are spied on and inert: a regression fails here and
    // still never runs npm or touches the real home.
    test('in a unit run the step is turned off and never reaches the real preparation, even with deps carrying env {}', async () => {
      jest.resetModules();
      jest.doMock('../src/utils/claude-register', () => ({
        installSkill: () => {}, installCouncilSkill: () => {}, registerClaudeCode: () => 'added',
        registerClaudeDesktop: () => 'added', migrateLegacyMcp: () => {}, MCP_CONFIG: {},
      }));
      jest.doMock('../src/cli-handlers-doctor', () => ({ runDoctorChecks: async () => [] }));
      jest.doMock('../src/utils/doctor-summary', () => ({ summarizeDoctor: () => '' }));
      const ep = require('../src/utils/engine-prepare');
      const ef = require('../src/utils/engine-prepare-folder');
      const spies = [
        jest.spyOn(ep, 'prepareEngine').mockResolvedValue({ state: 'ready', folders: [] }),
        jest.spyOn(ef, 'engineFolders').mockReturnValue([]),
        jest.spyOn(ef, 'isFolderWritable').mockReturnValue(false),
        jest.spyOn(ef, 'isFolderPrepared').mockReturnValue(true),
      ];
      const out = [];
      const { handleInit } = require('../src/cli-handlers-init');
      try {
        await handleInit({ _: ['init'], json: true }, { emitJson: (o) => out.push(o), print: () => {}, env: {} });
        expect(process.env.AMICUS_ENGINE_PREPARE).toBe('0');
        expect(out[0].steps.engine).toBe('turned off');
        for (const s of spies) { expect(s).not.toHaveBeenCalled(); }
      } finally {
        jest.restoreAllMocks();
      }
    });

    // Final review I1 (R8): one prepared folder plus one that is not prepared and that amicus cannot write.
    // init's step and its own doctor summary agree: the folder is skipped, never "already prepared", never a warning.
    test('a folder amicus cannot write: the step names it skipped, as the doctor row does, and the summary counts no warning', async () => {
      jest.resetModules();
      const A = '/a/opencode';
      const B = '/b/.opencode';
      const seams = { engineFolders: () => [A, B], isFolderPrepared: (f) => f === A, isFolderWritable: (f) => f !== B };
      jest.doMock('../src/utils/claude-register', () => ({
        installSkill: () => {}, installCouncilSkill: () => {}, registerClaudeCode: () => 'added',
        registerClaudeDesktop: () => 'added', migrateLegacyMcp: () => {}, MCP_CONFIG: {},
      }));
      jest.doMock('../src/cli-handlers-doctor', () => ({
        runDoctorChecks: async () => [await require('../src/utils/doctor-engine-prepare-check')
          .evaluateEnginePrepared({ env: {}, preparationDisabled: () => false, ...seams })],
      }));
      // the real summary (an earlier test's doMock outlives resetModules)
      jest.doMock('../src/utils/doctor-summary', () => jest.requireActual('../src/utils/doctor-summary'));
      const ep = require('../src/utils/engine-prepare');
      const runNpmInstall = jest.fn();
      const prepareEngine = (o) => ep.prepareEngine({ ...o, env: {}, deps: { ...seams, runNpmInstall } });
      const out = [];
      const { handleInit } = require('../src/cli-handlers-init');
      try {
        const code = await handleInit({ _: ['init'], json: true },
          { emitJson: (o) => out.push(o), print: () => {}, prepareEngine, preparationDisabled: () => false, ...seams });
        const row = await require('../src/utils/doctor-engine-prepare-check').evaluateEnginePrepared({ env: {}, preparationDisabled: () => false, ...seams });
        expect(code).toBe(0);
        expect(runNpmInstall).not.toHaveBeenCalled();
        expect(out[0].steps.engine).toBe(`plugin package present in ${A}; skipped: amicus cannot write ${B} (the engine skips it too)`);
        expect(out[0].steps.engine).toBe(row.message);
        expect(out[0].steps.engine).not.toMatch(/already prepared/);
        expect(row.status).toBe('ok');
        expect(out[0].summary).toBe('doctor: all 1 checks pass');
      } finally {
        ep._resetForTests();
      }
    });

    // K2 (council round 3): init's step prepares through engine-prepare-cli.js :: prepareGuarded, so an init killed
    // while npm runs stops npm first. The entry point is a spy: nothing is prepared and no listener is added.
    test('by default the step goes through engine-prepare-cli.js :: prepareGuarded', async () => {
      jest.resetModules();
      jest.doMock('../src/utils/claude-register', () => ({
        installSkill: () => {}, installCouncilSkill: () => {}, registerClaudeCode: () => 'added',
        registerClaudeDesktop: () => 'added', migrateLegacyMcp: () => {}, MCP_CONFIG: {},
      }));
      jest.doMock('../src/cli-handlers-doctor', () => ({ runDoctorChecks: async () => [] }));
      jest.doMock('../src/utils/doctor-summary', () => ({ summarizeDoctor: () => '' }));
      const cli = require('../src/utils/engine-prepare-cli');
      const guarded = jest.spyOn(cli, 'prepareGuarded').mockResolvedValue({ state: 'ready', folders: [] });
      const out = [];
      const { handleInit } = require('../src/cli-handlers-init');
      try {
        await handleInit({ _: ['init'], json: true }, { emitJson: (o) => out.push(o), print: () => {}, preparationDisabled: () => false });
        expect(guarded).toHaveBeenCalledTimes(1);
        expect(guarded).toHaveBeenCalledWith({ notify: expect.any(Function) });
        expect(out[0].steps.engine).toBe('already prepared');
      } finally {
        jest.restoreAllMocks();
      }
    });

    test('--json prints no notices (stdout is the JSON)', async () => {
      const { printed, out } = await run({ json: true }, async ({ notify }) => { notify('Preparing the engine.'); return { state: 'prepared', ms: 1000, folders: [] }; });
      expect(printed).toEqual([]);
      expect(out).toHaveLength(1);
    });
  });
});
