/**
 * Tests for src/utils/model-fetcher.js
 *
 * Model list fetching from provider APIs for the dropdown selector.
 */

const https = require('https');

jest.mock('https');

// Task 8 fix-pass: fetchAllModelsDetailed() (v4.2 §4.4) also reads the machine's real
// local-provider config via getLocalProviders() -> config.loadConfig(). Sandbox
// it to an empty map so this suite's assertions never depend on whatever a
// contributor's dev machine happens to have under `providers` -- a dev box with
// even one reachable local provider silently adds a row to every fetchAllModelsDetailed()
// result below (reproduced: "should handle all providers failing gracefully"
// expects ANTHROPIC_MODELS.length and gets +1). local-probe is never invoked
// once getLocalProviders() reports no entries, so it needs no mock here.
jest.mock('../src/utils/local-providers', () => ({
  ...jest.requireActual('../src/utils/local-providers'),
  getLocalProviders: () => ({})
}));

const {
  fetchModelsFromProviderDetailed,
  fetchAllModelsDetailed,
  ANTHROPIC_MODELS,
  PROVIDER_FETCH_CONFIG,
  PROVIDER_FAMILY_NAMES
} = require('../src/utils/model-fetcher');

describe('model-fetcher', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('ANTHROPIC_MODELS', () => {
    it('should be a non-empty array of { id, name } objects', () => {
      expect(Array.isArray(ANTHROPIC_MODELS)).toBe(true);
      expect(ANTHROPIC_MODELS.length).toBeGreaterThan(0);
      ANTHROPIC_MODELS.forEach(m => {
        expect(m).toHaveProperty('id');
        expect(m).toHaveProperty('name');
        expect(typeof m.id).toBe('string');
        expect(typeof m.name).toBe('string');
      });
    });
  });

  describe('fetchModelsFromProviderDetailed rows', () => {
    function mockHttpsGet(statusCode, body) {
      const mockResponse = {
        statusCode,
        setEncoding: jest.fn(),
        on: jest.fn((event, cb) => {
          if (event === 'data') { cb(typeof body === 'string' ? body : JSON.stringify(body)); }
          if (event === 'end') { cb(); }
          return mockResponse;
        })
      };
      https.get.mockImplementation((_url, _opts, cb) => {
        cb(mockResponse);
        return { on: jest.fn(), destroy: jest.fn() };
      });
    }

    it('should fetch and normalize OpenRouter models', async () => {
      mockHttpsGet(200, {
        data: [
          { id: 'google/gemini-3-flash', name: 'Gemini 3 Flash' },
          { id: 'openai/gpt-5', name: 'GPT-5' }
        ]
      });

      const result = (await fetchModelsFromProviderDetailed('openrouter', 'sk-or-test')).rows;
      expect(result).toEqual([
        // #218 added maxOutputTokens; these fixtures carry no top_provider, so null.
        { id: 'openrouter/google/gemini-3-flash', name: 'Gemini 3 Flash', contextLength: null, pricing: null, maxOutputTokens: null },
        { id: 'openrouter/openai/gpt-5', name: 'GPT-5', contextLength: null, pricing: null, maxOutputTokens: null }
      ]);
    });

    it('should fetch and normalize Google models', async () => {
      mockHttpsGet(200, {
        models: [
          { name: 'models/gemini-3-flash', displayName: 'Gemini 3 Flash' },
          { name: 'models/gemini-3-pro', displayName: 'Gemini 3 Pro' }
        ]
      });

      const result = (await fetchModelsFromProviderDetailed('google', 'AIza-test')).rows;
      expect(result).toEqual([
        { id: 'google/gemini-3-flash', name: 'Gemini 3 Flash', contextLength: null, pricing: null, maxOutputTokens: null },
        { id: 'google/gemini-3-pro', name: 'Gemini 3 Pro', contextLength: null, pricing: null, maxOutputTokens: null }
      ]);
    });

    it('should fetch and normalize OpenAI models', async () => {
      mockHttpsGet(200, {
        data: [
          { id: 'gpt-5', name: 'GPT-5' },
          { id: 'o3', name: 'O3' }
        ]
      });

      const result = (await fetchModelsFromProviderDetailed('openai', 'sk-test')).rows;
      expect(result).toEqual([
        { id: 'openai/gpt-5', name: 'gpt-5', contextLength: null, pricing: null },
        { id: 'openai/o3', name: 'o3', contextLength: null, pricing: null }
      ]);
    });

    it('should return hardcoded models for anthropic with no key (no API call)', async () => {
      // With a key, anthropic now attempts a live fetch (see tests/model-fetcher-anthropic.test.js);
      // only the no-key path is guaranteed to skip the network call.
      // Floor-fallback rows carry authoritative:false (#61 4.3) so a classification
      // miss returns 'unknown', never 'invalid'.
      const result = (await fetchModelsFromProviderDetailed('anthropic', '')).rows;
      expect(result).toEqual(ANTHROPIC_MODELS.map(m => ({ ...m, authoritative: false })));
      expect(https.get).not.toHaveBeenCalled();
    });

    it('should return empty array on network error', async () => {
      https.get.mockImplementation((_url, _opts, _cb) => {
        const req = {
          on: jest.fn((event, cb) => {
            if (event === 'error') { cb(new Error('ECONNREFUSED')); }
          }),
          destroy: jest.fn()
        };
        return req;
      });

      const result = (await fetchModelsFromProviderDetailed('openrouter', 'sk-or-test')).rows;
      expect(result).toEqual([]);
    });

    it('should return empty array on 401 response', async () => {
      mockHttpsGet(401, 'Unauthorized');

      const result = (await fetchModelsFromProviderDetailed('openrouter', 'sk-or-bad')).rows;
      expect(result).toEqual([]);
    });

    it('should return empty array for unknown provider', async () => {
      const result = (await fetchModelsFromProviderDetailed('unknown', 'key')).rows;
      expect(result).toEqual([]);
    });

    it('should return empty array on malformed JSON', async () => {
      mockHttpsGet(200, 'not json{{{');

      const result = (await fetchModelsFromProviderDetailed('openrouter', 'sk-or-test')).rows;
      expect(result).toEqual([]);
    });
  });

  describe('fetchAllModelsDetailed rows', () => {
    function mockHttpsGet(statusCode, body) {
      const mockResponse = {
        statusCode,
        setEncoding: jest.fn(),
        on: jest.fn((event, cb) => {
          if (event === 'data') { cb(typeof body === 'string' ? body : JSON.stringify(body)); }
          if (event === 'end') { cb(); }
          return mockResponse;
        })
      };
      https.get.mockImplementation((_url, _opts, cb) => {
        cb(mockResponse);
        return { on: jest.fn(), destroy: jest.fn() };
      });
    }

    it('should always include anthropic models even with no keys', async () => {
      mockHttpsGet(200, { data: [] });
      const result = (await fetchAllModelsDetailed({})).rows;
      expect(result.length).toBeGreaterThan(0);
      expect(result.some(m => m.id.startsWith('anthropic/'))).toBe(true);
    });

    it('should fetch only from providers with keys', async () => {
      mockHttpsGet(200, { data: [{ id: 'google/gemini', name: 'Gemini' }] });

      const result = (await fetchAllModelsDetailed({ openrouter: 'sk-or-test' })).rows;
      // Should have anthropic + openrouter models
      expect(result.some(m => m.id.startsWith('anthropic/'))).toBe(true);
      expect(result.some(m => m.id.startsWith('openrouter/'))).toBe(true);
    });

    it('should handle all providers failing gracefully', async () => {
      https.get.mockImplementation((_url, _opts, _cb) => {
        const req = {
          on: jest.fn((event, cb) => {
            if (event === 'error') { cb(new Error('fail')); }
          }),
          destroy: jest.fn()
        };
        return req;
      });

      const result = (await fetchAllModelsDetailed({
        openrouter: 'key', google: 'key', openai: 'key'
      })).rows;
      // Should still have anthropic models at minimum
      expect(result.length).toBe(ANTHROPIC_MODELS.length);
    });
  });

  describe('DeepSeek provider', () => {
    function mockHttpsGet(statusCode, body) {
      const mockResponse = {
        statusCode,
        setEncoding: jest.fn(),
        // Simplified sync mock: fires data/end immediately (real Node streams are async, but ordering holds here)
        on: jest.fn((event, cb) => {
          if (event === 'data') { cb(typeof body === 'string' ? body : JSON.stringify(body)); }
          if (event === 'end') { cb(); }
          return mockResponse;
        })
      };
      https.get.mockImplementation((_url, _opts, cb) => {
        cb(mockResponse);
        return { on: jest.fn(), destroy: jest.fn() };
      });
    }

    describe('PROVIDER_FETCH_CONFIG.deepseek', () => {
      it('exists and has the correct url', () => {
        expect(PROVIDER_FETCH_CONFIG.deepseek).toBeDefined();
        expect(PROVIDER_FETCH_CONFIG.deepseek.url).toBe('https://api.deepseek.com/models');
      });

      it('authHeader returns a Bearer Authorization header', () => {
        const header = PROVIDER_FETCH_CONFIG.deepseek.authHeader('sk-ds-test');
        expect(header).toEqual({ 'Authorization': 'Bearer sk-ds-test' });
      });


      it('normalize maps DeepSeek data array to correct shape', () => {
        const body = JSON.stringify({
          object: 'list',
          data: [
            { id: 'deepseek-chat', object: 'model' },
            { id: 'deepseek-reasoner', object: 'model' }
          ]
        });
        const result = PROVIDER_FETCH_CONFIG.deepseek.normalize(body);
        expect(result).toEqual([
          { id: 'deepseek/deepseek-chat', name: 'deepseek-chat', contextLength: null, pricing: null },
          { id: 'deepseek/deepseek-reasoner', name: 'deepseek-reasoner', contextLength: null, pricing: null }
        ]);
      });

      it('normalize returns [] on empty data array', () => {
        const body = JSON.stringify({ object: 'list', data: [] });
        const result = PROVIDER_FETCH_CONFIG.deepseek.normalize(body);
        expect(result).toEqual([]);
      });

      test('deepseek normalize returns [] when data key is missing', () => {
        const result = PROVIDER_FETCH_CONFIG.deepseek.normalize(JSON.stringify({ object: 'list' }));
        expect(result).toEqual([]);
      });
    });

    describe('PROVIDER_FAMILY_NAMES.deepseek', () => {
      it('equals DeepSeek', () => {
        expect(PROVIDER_FAMILY_NAMES.deepseek).toBe('DeepSeek');
      });
    });

    describe('fetchModelsFromProviderDetailed rows deepseek', () => {
      it('returns normalized list on HTTP 200', async () => {
        mockHttpsGet(200, {
          object: 'list',
          data: [
            { id: 'deepseek-chat', object: 'model' },
            { id: 'deepseek-reasoner', object: 'model' }
          ]
        });

        const result = (await fetchModelsFromProviderDetailed('deepseek', 'sk-ds-test')).rows;
        expect(result).toEqual([
          { id: 'deepseek/deepseek-chat', name: 'deepseek-chat', contextLength: null, pricing: null },
          { id: 'deepseek/deepseek-reasoner', name: 'deepseek-reasoner', contextLength: null, pricing: null }
        ]);
      });

      it('returns [] on HTTP 401', async () => {
        mockHttpsGet(401, 'Unauthorized');
        const result = (await fetchModelsFromProviderDetailed('deepseek', 'bad-key')).rows;
        expect(result).toEqual([]);
      });

      it('returns [] on network error', async () => {
        https.get.mockImplementation((_url, _opts, _cb) => {
          const req = {
            on: jest.fn((event, cb) => {
              if (event === 'error') { cb(new Error('ECONNREFUSED')); }
            }),
            destroy: jest.fn()
          };
          return req;
        });

        const result = (await fetchModelsFromProviderDetailed('deepseek', 'sk-ds-test')).rows;
        expect(result).toEqual([]);
      });
    });

    describe('fetchModelsFromProviderDetailed rows anthropic (no https.get)', () => {
      it('returns ANTHROPIC_MODELS tagged authoritative:false without calling https.get', async () => {
        const result = (await fetchModelsFromProviderDetailed('anthropic', '')).rows;
        expect(result).toEqual(ANTHROPIC_MODELS.map(m => ({ ...m, authoritative: false })));
        expect(https.get).not.toHaveBeenCalled();
      });
    });

    describe('fetchAllModelsDetailed with deepseek key', () => {
      it('includes deepseek/deepseek-chat in results', async () => {
        mockHttpsGet(200, {
          object: 'list',
          data: [{ id: 'deepseek-chat', object: 'model' }]
        });

        const result = (await fetchAllModelsDetailed({ deepseek: 'sk-ds-test' })).rows;
        expect(result.some(m => m.id === 'deepseek/deepseek-chat')).toBe(true);
      });
    });
  });
});

const { listCuratedRoutes, toDefaultAliases } = require('../src/utils/curated-models');

describe('curated-models deepseek routes', () => {
  test('deepseek CARD has a direct deepseek route', () => {
    const routes = listCuratedRoutes();
    const direct = routes.find(r => r.alias === 'deepseek' && r.provider === 'deepseek');
    expect(direct).toBeDefined();
    expect(direct.model).toBe('deepseek/deepseek-v4-pro');
  });

  test('toDefaultAliases deepseek resolves to the bare direct-capable id (Task 8.1a)', () => {
    const aliases = toDefaultAliases();
    expect(aliases.deepseek).toBe('deepseek/deepseek-v4-pro');
  });
});
