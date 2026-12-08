import { describe, expect, it } from 'vitest';
import { resolveModel, modelAlias, roles } from './llm.config';

const env = {
  LLM_BASE_URL: 'http://localhost:20128/v1',
  LLM_API_KEY: 'route-key',
  OPENAI_API_KEY: 'openai-key',
};

describe('resolveModel', () => {
  it('pins the default roles to direct OpenAI', () => {
    expect(roles).toMatchObject({
      main: { model: 'openai-gpt-6.1-terra', effort: 'low' },
      guard: { model: 'openai-gpt-6-luna', effort: 'none' },
      extractor: { model: 'openai-gpt-6-luna', effort: 'low' },
      judge: { model: 'openai-gpt-6.1-terra' },
    });
  });

  it('keeps slash-containing OmniRoute IDs intact', () => {
    expect(
      resolveModel({ model: 'omniroute-gpt-6-luna', effort: 'low' }, env, {
        cacheKey: 'norte-agent',
      }),
    ).toEqual({
      model: {
        providerId: 'omniroute',
        modelId: 'openai/gpt-6-luna',
        url: env.LLM_BASE_URL,
        apiKey: env.LLM_API_KEY,
      },
      providerOptions: { omniroute: { reasoningEffort: 'low' } },
    });
    expect(modelAlias('agy/gemini-3.8-flash-low')).toBe('agy-flash-low');
    expect(modelAlias('agy/gemini-4-hydrogen-low')).toBe('agy-hydrogen-low');
  });

  it('uses the native OpenAI router and provider options', () => {
    expect(
      resolveModel({ model: 'openai-gpt-6-luna', effort: 'minimal' }, env, {
        cacheKey: 'norte-agent',
      }),
    ).toEqual({
      model: { id: 'openai/gpt-6-luna', apiKey: env.OPENAI_API_KEY },
      providerOptions: {
        openai: { reasoningEffort: 'minimal', promptCacheKey: 'norte-agent' },
      },
    });
    expect(
      resolveModel(
        { model: 'groq-gpt-oss-safeguard-20b' },
        { GROQ_API_KEY: 'g' },
        { cacheKey: 'norte-agent' },
      ),
    ).toEqual({
      model: { id: 'groq/openai/gpt-oss-safeguard-20b', apiKey: 'g' },
    });
  });

  it.each(['gpt-6.2-sol', 'gpt-6.2-astra'])(
    'resolves pinned override %s with a cache key alone',
    (id) => {
      expect(modelAlias(id)).toBe(`openai-${id}`);
      expect(
        resolveModel({ model: `openai-${id}` }, env, {
          cacheKey: 'norte-agent',
        }),
      ).toEqual({
        model: { id: `openai/${id}`, apiKey: env.OPENAI_API_KEY },
        providerOptions: { openai: { promptCacheKey: 'norte-agent' } },
      });
    },
  );

  it('rejects unknown aliases and missing credentials', () => {
    expect(() => resolveModel({ model: 'missing' }, env)).toThrow('Unknown');
    expect(() => resolveModel({ model: 'openai-gpt-6-luna' }, {})).toThrow(
      'OPENAI_API_KEY',
    );
    expect(() => resolveModel({ model: 'agy-flash-low' }, {})).toThrow(
      'LLM_API_KEY',
    );
    expect(() =>
      resolveModel({ model: 'agy-flash-low' }, { LLM_API_KEY: 'key' }),
    ).toThrow('LLM_BASE_URL');
  });
});
