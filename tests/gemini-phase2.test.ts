import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FactoryConfigService } from '../src/core/config/FactoryConfigService.ts';
import { GeminiProvider, type GeminiClientLike } from '../src/core/gemini/GeminiProvider.ts';
import { ActivityLogger } from '../src/core/logging/ActivityLogger.ts';
import { AtomicStorage } from '../src/core/storage/AtomicStorage.ts';

const tempDirs: string[] = [];

async function makeGeminiHarness(
  clientFactory?: (apiKey: string, timeoutMs: number) => GeminiClientLike,
) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'bf-gemini-p2-'));
  tempDirs.push(dir);
  const storage = new AtomicStorage(dir);
  const config = new FactoryConfigService(storage);
  const activity = new ActivityLogger(storage);
  const gemini = new GeminiProvider(storage, config, activity, clientFactory);
  return { dir, storage, config, activity, gemini };
}

beforeEach(() => {
  process.env.GEMINI_API_KEY = 'test-only-dummy-key';
});

afterEach(async () => {
  delete process.env.GEMINI_API_KEY;
  while (tempDirs.length > 0) {
    await fsp.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Phase 2 GeminiProvider Discovery, Error Classification, Budgets, Fallback & Structured Probing', () => {
  it('discovers content-generation models from async-iterable and .page responses, filtering non-text models', async () => {
    const { gemini } = await makeGeminiHarness(() => ({
      models: {
        generateContent: async () => ({ text: 'BENCHFORGE_OK' }),
        list: async () => ({
          async *[Symbol.asyncIterator]() {
            yield {
              name: 'models/gemini-4-hydrogen',
              displayName: 'Gemini 4 Hydrogen',
              description: 'Balanced model',
              supportedActions: ['generateContent'],
              inputTokenLimit: 1000000,
              outputTokenLimit: 65536,
            };
            yield {
              name: 'models/text-embedding-004',
              displayName: 'Embedding',
              supportedActions: ['embedContent'],
            };
          },
        }),
      },
    }));

    const asyncRes = await gemini.discoverModels(true);
    expect(asyncRes.source).toBe('GEMINI_MODELS_API');
    expect(asyncRes.models.map((m) => m.id)).toEqual(['gemini-4-hydrogen']);
    expect(asyncRes.models[0].inputTokenLimit).toBe(1000000);

    const { gemini: pageGemini } = await makeGeminiHarness(() => ({
      models: {
        generateContent: async () => ({ text: 'ok' }),
        list: async () => ({
          page: [
            {
              name: 'models/gemini-3.8-flash',
              displayName: 'Gemini 3.8 Flash',
              supportedActions: ['generateContent', 'countTokens'],
            },
          ],
        }),
      },
    }));

    const pageRes = await pageGemini.discoverModels(true);
    expect(pageRes.source).toBe('GEMINI_MODELS_API');
    expect(pageRes.models[0].id).toBe('gemini-3.8-flash');
  });

  it('falls back to STATIC_FALLBACK when model discovery fails', async () => {
    const { gemini } = await makeGeminiHarness(() => ({
      models: {
        generateContent: async () => ({ text: 'ok' }),
        list: async () => {
          throw new Error('503 Service Unavailable');
        },
      },
    }));

    const res = await gemini.discoverModels(true);
    expect(res.source).toBe('STATIC_FALLBACK');
    expect(res.errorCode).toBe('HTTP_503_UNAVAILABLE');
    expect(res.models.length).toBeGreaterThan(0);
    expect(res.models.every((m) => m.metadataAvailable === false)).toBe(true);
  });

  it('accurately classifies auth, permission, model-not-found, rate-limit, 503, timeout, and cancellation errors', async () => {
    const { gemini } = await makeGeminiHarness();

    expect(gemini.classifyError(new Error('401 Unauthorized')).code).toBe('GEMINI_AUTH_INVALID');
    expect(gemini.classifyError(new Error('400 API_KEY_INVALID bad key')).code).toBe('GEMINI_AUTH_INVALID');
    expect(gemini.classifyError(new Error('403 PERMISSION_DENIED')).code).toBe('GEMINI_PERMISSION_DENIED');
    expect(gemini.classifyError(new Error('404 models/foo is not found for API version')).code).toBe(
      'GEMINI_MODEL_NOT_FOUND',
    );
    expect(gemini.classifyError(new Error('429 RESOURCE_EXHAUSTED quota exceeded')).code).toBe(
      'GEMINI_QUOTA_OR_RATE_LIMIT',
    );
    expect(gemini.classifyError(new Error('503 overloaded unavailable')).code).toBe('HTTP_503_UNAVAILABLE');
    expect(gemini.classifyError(new Error('Request timed out')).code).toBe('GEMINI_TIMEOUT');
    expect(gemini.classifyError(new Error('Operation cancelled by user')).code).toBe('GEMINI_CANCELLED');
  });

  it('runs Ajv-validated structured JSON probes and rejects invalid probe shapes cleanly', async () => {
    const { gemini } = await makeGeminiHarness(() => ({
      models: {
        generateContent: async () => ({
          text: JSON.stringify({
            ok: true,
            service: 'benchforge',
            probeMode: 'STRUCTURED_JSON',
            echoToken: 'bf-test',
          }),
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 15, totalTokenCount: 25 },
        }),
      },
    }));

    const passRes = await gemini.testStructuredConnection('gemini-4-hydrogen');
    expect(passRes.status).toBe('PASSED');
    expect(passRes.ajvValidated).toBe(true);
    expect(passRes.payload?.service).toBe('benchforge');
    expect(passRes.usage.totalTokensUsed).toBe(25);

    const { gemini: badShapeGemini } = await makeGeminiHarness(() => ({
      models: {
        generateContent: async () => ({
          text: JSON.stringify({ ok: true, service: 'wrong-service' }),
        }),
      },
    }));

    const failRes = await badShapeGemini.testStructuredConnection('gemini-4-hydrogen');
    expect(failRes.status).toBe('FAILED');
    expect(failRes.ajvValidated).toBe(false);
    expect(failRes.errorCode).toBe('GEMINI_SCHEMA_VALIDATION_FAILED');
  });

  it('enforces API request and token budgets BEFORE retries and BEFORE fallback execution', async () => {
    let calls = 0;
    const { config, storage, gemini } = await makeGeminiHarness(() => ({
      models: {
        generateContent: async () => {
          calls += 1;
          throw new Error('503 Service Unavailable');
        },
      },
    }));

    await config.updateSettings({
      geminiModel: 'gemini-4-hydrogen',
      fallbackGeminiModel: 'gemini-3.8-flash',
      maxRetries: 3,
      apiRequestBudget: 2,
      tokenBudget: 10000,
    });
    // Exhaust request budget up front
    await storage.writeJsonAtomic('evidence/gemini-usage.json', {
      requestsUsed: 2,
      promptTokensUsed: 100,
      candidateTokensUsed: 50,
      totalTokensUsed: 150,
    });

    const reqBlocked = await gemini.testConnection();
    expect(reqBlocked.status).toBe('FAILED');
    expect(reqBlocked.errorCode).toBe('API_REQUEST_BUDGET_EXCEEDED');
    expect(calls).toBe(0);

    // Reset requestsUsed below budget, exhaust tokenBudget
    await config.updateSettings({ apiRequestBudget: 50, tokenBudget: 1000 });
    await storage.writeJsonAtomic('evidence/gemini-usage.json', {
      requestsUsed: 1,
      promptTokensUsed: 600,
      candidateTokensUsed: 450,
      totalTokensUsed: 1050,
    });

    const tokBlocked = await gemini.testConnection();
    expect(tokBlocked.status).toBe('FAILED');
    expect(tokBlocked.errorCode).toBe('TOKEN_BUDGET_EXCEEDED');
    expect(calls).toBe(0);
  });

  it('invokes fallbackGeminiModel on HTTP_503_UNAVAILABLE, but NEVER on GEMINI_AUTH_INVALID or cancellation', async () => {
    const modelsTried: string[] = [];
    const { config, gemini } = await makeGeminiHarness(() => ({
      models: {
        generateContent: async (params) => {
          const model = String(params.model);
          modelsTried.push(model);
          if (model === 'gemini-4-hydrogen') {
            throw new Error('503 model overloaded');
          }
          return {
            text: JSON.stringify({ answer: 'ok' }),
            usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5, totalTokenCount: 10 },
          };
        },
      },
    }));

    await config.updateSettings({
      geminiModel: 'gemini-4-hydrogen',
      fallbackGeminiModel: 'gemini-3.8-flash',
      maxRetries: 0,
    });

    const fallbackOk = await gemini.generateStructuredJson<{ answer: string }>({
      role: 'FeatureArchitect',
      systemInstruction: 'Return JSON',
      contents: 'hi',
      responseSchema: { type: 'OBJECT', properties: { answer: { type: 'STRING' } } },
    });
    expect(fallbackOk.usedFallback).toBe(true);
    expect(fallbackOk.actualModel).toBe('gemini-3.8-flash');
    expect(modelsTried).toEqual(['gemini-4-hydrogen', 'gemini-3.8-flash']);

    // Auth invalid must NOT fall back
    const authModelsTried: string[] = [];
    const { config: authCfg, gemini: authGemini } = await makeGeminiHarness(() => ({
      models: {
        generateContent: async (params) => {
          authModelsTried.push(String(params.model));
          throw new Error('401 Unauthorized invalid api key');
        },
      },
    }));
    await authCfg.updateSettings({
      geminiModel: 'gemini-4-hydrogen',
      fallbackGeminiModel: 'gemini-3.8-flash',
      maxRetries: 0,
    });

    await expect(
      authGemini.generateStructuredJson({
        role: 'FeatureArchitect',
        systemInstruction: 'Return JSON',
        contents: 'hi',
        responseSchema: { type: 'OBJECT', properties: { answer: { type: 'STRING' } } },
      }),
    ).rejects.toMatchObject({ code: 'GEMINI_AUTH_INVALID' });
    expect(authModelsTried).toEqual(['gemini-4-hydrogen']);

    // Cancellation must NOT fall back
    const controller = new AbortController();
    controller.abort();
    await expect(
      authGemini.generateStructuredJson({
        role: 'FeatureArchitect',
        systemInstruction: 'Return JSON',
        contents: 'hi',
        responseSchema: { type: 'OBJECT', properties: { answer: { type: 'STRING' } } },
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: 'GEMINI_CANCELLED' });
  });
});
