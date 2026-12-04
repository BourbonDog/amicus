/**
 * Tests for OpenCode SDK Client Wrapper
 *
 * Tests the SDK wrapper module that provides a clean interface
 * for interacting with the @opencode-ai/sdk.
 */

// Mock the SDK before requiring the module
const mockCreateOpencodeClient = jest.fn();
const mockCreateOpencodeServer = jest.fn();

// Mock the SDK module (used for require and dynamic import)
jest.mock('@opencode-ai/sdk', () => ({
  createOpencodeClient: mockCreateOpencodeClient,
  createOpencodeServer: mockCreateOpencodeServer,
  __esModule: true,
  default: {
    createOpencodeClient: mockCreateOpencodeClient,
    createOpencodeServer: mockCreateOpencodeServer
  }
}), { virtual: true });

// v4.9 W10 Task B (#133 piece 3): createSession pushes the server-reported
// `Session.version` — and the client it came from — into the skew detector.
// Mocked here so THIS suite pins the WIRING only (that neither is discarded any
// more, and that the detector can never break session creation); the
// comparison, the per-server record, the announcement and the rendered strings
// are pinned in tests/utils/engine-skew.test.js against injected seams.
const mockNoteSessionVersion = jest.fn();
jest.mock('../src/utils/engine-skew', () => ({
  noteSessionVersion: (...args) => mockNoteSessionVersion(...args),
}));

// Import after mock is set up
const {
  parseModelString,
  createClient,
  sendPrompt,
  createSession,
  getMessages,
  checkHealth,
  buildServerOptions
} = require('../src/opencode-client');

describe('OpenCode Client Wrapper', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Setup default mock for createOpencodeClient
    mockCreateOpencodeClient.mockReturnValue({
      session: {
        create: jest.fn(),
        prompt: jest.fn(),
        messages: jest.fn()
      },
      config: {
        get: jest.fn()
      }
    });
  });

  describe('parseModelString', () => {
    it('should parse openrouter model string with nested path', () => {
      const result = parseModelString('openrouter/google/gemini-2.5-flash');
      expect(result).toEqual({
        providerID: 'openrouter',
        modelID: 'google/gemini-2.5-flash'
      });
    });

    it('should parse simple provider/model format', () => {
      const result = parseModelString('anthropic/claude-3-5-sonnet');
      expect(result).toEqual({
        providerID: 'anthropic',
        modelID: 'claude-3-5-sonnet'
      });
    });

    it('should default to openrouter provider for model-only string', () => {
      const result = parseModelString('gemini-2.5-flash');
      expect(result).toEqual({
        providerID: 'openrouter',
        modelID: 'gemini-2.5-flash'
      });
    });

    it('should handle deeply nested model paths', () => {
      const result = parseModelString('openrouter/google/gemini-2.5-flash-preview-05-20');
      expect(result).toEqual({
        providerID: 'openrouter',
        modelID: 'google/gemini-2.5-flash-preview-05-20'
      });
    });

    it('should return object unchanged if already in SDK format', () => {
      const input = { providerID: 'anthropic', modelID: 'claude-3-5-sonnet' };
      const result = parseModelString(input);
      expect(result).toEqual(input);
    });

    it('should handle empty string gracefully', () => {
      const result = parseModelString('');
      expect(result).toEqual({
        providerID: 'openrouter',
        modelID: ''
      });
    });

    it('throws a descriptive error for an empty object (L5)', () => {
      // A bare {} would otherwise reach the SDK and return an opaque 400.
      expect(() => parseModelString({})).toThrow(/Invalid model object/);
      expect(() => parseModelString({})).toThrow(/providerID, modelID/);
    });

    it('throws when the object is missing providerID or modelID (L5)', () => {
      expect(() => parseModelString({ providerID: 'openrouter' })).toThrow(/Invalid model object/);
      expect(() => parseModelString({ modelID: 'gemini' })).toThrow(/Invalid model object/);
      expect(() => parseModelString({ providerID: 1, modelID: 2 })).toThrow(/Invalid model object/);
    });
  });

  describe('createClient', () => {
    // Note: These tests are skipped because Jest cannot mock dynamic import()
    // calls without --experimental-vm-modules. The createClient function is
    // tested indirectly through integration tests and the startServer tests.
    it.skip('should create a client with the specified base URL', async () => {
      const client = await createClient('http://127.0.0.1:14440');
      expect(client).toBeDefined();
      expect(client.session).toBeDefined();
    });

    it.skip('should create a client with default URL if not specified', async () => {
      const client = await createClient();
      expect(client).toBeDefined();
    });
  });

  describe('createSession', () => {
    it('should create a session and return session ID', async () => {
      // Mock the SDK client
      const mockClient = {
        session: {
          create: jest.fn().mockResolvedValue({
            data: { id: 'test-session-123' }
          })
        }
      };

      const sessionId = await createSession(mockClient);
      expect(sessionId).toBe('test-session-123');
      expect(mockClient.session.create).toHaveBeenCalled();
    });

    it('should throw if session creation fails', async () => {
      const mockClient = {
        session: {
          create: jest.fn().mockResolvedValue({
            error: { message: 'Failed to create session' }
          })
        }
      };

      await expect(createSession(mockClient)).rejects.toThrow('Failed to create session');
    });

    it('should handle nested session ID in response', async () => {
      const mockClient = {
        session: {
          create: jest.fn().mockResolvedValue({
            data: { session: { id: 'nested-session-456' } }
          })
        }
      };

      const sessionId = await createSession(mockClient);
      expect(sessionId).toBe('nested-session-456');
    });

    // #267: an untitled create makes the engine spend a hidden provider request
    // (the full prompt, never ledgered) generating a title. Measured keyless on
    // opencode-ai 1.18.15: passing body.title suppresses it (0 title requests in
    // 8 sessions). Dropping the title from createSession fails these.
    it('gives every session a title, so the engine never generates one (#267)', async () => {
      const mockClient = {
        session: { create: jest.fn().mockResolvedValue({ data: { id: 's1' } }) }
      };
      await createSession(mockClient);
      expect(mockClient.session.create.mock.calls[0][0].body).toEqual({ title: 'amicus' });
    });

    it('names the task in the session title when one is passed (#267)', async () => {
      const mockClient = {
        session: { create: jest.fn().mockResolvedValue({ data: { id: 's1' } }) }
      };
      await createSession(mockClient, '/proj', 'task-9');
      expect(mockClient.session.create).toHaveBeenCalledWith({
        body: { title: 'amicus task-9' },
        query: { directory: '/proj' }
      });
    });
  });

  /**
   * v4.9 W10 Task B (#133 piece 3) — the response's `version` stops being
   * discarded.
   *
   * MEASURED 2026-08-25 against a real locally spawned engine (not read off the
   * SDK's .d.ts): `client.session.create({})` answers with
   * `data = {directory,id,projectID,slug,time,title,version}` and `version` was
   * `"1.2.20"`, exactly this checkout's `node_modules/opencode-ai` version — so
   * `Session.version` is the ENGINE's version and comparing it against the
   * installed engine is meaningful. Same run: `data.id` began with `ses_` and
   * there was no nested `data.session`.
   *
   * The return type stays a plain string on purpose. Measured: all three
   * production callers — `headless.js`, `mcp-server.js`,
   * `sidecar/interactive.js` — do `sessionId = await createSession(client, …)`
   * and use the result as a string, so an object return would have been a
   * three-file breaking change to carry one diagnostic field. The version goes
   * out through the module that owns the comparison instead.
   */
  describe('createSession captures the engine version (#133 piece 3)', () => {
    it('forwards the server-reported version to the skew detector', async () => {
      const mockClient = {
        session: {
          create: jest.fn().mockResolvedValue({ data: { id: 'ses_abc', version: '1.17.3' } })
        }
      };

      const sessionId = await createSession(mockClient);

      expect(sessionId).toBe('ses_abc');
      expect(typeof sessionId).toBe('string'); // the return shape is unchanged
      expect(mockNoteSessionVersion).toHaveBeenCalledTimes(1);
      expect(mockNoteSessionVersion).toHaveBeenCalledWith('1.17.3', { client: mockClient });
    });

    /**
     * W10 round-1 review A3: the observation is only meaningful attached to the
     * server that made it, so the CLIENT rides along and the detector derives
     * the identity (its `serverKeyForClient`, pinned in
     * tests/utils/engine-skew.test.js against the measured SDK shape). Deriving
     * it here instead would put a second reader of the SDK's internals in the
     * client wrapper, and a second place to keep true.
     */
    it('forwards the CLIENT too, so the record is attributable to one server', async () => {
      const mockClient = {
        _client: { getConfig: () => ({ baseUrl: 'http://127.0.0.1:4096' }) },
        session: {
          create: jest.fn().mockResolvedValue({ data: { id: 'ses_keyed', version: '1.17.3' } })
        }
      };

      await createSession(mockClient);

      const [, deps] = mockNoteSessionVersion.mock.calls[0];
      expect(deps.client).toBe(mockClient); // the same object, not a copy or a derived string
    });

    it('reads the version off a nested session object too', async () => {
      const mockClient = {
        session: {
          create: jest.fn().mockResolvedValue({
            data: { session: { id: 'ses_nested', version: '0.9.0' } }
          })
        }
      };

      await createSession(mockClient);
      expect(mockNoteSessionVersion).toHaveBeenCalledWith('0.9.0', { client: mockClient });
    });

    it('an older server that reports no version is forwarded as undefined, not skipped', async () => {
      // The detector owns "no version means stay silent" — see
      // tests/utils/engine-skew.test.js. Keeping the call unconditional means
      // that rule lives in exactly one place.
      const mockClient = {
        session: { create: jest.fn().mockResolvedValue({ data: { id: 'ses_old' } }) }
      };

      const sessionId = await createSession(mockClient);
      expect(sessionId).toBe('ses_old');
      expect(mockNoteSessionVersion).toHaveBeenCalledWith(undefined, { client: mockClient });
    });

    it('a detector that throws cannot break session creation', async () => {
      mockNoteSessionVersion.mockImplementationOnce(() => { throw new Error('skew module is broken'); });
      const mockClient = {
        session: {
          create: jest.fn().mockResolvedValue({ data: { id: 'ses_survives', version: '1.17.3' } })
        }
      };

      await expect(createSession(mockClient)).resolves.toBe('ses_survives');
    });

    it('a failed create never reaches the detector', async () => {
      const mockClient = {
        session: { create: jest.fn().mockResolvedValue({ error: { message: 'nope' } }) }
      };

      await expect(createSession(mockClient)).rejects.toThrow('nope');
      expect(mockNoteSessionVersion).not.toHaveBeenCalled();
    });
  });

  describe('sendPrompt', () => {
    it('should send prompt with model specification', async () => {
      const mockClient = {
        session: {
          promptAsync: jest.fn().mockResolvedValue({
            data: {
              parts: [{ type: 'text', text: 'Response text' }]
            }
          })
        }
      };

      const result = await sendPrompt(mockClient, 'session-123', {
        model: 'openrouter/google/gemini-2.5-flash',
        parts: [{ type: 'text', text: 'Hello' }]
      });

      expect(mockClient.session.promptAsync).toHaveBeenCalledWith({
        path: { id: 'session-123' },
        body: expect.objectContaining({
          model: { providerID: 'openrouter', modelID: 'google/gemini-2.5-flash' },
          parts: [{ type: 'text', text: 'Hello' }]
        })
      });
      expect(result.data.parts[0].text).toBe('Response text');
    });

    it('should include system prompt when provided', async () => {
      const mockClient = {
        session: {
          promptAsync: jest.fn().mockResolvedValue({
            data: { parts: [] }
          })
        }
      };

      await sendPrompt(mockClient, 'session-123', {
        model: 'anthropic/claude-3-5-sonnet',
        system: 'You are a helpful assistant',
        parts: [{ type: 'text', text: 'Hello' }]
      });

      expect(mockClient.session.promptAsync).toHaveBeenCalledWith({
        path: { id: 'session-123' },
        body: expect.objectContaining({
          system: 'You are a helpful assistant'
        })
      });
    });

    it('should include agent when provided', async () => {
      const mockClient = {
        session: {
          promptAsync: jest.fn().mockResolvedValue({
            data: { parts: [] }
          })
        }
      };

      await sendPrompt(mockClient, 'session-123', {
        model: 'anthropic/claude-3-5-sonnet',
        parts: [{ type: 'text', text: 'Hello' }],
        agent: 'build'
      });

      expect(mockClient.session.promptAsync).toHaveBeenCalledWith({
        path: { id: 'session-123' },
        body: expect.objectContaining({
          agent: 'build'
        })
      });
    });

    it('should include tools config when provided', async () => {
      const mockClient = {
        session: {
          promptAsync: jest.fn().mockResolvedValue({
            data: { parts: [] }
          })
        }
      };

      await sendPrompt(mockClient, 'session-123', {
        model: 'anthropic/claude-3-5-sonnet',
        parts: [{ type: 'text', text: 'Hello' }],
        tools: { Bash: true, Edit: false }
      });

      expect(mockClient.session.promptAsync).toHaveBeenCalledWith({
        path: { id: 'session-123' },
        body: expect.objectContaining({
          tools: { Bash: true, Edit: false }
        })
      });
    });

    it('should handle model as object (already parsed)', async () => {
      const mockClient = {
        session: {
          promptAsync: jest.fn().mockResolvedValue({
            data: { parts: [] }
          })
        }
      };

      await sendPrompt(mockClient, 'session-123', {
        model: { providerID: 'anthropic', modelID: 'claude-3-5-sonnet' },
        parts: [{ type: 'text', text: 'Hello' }]
      });

      expect(mockClient.session.promptAsync).toHaveBeenCalledWith({
        path: { id: 'session-123' },
        body: expect.objectContaining({
          model: { providerID: 'anthropic', modelID: 'claude-3-5-sonnet' }
        })
      });
    });

    // #218 PR 4: the effort lever goes out as `variant` (probe F2), validated
    // against the model's declared variants first (utils/engine-variants.js).
    const KIMI_DUMP = { data: { providers: [{ id: 'openrouter', models: { 'moonshotai/kimi-k3': { limit: { context: 1048576, output: 943718 }, variants: { low: { reasoning: { effort: 'low' } }, high: { reasoning: { effort: 'high' } }, max: { reasoning: { effort: 'max' } } } } } }] } };
    const HAIKU_DUMP = { data: { providers: [{ id: 'anthropic', models: { 'claude-haiku-4-5': { limit: { context: 200000, output: 64000 }, variants: { high: { thinking: { type: 'enabled', budgetTokens: 16000 } } } } } }] } };
    const COLD_DUMP = { data: { providers: [{ id: 'openrouter', models: { 'qwen/qwen3.8-max-0902': { limit: { context: 0, output: 0 }, variants: {} } } }] } };
    const clientWith = (dump) => ({
      session: { promptAsync: jest.fn().mockResolvedValue({ data: { parts: [] } }) },
      config: { providers: jest.fn().mockResolvedValue(dump) },
    });
    const NO_WAIT = { waitMs: 0, readCache: () => null };

    it('sends a declared variant as the body\'s `variant` field, never as `reasoning` (F1/F2)', async () => {
      const mockClient = clientWith(KIMI_DUMP);
      const result = await sendPrompt(mockClient, 'session-123', {
        model: 'openrouter/moonshotai/kimi-k3', parts: [{ type: 'text', text: 'Hello' }], variant: 'low', _declaration: NO_WAIT,
      });
      const body = mockClient.session.promptAsync.mock.calls[0][0].body;
      expect(body.variant).toBe('low');
      expect(body).not.toHaveProperty('reasoning');
      expect(result.sentVariant).toEqual({ variant: 'low', verified: true, waitedMs: expect.any(Number) });
    });

    it('sends every level the curated routes declare between them', async () => {
      const ALL = { data: { providers: [{ id: 'openrouter', models: { 'probe/all-levels': { limit: { context: 1050000, output: 128000 }, variants: Object.fromEntries(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map((v) => [v, { reasoning: { effort: v } }])) } } }] } };
      for (const variant of ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']) {
        const mockClient = clientWith(ALL);
        await sendPrompt(mockClient, 'session-123', { model: 'openrouter/probe/all-levels', parts: [{ type: 'text', text: 'T' }], variant, _declaration: NO_WAIT });
        expect(mockClient.session.promptAsync.mock.calls[0][0].body.variant).toBe(variant);
      }
    });

    it('refuses an undeclared variant BEFORE any request (F3) — a typed error, promptAsync never called', async () => {
      // Named mutant "SENTANYWAY": send the prompt and then throw.
      const mockClient = clientWith(KIMI_DUMP);
      await expect(sendPrompt(mockClient, 'session-123', {
        model: 'openrouter/moonshotai/kimi-k3', parts: [{ type: 'text', text: 'Hello' }], variant: 'medium', _declaration: NO_WAIT,
      })).rejects.toMatchObject({ name: 'VariantRefusedError', code: 'VARIANT_UNDECLARED', message: expect.stringContaining("does not declare a 'medium' variant — the engine's catalogue lists low, high, max") });
      expect(mockClient.session.promptAsync).not.toHaveBeenCalled();
    });

    it('refuses the direct-Anthropic enabled + budgetTokens shape over the budget (M2) with the handle\'s budget', async () => {
      const mockClient = clientWith(HAIKU_DUMP);
      await expect(sendPrompt(mockClient, 'session-123', {
        model: 'anthropic/claude-haiku-4-5', parts: [{ type: 'text', text: 'Hello' }], variant: 'high', outputBudget: 24000, _declaration: NO_WAIT,
      })).rejects.toMatchObject({ name: 'VariantRefusedError', code: 'VARIANT_OVER_BUDGET', message: expect.stringContaining('would reserve 40000 (24000 + 16000)') });
      expect(mockClient.session.promptAsync).not.toHaveBeenCalled();
    });

    it('judges the fit against the catalog ceiling when the dump echoes a budget-derived descriptor (M3; Task 2 finding M20)', async () => {
      const ECHO_DUMP = { data: { providers: [{ id: 'anthropic', models: { 'claude-haiku-4-5': { limit: { context: 200000, output: 24000 }, variants: { high: { thinking: { type: 'enabled', budgetTokens: 16000 } } } } } }] } };
      const mockClient = clientWith(ECHO_DUMP);
      await expect(sendPrompt(mockClient, 'session-123', {
        model: 'anthropic/claude-haiku-4-5', parts: [{ type: 'text', text: 'Hello' }], variant: 'high', outputBudget: 24000, _declaration: { waitMs: 0, catalogCeiling: 64000 },
      })).rejects.toMatchObject({ code: 'VARIANT_OVER_BUDGET', message: expect.stringContaining('would reserve 40000 (24000 + 16000)') });
      expect(mockClient.session.promptAsync).not.toHaveBeenCalled();
    });

    it('sends the same shape with no budget (H3) and marks it verified', async () => {
      const mockClient = clientWith(HAIKU_DUMP);
      const result = await sendPrompt(mockClient, 'session-123', { model: 'anthropic/claude-haiku-4-5', parts: [{ type: 'text', text: 'Hello' }], variant: 'high', outputBudget: null, _declaration: NO_WAIT });
      expect(mockClient.session.promptAsync.mock.calls[0][0].body.variant).toBe('high');
      expect(result.sentVariant.verified).toBe(true);
    });

    it('sends a variant to a model the catalogue does not know, marked unverified (M0 cold read)', async () => {
      const mockClient = clientWith(COLD_DUMP);
      const result = await sendPrompt(mockClient, 'session-123', { model: 'openrouter/qwen/qwen3.8-max-0902', parts: [{ type: 'text', text: 'Hello' }], variant: 'medium', _declaration: NO_WAIT });
      expect(mockClient.session.promptAsync.mock.calls[0][0].body.variant).toBe('medium');
      expect(result.sentVariant).toEqual({ variant: 'medium', verified: false, waitedMs: expect.any(Number) });
    });

    it('reads the declaration only when a variant is requested, and sends no `variant` key otherwise', async () => {
      // Named mutant "ALWAYSREAD": read the declaration unconditionally — providers() is called here.
      const mockClient = clientWith(KIMI_DUMP);
      const result = await sendPrompt(mockClient, 'session-123', { model: 'openrouter/moonshotai/kimi-k3', parts: [{ type: 'text', text: 'Hello' }] });
      expect(mockClient.config.providers).not.toHaveBeenCalled();
      expect(mockClient.session.promptAsync.mock.calls[0][0].body).not.toHaveProperty('variant');
      expect(result).not.toHaveProperty('sentVariant');
    });

    it('ignores the pre-PR-4 `reasoning` option — it was never a prompt field (F1)', async () => {
      // Named mutant "REASONINGLEAK": forward options.reasoning onto the body.
      const mockClient = clientWith(KIMI_DUMP);
      await sendPrompt(mockClient, 'session-123', { model: 'openrouter/moonshotai/kimi-k3', parts: [{ type: 'text', text: 'Hello' }], reasoning: { effort: 'low' } });
      const body = mockClient.session.promptAsync.mock.calls[0][0].body;
      expect(body).not.toHaveProperty('reasoning');
      expect(body).not.toHaveProperty('variant');
    });

    it('resolves the declaration from the SDK-shaped model object too', async () => {
      const mockClient = clientWith(KIMI_DUMP);
      await sendPrompt(mockClient, 'session-123', { model: { providerID: 'openrouter', modelID: 'moonshotai/kimi-k3' }, parts: [{ type: 'text', text: 'Hello' }], variant: 'low', _declaration: NO_WAIT });
      expect(mockClient.session.promptAsync.mock.calls[0][0].body.variant).toBe('low');
    });

    it('carries the unreadable reason onto sentVariant and still SENDS (EP-3)', async () => {
      // Named mutant "UNREADABLEISCOLD" (src/utils/engine-variants.js): the error tuple reads as
      // an empty provider list — `sentVariant.unreadable` is then absent.
      const mockClient = clientWith({ error: {}, response: { status: 500 } });
      const result = await sendPrompt(mockClient, 'session-123', {
        model: 'openrouter/moonshotai/kimi-k3', parts: [{ type: 'text', text: 'T' }], variant: 'low', _declaration: NO_WAIT,
      });
      expect(mockClient.session.promptAsync.mock.calls[0][0].body.variant).toBe('low');
      expect(result.sentVariant).toMatchObject({ variant: 'low', verified: false, unreadable: 'HTTP 500' });
    });

    it('a thrown /config/providers read sends the level unverified with the error on sentVariant (council #235 r1)', async () => {
      // Named mutant "THROWNREADFAILS" (src/utils/engine-variants.js): drop the try/catch — sendPrompt rejects with ECONNRESET.
      const mockClient = clientWith(KIMI_DUMP);
      mockClient.config.providers.mockRejectedValue(new Error('ECONNRESET'));
      const result = await sendPrompt(mockClient, 'session-123', {
        model: 'openrouter/moonshotai/kimi-k3', parts: [{ type: 'text', text: 'T' }], variant: 'low', _declaration: NO_WAIT,
      });
      expect(mockClient.session.promptAsync.mock.calls[0][0].body.variant).toBe('low');
      expect(result.sentVariant).toMatchObject({ variant: 'low', verified: false, unreadable: 'read threw: ECONNRESET' });
    });

    it('a row that is nothing but amicus\'s descriptor is unknown and sent unverified — no `ambiguous` key survives (council #235 r3 C1/B1)', async () => {
      // Named mutant "BUDGETGATE" (src/utils/engine-variants.js): restore the budget-gated echo
      // path and this row is reported `ambiguous` again — a key no schema, doc or CHANGELOG carries.
      const ECHO_ONLY = { data: { providers: [{ id: 'openrouter', models: { 'qwen/qwen3.8-max-0902': { id: 'qwen/qwen3.8-max-0902', providerID: 'openrouter', name: 'qwen/qwen3.8-max-0902', family: '', release_date: '', cost: { input: 0, output: 0, cache: { read: 0, write: 0 } }, capabilities: { temperature: false, reasoning: false, attachment: false, toolcall: true }, status: 'active', options: {}, headers: {}, limit: { context: 1000000, output: 24000 }, variants: {} } } }] } };
      const mockClient = clientWith(ECHO_ONLY);
      const result = await sendPrompt(mockClient, 'session-123', {
        model: 'openrouter/qwen/qwen3.8-max-0902', parts: [{ type: 'text', text: 'T' }], variant: 'low', outputBudget: 24000, _declaration: { waitMs: 0, catalogCeiling: 131072, readCache: () => null },
      });
      expect(mockClient.session.promptAsync.mock.calls[0][0].body.variant).toBe('low');
      expect(result.sentVariant).toMatchObject({ variant: 'low', verified: false });
      expect(result.sentVariant).not.toHaveProperty('ambiguous');
      const { formatUnverifiedVariantNote } = require('../src/utils/engine-variants');
      expect(formatUnverifiedVariantNote({ model: 'openrouter/qwen/qwen3.8-max-0902', variant: 'low', waitedMs: result.sentVariant.waitedMs, unreadable: result.sentVariant.unreadable }))
        .toContain('did not know openrouter/qwen/qwen3.8-max-0902 within');
      const plain = clientWith(KIMI_DUMP);
      const r2 = await sendPrompt(plain, 'session-123', { model: 'openrouter/moonshotai/kimi-k3', parts: [{ type: 'text', text: 'T' }], variant: 'low', outputBudget: null, _declaration: NO_WAIT });
      expect(r2.sentVariant.verified).toBe(true);
      expect(r2.sentVariant).not.toHaveProperty('ambiguous');
    });

    it('a budget does not buy an unverified send — a variant-less ENGINE row is refused either way (council #235 r3 C1/B1)', async () => {
      // Named mutant "BUDGETSTILLSENDS": let a configured outputBudget put this row back on the
      // unverified-send path — it resolves with `sentVariant.verified === false` instead of
      // refusing, which IS the blocker. Measured: F3/M7 make that send a certain wire no-op.
      const ENGINE_NOVARIANTS = { data: { providers: [{ id: 'openai', models: { 'gpt-4o': { id: 'gpt-4o', providerID: 'openai', name: 'GPT-4o', family: 'gpt', release_date: '2024-05-13', cost: { input: 2.5, output: 10, cache: { read: 0, write: 0 } }, capabilities: { temperature: true, reasoning: false, attachment: true, toolcall: true }, status: 'active', options: {}, headers: {}, limit: { context: 128000, output: 16384 }, variants: {} } } }] } };
      const budgeted = clientWith(ENGINE_NOVARIANTS);
      const opts = (outputBudget) => ({ model: 'openai/gpt-4o', parts: [{ type: 'text', text: 'T' }], variant: 'high', outputBudget, _declaration: { waitMs: 0, catalogCeiling: 16384, readCache: () => null } });
      await expect(sendPrompt(budgeted, 'session-123', opts(24000))).rejects.toThrow(/^VARIANT_UNDECLARED: openai\/gpt-4o declares no variants at all/);
      expect(budgeted.session.promptAsync).not.toHaveBeenCalled();
      const unbudgeted = clientWith(ENGINE_NOVARIANTS);
      await expect(sendPrompt(unbudgeted, 'session-123', opts(null))).rejects.toThrow(/^VARIANT_UNDECLARED: openai\/gpt-4o declares no variants at all/);
      expect(unbudgeted.session.promptAsync).not.toHaveBeenCalled();
    });

    it('never sends after the caller abandoned the declaration wait (EP-2)', async () => {
      // Named mutant "SENDAFTERABANDON": drop the `options.signal.aborted` check before checkVariant.
      const signal = { aborted: false };
      const mockClient = clientWith(KIMI_DUMP);
      mockClient.config.providers.mockImplementation(async () => { signal.aborted = true; return KIMI_DUMP; });
      await expect(sendPrompt(mockClient, 'session-123', { model: 'openrouter/moonshotai/kimi-k3', parts: [{ type: 'text', text: 'T' }], variant: 'low', signal, _declaration: NO_WAIT }))
        .rejects.toThrow('sendPrompt abandoned: the caller gave up during the declaration wait; nothing was sent');
      expect(mockClient.session.promptAsync).not.toHaveBeenCalled();
    });
  });

  describe('getMessages', () => {
    it('should retrieve messages for a session', async () => {
      const mockClient = {
        session: {
          messages: jest.fn().mockResolvedValue({
            data: [
              { id: 'msg-1', parts: [{ type: 'text', text: 'Hello' }] },
              { id: 'msg-2', parts: [{ type: 'text', text: 'World' }] }
            ]
          })
        }
      };

      const messages = await getMessages(mockClient, 'session-123');
      expect(messages).toHaveLength(2);
      expect(mockClient.session.messages).toHaveBeenCalledWith({
        path: { id: 'session-123' }
      });
    });

    it('should return empty array if no messages', async () => {
      const mockClient = {
        session: {
          messages: jest.fn().mockResolvedValue({
            data: []
          })
        }
      };

      const messages = await getMessages(mockClient, 'session-123');
      expect(messages).toEqual([]);
    });

    it('logs and returns [] when the SDK response has no data array (error branch)', async () => {
      const { logger } = require('../src/utils/logger');
      const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
      const mockClient = {
        session: {
          messages: jest.fn().mockResolvedValue({
            response: { status: 500 },
            error: { message: 'boom' }
            // note: no `data` key
          })
        }
      };

      const messages = await getMessages(mockClient, 'session-err');
      expect(messages).toEqual([]);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      // context should carry the sessionId + surfaced error for diagnostics
      expect(warnSpy.mock.calls[0][1]).toMatchObject({ sessionId: 'session-err' });
      warnSpy.mockRestore();
    });

    it('does NOT log when the session genuinely has zero messages (data: [])', async () => {
      const { logger } = require('../src/utils/logger');
      const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
      const mockClient = {
        session: {
          messages: jest.fn().mockResolvedValue({ data: [] })
        }
      };

      const messages = await getMessages(mockClient, 'session-empty');
      expect(messages).toEqual([]);
      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  // Lane sec fix round 1, review M3: the two log sinks that print an engine/SDK error body.
  // MCP-spawned runs log at 'info' into <sessionDir>/debug.log, so both lines are persisted.
  describe('the logged SDK error body is redacted (review M3)', () => {
    // Obviously fake: 'FAKE' plus 60 zeros, in the `/keys/<id>` shape, plus a bare key
    // assembled from pieces so this source never carries one.
    const FAKE_ID = `FAKE${'0'.repeat(60)}`;
    const BARE_ID = `FAKEBARE${'0'.repeat(56)}`;
    const TAINT = `refused for ${['sk', 'or', 'v1', BARE_ID].join('-')}, see https://openrouter.ai/keys/${FAKE_ID}`;
    const clean = (text) => {
      expect(text).toContain('refused for <redacted>, see https://openrouter.ai/keys/<redacted>');
      expect(text).not.toContain(FAKE_ID);
      expect(text).not.toContain(BARE_ID);
    };

    it('M3a sendPrompt: a status-less error body logged at ERROR level carries no key', async () => {
      const { logger } = require('../src/utils/logger');
      const errSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
      const mockClient = { session: { promptAsync: jest.fn().mockResolvedValue({ error: { message: TAINT } }) } };
      await sendPrompt(mockClient, 'session-m3', {
        model: 'openrouter/google/gemini-2.5-flash', parts: [{ type: 'text', text: 'Hello' }],
      });
      const line = errSpy.mock.calls.find((c) => c[0] === 'promptAsync returned error (continuing to poll)');
      expect(line).toBeDefined();
      clean(String(line[1].error));
      errSpy.mockRestore();
    });

    it('M3b sendPrompt: an error body with no message is stringified, then redacted', async () => {
      const { logger } = require('../src/utils/logger');
      const errSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
      const mockClient = { session: { promptAsync: jest.fn().mockResolvedValue({ error: { data: { detail: TAINT } } }) } };
      await sendPrompt(mockClient, 'session-m3b', {
        model: 'openrouter/google/gemini-2.5-flash', parts: [{ type: 'text', text: 'Hello' }],
      });
      const line = errSpy.mock.calls.find((c) => c[0] === 'promptAsync returned error (continuing to poll)');
      clean(String(line[1].error));
      errSpy.mockRestore();
    });

    it('M3c getMessages: the no-data-array warning carries no key', async () => {
      const { logger } = require('../src/utils/logger');
      const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
      const mockClient = { session: { messages: jest.fn().mockResolvedValue({ error: { message: TAINT } }) } };
      expect(await getMessages(mockClient, 'session-m3c')).toEqual([]);
      clean(String(warnSpy.mock.calls[0][1].error));
      warnSpy.mockRestore();
    });

    // Re-review R1-M2: a NON-string `.message` passed through the redactor untouched and the
    // logger serialized it, key and all. Each sink now redacts the final string it logs.
    const NON_STRING_MESSAGES = [
      ['an object', { detail: TAINT }],
      ['an array', ['first', TAINT]],
    ];
    const finalText = (value) => (typeof value === 'string' ? value : JSON.stringify(value));

    it.each(NON_STRING_MESSAGES)('M3d sendPrompt: %s-valued message is stringified, then redacted', async (_kind, message) => {
      const { logger } = require('../src/utils/logger');
      const errSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
      const mockClient = { session: { promptAsync: jest.fn().mockResolvedValue({ error: { message } }) } };
      await sendPrompt(mockClient, 'session-m3d', {
        model: 'openrouter/google/gemini-2.5-flash', parts: [{ type: 'text', text: 'Hello' }],
      });
      const line = errSpy.mock.calls.find((c) => c[0] === 'promptAsync returned error (continuing to poll)');
      expect(typeof line[1].error).toBe('string');
      clean(finalText(line[1].error));
      errSpy.mockRestore();
    });

    it.each(NON_STRING_MESSAGES)('M3e getMessages: %s-valued message is stringified, then redacted', async (_kind, message) => {
      const { logger } = require('../src/utils/logger');
      const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
      const mockClient = { session: { messages: jest.fn().mockResolvedValue({ error: { message } }) } };
      expect(await getMessages(mockClient, 'session-m3e')).toEqual([]);
      expect(typeof warnSpy.mock.calls[0][1].error).toBe('string');
      clean(finalText(warnSpy.mock.calls[0][1].error));
      warnSpy.mockRestore();
    });

    // Lane sec final round: serializing a non-string message must never throw on the launch
    // path. A body that cannot be serialized logs a fixed placeholder, and the call goes on.
    const circular = () => { const o = { detail: 'x' }; o.self = o; return o; };
    const throwingGetter = () => ({ get detail() { throw new Error('boom'); } });
    const UNSERIALIZABLE = [['a circular object', circular], ['an object whose getter throws', throwingGetter]];

    it.each(UNSERIALIZABLE)('M3f sendPrompt: %s as the message logs a placeholder and does not throw', async (_kind, make) => {
      const { logger } = require('../src/utils/logger');
      const errSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
      const result = { error: { message: make() } };
      const mockClient = { session: { promptAsync: jest.fn().mockResolvedValue(result) } };
      await expect(sendPrompt(mockClient, 'session-m3f', {
        model: 'openrouter/google/gemini-2.5-flash', parts: [{ type: 'text', text: 'Hello' }],
      })).resolves.toBe(result);
      const line = errSpy.mock.calls.find((c) => c[0] === 'promptAsync returned error (continuing to poll)');
      expect(line[1].error).toBe('[unserializable error]');
      errSpy.mockRestore();
    });

    it.each(UNSERIALIZABLE)('M3g getMessages: %s as the message logs a placeholder and returns []', async (_kind, make) => {
      const { logger } = require('../src/utils/logger');
      const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
      const mockClient = { session: { messages: jest.fn().mockResolvedValue({ error: { message: make() } }) } };
      await expect(getMessages(mockClient, 'session-m3g')).resolves.toEqual([]);
      expect(warnSpy.mock.calls[0][1].error).toBe('[unserializable error]');
      warnSpy.mockRestore();
    });

    // Lane sec close-out: an empty or missing error body logs exactly what base b8b871ec
    // logged (`result.error && (result.error.message || JSON.stringify(result.error))`), never
    // the text "undefined". A function-valued error serializes to undefined, as in base.
    it.each([
      ['an undefined error', { error: undefined }, undefined],
      ['a null error', { error: null }, null],
      ['an empty-string error', { error: '' }, ''],
      ['a missing error field', {}, undefined],
      ['a function-valued error', { error: function notSerializable() {} }, undefined],
    ])('M3h getMessages: %s logs what base logged', async (_kind, response, expected) => {
      const { logger } = require('../src/utils/logger');
      const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
      const mockClient = { session: { messages: jest.fn().mockResolvedValue(response) } };
      await expect(getMessages(mockClient, 'session-m3h')).resolves.toEqual([]);
      expect(warnSpy.mock.calls[0][1].error).toBe(expected);
      warnSpy.mockRestore();
    });
  });

  describe('checkHealth', () => {
    it('should return true when server is healthy', async () => {
      const mockClient = {
        global: {
          event: jest.fn().mockResolvedValue({})
        },
        config: {
          get: jest.fn().mockResolvedValue({ data: { version: '1.0' } })
        }
      };

      const isHealthy = await checkHealth(mockClient);
      expect(isHealthy).toBe(true);
    });

    it('should return false when server is not responding', async () => {
      const mockClient = {
        config: {
          get: jest.fn().mockRejectedValue(new Error('Connection refused'))
        }
      };

      const isHealthy = await checkHealth(mockClient);
      expect(isHealthy).toBe(false);
    });
  });

  describe('getChildren', () => {
    it('should get child sessions for a parent', async () => {
      const mockClient = {
        session: {
          children: jest.fn().mockResolvedValue({
            data: [
              { id: 'child-1', parentID: 'parent-123' },
              { id: 'child-2', parentID: 'parent-123' }
            ]
          })
        }
      };

      const { getChildren } = require('../src/opencode-client');
      const children = await getChildren(mockClient, 'parent-123');

      expect(children).toHaveLength(2);
      expect(mockClient.session.children).toHaveBeenCalledWith({
        path: { id: 'parent-123' }
      });
    });

    it('should return empty array if no children', async () => {
      const mockClient = {
        session: {
          children: jest.fn().mockResolvedValue({
            data: []
          })
        }
      };

      const { getChildren } = require('../src/opencode-client');
      const children = await getChildren(mockClient, 'parent-123');

      expect(children).toEqual([]);
    });
  });

  describe('sendPromptAsync alias', () => {
    it('should be the same function as sendPrompt', () => {
      const { sendPrompt, sendPromptAsync } = require('../src/opencode-client');
      expect(sendPromptAsync).toBe(sendPrompt);
    });
  });

  describe('getSessionStatus', () => {
    it('should get session status', async () => {
      const mockClient = {
        session: {
          status: jest.fn().mockResolvedValue({
            data: { status: 'completed', id: 'session-123' }
          })
        }
      };

      const { getSessionStatus } = require('../src/opencode-client');
      const status = await getSessionStatus(mockClient, 'session-123');

      expect(status).toEqual({ status: 'completed', id: 'session-123' });
      expect(mockClient.session.status).toHaveBeenCalledWith({
        path: { id: 'session-123' }
      });
    });
  });

  describe('directory threading (#48)', () => {
    // The optional `directory` param defaults to undefined. When no caller
    // passes it, every session call MUST be byte-for-byte identical to today —
    // NO `query` key may appear in the args object (adding `query: {}` or
    // `query: { directory: undefined }` would change the wire shape).
    // When a caller DOES pass directory, it must surface as `query.directory`.

    describe('createSession', () => {
      const makeClient = () => ({
        session: {
          create: jest.fn().mockResolvedValue({ data: { id: 's1' } })
        }
      });

      it('omits query entirely when no directory is passed (no-op)', async () => {
        const client = makeClient();
        const { createSession } = require('../src/opencode-client');
        await createSession(client);
        // The pre-#48 shape plus #267's title: no query key at all.
        expect(client.session.create).toHaveBeenCalledWith({ body: { title: 'amicus' } });
        expect(client.session.create.mock.calls[0][0]).not.toHaveProperty('query');
      });

      it('includes query.directory when a directory is passed', async () => {
        const client = makeClient();
        const { createSession } = require('../src/opencode-client');
        await createSession(client, '/proj/dir');
        expect(client.session.create).toHaveBeenCalledWith({
          body: { title: 'amicus' },
          query: { directory: '/proj/dir' }
        });
      });
    });

    describe('sendPrompt', () => {
      const makeClient = () => ({
        session: {
          promptAsync: jest.fn().mockResolvedValue({ data: { parts: [] } })
        }
      });

      it('omits query entirely when no directory is passed (no-op)', async () => {
        const client = makeClient();
        const { sendPrompt } = require('../src/opencode-client');
        await sendPrompt(client, 's1', {
          model: 'anthropic/claude-3-5-sonnet',
          parts: [{ type: 'text', text: 'hi' }]
        });
        const args = client.session.promptAsync.mock.calls[0][0];
        expect(args).not.toHaveProperty('query');
        expect(Object.keys(args).sort()).toEqual(['body', 'path']);
      });

      it('includes query.directory when a directory is passed', async () => {
        const client = makeClient();
        const { sendPrompt } = require('../src/opencode-client');
        await sendPrompt(client, 's1', {
          model: 'anthropic/claude-3-5-sonnet',
          parts: [{ type: 'text', text: 'hi' }],
          directory: '/proj/dir'
        });
        const args = client.session.promptAsync.mock.calls[0][0];
        expect(args.query).toEqual({ directory: '/proj/dir' });
        expect(args.path).toEqual({ id: 's1' });
      });
    });

    describe('getMessages', () => {
      const makeClient = () => ({
        session: {
          messages: jest.fn().mockResolvedValue({ data: [] })
        }
      });

      it('omits query entirely when no directory is passed (no-op)', async () => {
        const client = makeClient();
        const { getMessages } = require('../src/opencode-client');
        await getMessages(client, 's1');
        expect(client.session.messages).toHaveBeenCalledWith({
          path: { id: 's1' }
        });
        expect(client.session.messages.mock.calls[0][0]).not.toHaveProperty('query');
      });

      it('includes query.directory when a directory is passed', async () => {
        const client = makeClient();
        const { getMessages } = require('../src/opencode-client');
        await getMessages(client, 's1', '/proj/dir');
        expect(client.session.messages).toHaveBeenCalledWith({
          path: { id: 's1' },
          query: { directory: '/proj/dir' }
        });
      });
    });

    describe('getSessionStatus', () => {
      const makeClient = () => ({
        session: {
          status: jest.fn().mockResolvedValue({ data: {} })
        }
      });

      it('omits query entirely when no directory is passed (no-op)', async () => {
        const client = makeClient();
        const { getSessionStatus } = require('../src/opencode-client');
        await getSessionStatus(client, 's1');
        expect(client.session.status).toHaveBeenCalledWith({
          path: { id: 's1' }
        });
        expect(client.session.status.mock.calls[0][0]).not.toHaveProperty('query');
      });

      it('includes query.directory when a directory is passed', async () => {
        const client = makeClient();
        const { getSessionStatus } = require('../src/opencode-client');
        await getSessionStatus(client, 's1', '/proj/dir');
        expect(client.session.status).toHaveBeenCalledWith({
          path: { id: 's1' },
          query: { directory: '/proj/dir' }
        });
      });
    });

    describe('abortSession', () => {
      const makeClient = () => ({
        session: {
          abort: jest.fn().mockResolvedValue({ data: true })
        }
      });

      it('omits query entirely when no directory is passed (no-op)', async () => {
        const client = makeClient();
        const { abortSession } = require('../src/opencode-client');
        await abortSession(client, 's1');
        expect(client.session.abort).toHaveBeenCalledWith({
          path: { id: 's1' }
        });
        expect(client.session.abort.mock.calls[0][0]).not.toHaveProperty('query');
      });

      it('includes query.directory when a directory is passed', async () => {
        const client = makeClient();
        const { abortSession } = require('../src/opencode-client');
        await abortSession(client, 's1', '/proj/dir');
        expect(client.session.abort).toHaveBeenCalledWith({
          path: { id: 's1' },
          query: { directory: '/proj/dir' }
        });
      });
    });
  });

  describe('loadMcpConfig', () => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');

    beforeEach(() => {
      jest.spyOn(fs, 'existsSync');
      jest.spyOn(fs, 'readFileSync');
    });

    afterEach(() => {
      fs.existsSync.mockRestore();
      fs.readFileSync.mockRestore();
    });

    it('should return null if no config file exists', () => {
      fs.existsSync.mockReturnValue(false);

      const { loadMcpConfig } = require('../src/opencode-client');
      const result = loadMcpConfig();

      expect(result).toBeNull();
    });

    it('should load MCP config from global opencode.json', () => {
      const globalConfigPath = path.join(os.homedir(), '.config', 'opencode', 'opencode.json');
      const mcpConfig = {
        'my-server': {
          type: 'local',
          command: ['npx', 'my-mcp-server'],
          enabled: true
        }
      };

      fs.existsSync.mockImplementation((p) => p === globalConfigPath);
      fs.readFileSync.mockReturnValue(JSON.stringify({ mcp: mcpConfig }));

      const { loadMcpConfig } = require('../src/opencode-client');
      const result = loadMcpConfig();

      expect(result).toEqual(mcpConfig);
    });

    it('should load MCP config from custom config path', () => {
      const customPath = '/custom/path/opencode.json';
      const mcpConfig = {
        'custom-server': {
          type: 'remote',
          url: 'https://mcp.example.com',
          enabled: true
        }
      };

      fs.existsSync.mockImplementation((p) => p === customPath);
      fs.readFileSync.mockReturnValue(JSON.stringify({ mcp: mcpConfig }));

      const { loadMcpConfig } = require('../src/opencode-client');
      const result = loadMcpConfig(customPath);

      expect(result).toEqual(mcpConfig);
    });

    it('should return null if config has no mcp section', () => {
      const globalConfigPath = path.join(os.homedir(), '.config', 'opencode', 'opencode.json');

      fs.existsSync.mockImplementation((p) => p === globalConfigPath);
      fs.readFileSync.mockReturnValue(JSON.stringify({ model: 'gemini-2.5' }));

      const { loadMcpConfig } = require('../src/opencode-client');
      const result = loadMcpConfig();

      expect(result).toBeNull();
    });

    it('should return null if mcp section is empty', () => {
      const globalConfigPath = path.join(os.homedir(), '.config', 'opencode', 'opencode.json');

      fs.existsSync.mockImplementation((p) => p === globalConfigPath);
      fs.readFileSync.mockReturnValue(JSON.stringify({ mcp: {} }));

      const { loadMcpConfig } = require('../src/opencode-client');
      const result = loadMcpConfig();

      expect(result).toBeNull();
    });

    it('should handle JSON parse errors gracefully', () => {
      const globalConfigPath = path.join(os.homedir(), '.config', 'opencode', 'opencode.json');

      fs.existsSync.mockImplementation((p) => p === globalConfigPath);
      fs.readFileSync.mockReturnValue('invalid json {');

      const { loadMcpConfig } = require('../src/opencode-client');
      const result = loadMcpConfig();

      expect(result).toBeNull();
    });

    it('resolves the project opencode.json against the passed projectDir, not cwd (M8)', () => {
      const projectDir = path.join(path.sep, 'target', 'project');
      const projectConfigPath = path.join(projectDir, 'opencode.json');
      const cwdConfigPath = path.join(process.cwd(), 'opencode.json');
      const mcpConfig = {
        'proj-server': { type: 'local', command: ['node', 'srv.js'], enabled: true }
      };

      // Only the project-dir config exists — NOT the cwd one.
      fs.existsSync.mockImplementation((p) => p === projectConfigPath);
      fs.readFileSync.mockImplementation((p) => {
        if (p === projectConfigPath) { return JSON.stringify({ mcp: mcpConfig }); }
        throw new Error(`unexpected read: ${p}`);
      });

      const { loadMcpConfig } = require('../src/opencode-client');
      const result = loadMcpConfig(undefined, projectDir, { trusted: true });

      expect(result).toEqual(mcpConfig);
      // Must have probed the project-dir path, and must NOT have found config via cwd.
      expect(fs.existsSync).toHaveBeenCalledWith(projectConfigPath);
      // Guard: if cwd differs from projectDir, the cwd path was not the source.
      if (cwdConfigPath !== projectConfigPath) {
        expect(fs.existsSync).not.toHaveBeenCalledWith(cwdConfigPath);
      }
    });

    it('falls back to process.cwd() for the project config when projectDir is omitted', () => {
      const cwdConfigPath = path.join(process.cwd(), 'opencode.json');
      const mcpConfig = {
        'cwd-server': { type: 'local', command: ['node', 'srv.js'], enabled: true }
      };

      fs.existsSync.mockImplementation((p) => p === cwdConfigPath);
      fs.readFileSync.mockReturnValue(JSON.stringify({ mcp: mcpConfig }));

      const { loadMcpConfig } = require('../src/opencode-client');
      const result = loadMcpConfig(undefined, undefined, { trusted: true });

      expect(result).toEqual(mcpConfig);
      expect(fs.existsSync).toHaveBeenCalledWith(cwdConfigPath);
    });
  });

  describe('parseMcpSpec', () => {
    it('should parse remote server URL format (name=url)', () => {
      const { parseMcpSpec } = require('../src/opencode-client');
      const result = parseMcpSpec('my-server=https://mcp.example.com');

      expect(result).toEqual({
        name: 'my-server',
        config: {
          type: 'remote',
          url: 'https://mcp.example.com',
          enabled: true
        }
      });
    });

    it('should parse local server command format (name=command)', () => {
      const { parseMcpSpec } = require('../src/opencode-client');
      const result = parseMcpSpec('my-server=npx my-mcp-server');

      expect(result).toEqual({
        name: 'my-server',
        config: {
          type: 'local',
          command: ['npx', 'my-mcp-server'],
          enabled: true
        }
      });
    });

    it('should parse JSON format', () => {
      const { parseMcpSpec } = require('../src/opencode-client');
      const jsonSpec = JSON.stringify({
        'custom-server': {
          type: 'local',
          command: ['node', 'server.js'],
          environment: { API_KEY: 'xxx' }
        }
      });
      const result = parseMcpSpec(jsonSpec);

      expect(result).toEqual({
        name: 'custom-server',
        config: {
          type: 'local',
          command: ['node', 'server.js'],
          environment: { API_KEY: 'xxx' }
        }
      });
    });

    it('should handle http URLs as remote', () => {
      const { parseMcpSpec } = require('../src/opencode-client');
      const result = parseMcpSpec('local-server=http://localhost:3000');

      expect(result).toEqual({
        name: 'local-server',
        config: {
          type: 'remote',
          url: 'http://localhost:3000',
          enabled: true
        }
      });
    });

    it('should return null for invalid format (no =)', () => {
      const { parseMcpSpec } = require('../src/opencode-client');
      const result = parseMcpSpec('invalid-format');

      expect(result).toBeNull();
    });

    it('should return null for invalid JSON', () => {
      const { parseMcpSpec } = require('../src/opencode-client');
      const result = parseMcpSpec('{invalid json');

      expect(result).toBeNull();
    });

    it('should handle empty name gracefully', () => {
      const { parseMcpSpec } = require('../src/opencode-client');
      const result = parseMcpSpec('=https://mcp.example.com');

      expect(result).toBeNull();
    });

    it('keeps a quoted command path with spaces as one token (L4)', () => {
      const { parseMcpSpec } = require('../src/opencode-client');
      const result = parseMcpSpec('my-server="C:\\Program Files\\node\\node.exe" server.js');

      expect(result).toEqual({
        name: 'my-server',
        config: {
          type: 'local',
          command: ['C:\\Program Files\\node\\node.exe', 'server.js'],
          enabled: true
        }
      });
    });

    it('still splits an unquoted command on whitespace (L4 back-compat)', () => {
      const { parseMcpSpec } = require('../src/opencode-client');
      const result = parseMcpSpec('my-server=npx  my-mcp-server --flag');

      // Collapses the double space and keeps every bare token.
      expect(result.config.command).toEqual(['npx', 'my-mcp-server', '--flag']);
    });
  });
});

describe('buildServerHandle (F3 #15 / B06 teardown race)', () => {
  test('prefers sdkServer.pid over the port scan', () => {
    const { buildServerHandle } = require('../src/opencode-client');
    const server = buildServerHandle(
      { url: 'http://127.0.0.1:4096', close: () => {}, pid: 111 },
      { findListenerPid: () => 999, kill: () => {} }
    );
    expect(server.goPid).toBe(111);
  });

  describe('close() (B06: direct SIGTERM to goPid + REF\'d escalation, not an unref\'d SIGKILL timer)', () => {
    test('SIGTERMs goPid directly on close (real escalation primitive, injected kill), in addition to sdkServer.close()', async () => {
      // Uses the REAL waitThenKill (not mocked) so this proves close() actually
      // wires the escalation primitive to send a SIGTERM to goPid — not just
      // that it calls some injected function.
      let alive = true;
      const kill = jest.fn((pid, sig) => {
        if (!alive) { const e = new Error('ESRCH'); e.code = 'ESRCH'; throw e; }
        if (sig === 'SIGTERM') { alive = false; } // dies immediately after TERM
      });
      const sdkClose = jest.fn();
      const { buildServerHandle } = require('../src/opencode-client');
      const server = buildServerHandle(
        { url: 'http://127.0.0.1:4096', close: sdkClose },
        { findListenerPid: () => 24680, kill, logger: { debug: () => {} } }
      );
      await server.close();
      expect(sdkClose).toHaveBeenCalled();
      const termCalls = kill.mock.calls.filter(([pid, sig]) => pid === 24680 && sig === 'SIGTERM');
      expect(termCalls).toHaveLength(1);
      // Process died right after TERM — escalation must NOT have needed SIGKILL.
      const killCalls = kill.mock.calls.filter(([, sig]) => sig === 'SIGKILL');
      expect(killCalls).toHaveLength(0);
    });

    test('engages the escalation primitive on goPid with a bounded (~2s) grace, no upfront wait', async () => {
      const waitThenKill = jest.fn(async () => ({ killed: [24680], exited: [], escalated: [24680] }));
      const { buildServerHandle } = require('../src/opencode-client');
      const server = buildServerHandle(
        { url: 'http://127.0.0.1:4096', close: () => {} },
        {
          findListenerPid: () => 24680,
          kill: () => {},
          logger: { debug: () => {} },
          waitThenKill,
        }
      );
      await server.close();
      expect(waitThenKill).toHaveBeenCalledTimes(1);
      const [pids, opts] = waitThenKill.mock.calls[0];
      expect(pids).toBe(24680);
      // No upfront grace before the direct SIGTERM — the SDK's close() never
      // reaches the Go binary, so there is nothing worth waiting for first.
      expect(opts.graceMs).toBe(0);
      expect(opts.escalate).toEqual(expect.objectContaining({ killGraceMs: 2000 }));
    });

    test('escalation primitive (real, unmocked) SIGKILLs goPid when it survives the SIGTERM', async () => {
      jest.useFakeTimers();
      const kill = jest.fn(); // never throws => pid is "always alive" until SIGKILL
      const { buildServerHandle } = require('../src/opencode-client');
      const server = buildServerHandle(
        { url: 'http://127.0.0.1:4096', close: () => {} },
        { findListenerPid: () => 24680, kill, logger: { debug: () => {} } }
      );
      const closed = server.close();
      await jest.advanceTimersByTimeAsync(2000); // CLOSE_KILL_GRACE_MS
      await closed;
      const termCalls = kill.mock.calls.filter(([pid, sig]) => pid === 24680 && sig === 'SIGTERM');
      const killCalls = kill.mock.calls.filter(([pid, sig]) => pid === 24680 && sig === 'SIGKILL');
      expect(termCalls).toHaveLength(1);
      expect(killCalls).toHaveLength(1);
      // TERM must be observed strictly before KILL.
      const sigOrder = kill.mock.calls.map(([, sig]) => sig).filter((s) => s !== 0);
      expect(sigOrder.indexOf('SIGTERM')).toBeLessThan(sigOrder.indexOf('SIGKILL'));
      jest.useRealTimers();
    });

    test('skips goPid === process.pid (degenerate self-pid guard)', async () => {
      const kill = jest.fn();
      const waitThenKill = jest.fn(async () => ({ killed: [], exited: [], escalated: [] }));
      const { buildServerHandle } = require('../src/opencode-client');
      const server = buildServerHandle(
        { url: 'http://127.0.0.1:4096', close: () => {} },
        { findListenerPid: () => process.pid, kill, logger: { debug: () => {} }, waitThenKill }
      );
      await server.close();
      expect(kill).not.toHaveBeenCalled();
      expect(waitThenKill).not.toHaveBeenCalled();
    });

    test('skips a falsy goPid entirely — no signals, no escalation call', async () => {
      const kill = jest.fn();
      const waitThenKill = jest.fn(async () => ({ killed: [], exited: [], escalated: [] }));
      const { buildServerHandle } = require('../src/opencode-client');
      const server = buildServerHandle(
        { url: 'http://127.0.0.1:4096', close: () => {} },
        { findListenerPid: () => null, kill, logger: { debug: () => {} }, waitThenKill }
      );
      await server.close();
      expect(kill).not.toHaveBeenCalled();
      expect(waitThenKill).not.toHaveBeenCalled();
    });

    test('does not arm the old unref\'d SIGKILL timer (no fallback setTimeout survives event-loop drain)', async () => {
      jest.useFakeTimers();
      const kill = jest.fn();
      const waitThenKill = jest.fn(async () => ({ killed: [], exited: [24680], escalated: [] }));
      const { buildServerHandle } = require('../src/opencode-client');
      const server = buildServerHandle(
        { url: 'http://127.0.0.1:4096', close: () => {} },
        { findListenerPid: () => 24680, kill, logger: { debug: () => {} }, waitThenKill }
      );
      await server.close();
      // Advance well past the old 2s fallback window — no timer-driven SIGKILL
      // should fire from close() itself; all killing now flows through the
      // injected (and already-awaited) waitThenKill call above.
      jest.advanceTimersByTime(5000);
      const killSignals = kill.mock.calls.filter(([, sig]) => sig === 'SIGKILL');
      expect(killSignals).toHaveLength(0);
      jest.useRealTimers();
    });
  });
});

describe('provider error detection (#37)', () => {
  const {
    providerErrorReason,
    INSUFFICIENT_CREDITS_REASON,
    sendPrompt,
  } = require('../src/opencode-client');

  describe('providerErrorReason', () => {
    it('maps HTTP 402 to "Insufficient credits"', () => {
      expect(providerErrorReason({ response: { status: 402 }, error: { message: 'Payment Required' } }))
        .toBe('Insufficient credits');
      expect(INSUFFICIENT_CREDITS_REASON).toBe('Insufficient credits');
    });

    it('maps other non-2xx statuses to a generic "Provider error: <status>"', () => {
      expect(providerErrorReason({ response: { status: 503 }, error: { message: 'down' } }))
        .toBe('Provider error: 503');
    });

    it('returns null for 2xx responses (no provider failure)', () => {
      expect(providerErrorReason({ response: { status: 200 }, data: { parts: [] } })).toBeNull();
    });

    it('returns null when there is no status and no error (benign result)', () => {
      expect(providerErrorReason({ data: { parts: [] } })).toBeNull();
      expect(providerErrorReason(undefined)).toBeNull();
    });

    it('does NOT flag a benign informational error that carries no non-2xx status', () => {
      // promptAsync sometimes returns an informational error (model config warning)
      // with a 2xx (or absent) status — this must remain "continue to poll".
      expect(providerErrorReason({ response: { status: 200 }, error: { message: 'model warning' } }))
        .toBeNull();
    });
  });

  describe('sendPrompt propagates provider error reason', () => {
    it('attaches "Insufficient credits" on a 402 result', async () => {
      const mockClient = {
        session: {
          promptAsync: jest.fn().mockResolvedValue({
            response: { status: 402 },
            error: { message: 'Payment Required' },
          }),
        },
      };

      const result = await sendPrompt(mockClient, 'session-123', {
        model: 'openrouter/google/gemini-2.5-flash',
        parts: [{ type: 'text', text: 'Hello' }],
      });

      expect(result.providerError).toBe('Insufficient credits');
    });

    it('attaches a generic provider error on other non-2xx results', async () => {
      const mockClient = {
        session: {
          promptAsync: jest.fn().mockResolvedValue({
            response: { status: 500 },
            error: { message: 'boom' },
          }),
        },
      };

      const result = await sendPrompt(mockClient, 'session-123', {
        model: 'openrouter/google/gemini-2.5-flash',
        parts: [{ type: 'text', text: 'Hello' }],
      });

      expect(result.providerError).toBe('Provider error: 500');
    });

    it('does NOT attach a provider error on a successful (2xx) result', async () => {
      const mockClient = {
        session: {
          promptAsync: jest.fn().mockResolvedValue({
            response: { status: 200 },
            data: { parts: [] },
          }),
        },
      };

      const result = await sendPrompt(mockClient, 'session-123', {
        model: 'openrouter/google/gemini-2.5-flash',
        parts: [{ type: 'text', text: 'Hello' }],
      });

      expect(result.providerError).toBeUndefined();
    });
  });
});

describe('buildServerOptions — ANTHROPIC_BASE_URL normalization (v4.6.2 PR1)', () => {
  const { _resetBaseUrlNotice } = require('../src/utils/base-url-classify');
  beforeEach(() => _resetBaseUrlNotice());

  const noticeSink = () => {
    const writes = [];
    return { deps: { write: s => writes.push(s), logger: { info: () => {} } }, writes };
  };

  test('host-form env -> provider.anthropic.options.baseURL is the /v1 form', () => {
    const { deps } = noticeSink();
    const so = buildServerOptions({
      _env: { ANTHROPIC_BASE_URL: 'https://api.anthropic.com' }, _noticeDeps: deps,
    });
    expect(so.config.provider.anthropic.options.baseURL)
      .toBe('https://api.anthropic.com/v1');
  });

  test('the notice announces once across two builds', () => {
    const { deps, writes } = noticeSink();
    const env = { ANTHROPIC_BASE_URL: 'https://api.anthropic.com' };
    buildServerOptions({ _env: env, _noticeDeps: deps });
    buildServerOptions({ _env: env, _noticeDeps: deps });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatch(/^Notice: ANTHROPIC_BASE_URL is host-form/);
  });

  test.each([
    [{ ANTHROPIC_BASE_URL: 'https://x.test/v1' }, 'already /v1'],
    [{ ANTHROPIC_BASE_URL: 'https://x.test/custom' }, 'nonstandard path'],
    [{ ANTHROPIC_BASE_URL: 'https://api.anthropic.com', AMICUS_BASE_URL_NORMALIZE: '0' }, 'knob off'],
    [{}, 'unset'],
  ])('no override injected for %j (%s)', (env) => {
    const so = buildServerOptions({ _env: env });
    const anthropic = so.config.provider.anthropic;
    expect(anthropic && anthropic.options && anthropic.options.baseURL).toBeFalsy();
  });

  test('an existing anthropic provider entry is merged, not clobbered', () => {
    // opus registers the anthropic provider via buildProviderModels
    const { deps } = noticeSink();
    const so = buildServerOptions({
      model: 'anthropic/claude-opus-4-8',
      _env: { ANTHROPIC_BASE_URL: 'https://api.anthropic.com' }, _noticeDeps: deps,
    });
    expect(so.config.provider.anthropic.models['claude-opus-4-8']).toEqual({});
    expect(so.config.provider.anthropic.options.baseURL).toBe('https://api.anthropic.com/v1');
  });
});
