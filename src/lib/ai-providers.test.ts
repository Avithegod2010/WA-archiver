/**
 * Multi-provider AI registry + client config tests (v1.14.0).
 * Pure/storage-only: no network calls are made here.
 */

/// <reference types="bun-types" />
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  AI_HEADERS,
  AI_PROVIDER_ALIASES,
  AI_PROVIDERS,
  PROVIDER_IDS,
  getProvider,
  isAiProviderId,
  normalizeAiConfig,
  normalizeProviderId,
  type AiProviderId,
} from './ai-providers'
import {
  AI_KEY_STORAGE,
  AI_PROVIDERS_STORAGE,
  aiHeaders,
  clearAiKey,
  getAiConfig,
  getGeminiKey,
  hasAnyAiKey,
  migrateLegacyGeminiKey,
  setAiKey,
  setAiProvider,
  setGeminiKey,
} from './ai-client'
import { AiError, callAi } from './ai-prompts'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

/** Install a fetch stub: records one request and returns a canned payload. */
function mockFetch(payload: unknown, status = 200): () => {
  url: string
  init: RequestInit
} {
  const calls: { url: string; init: RequestInit }[] = []
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => payload,
      text: async () => '',
    } as Response
  }) as typeof fetch
  return () => calls[0]
}

class MemoryStorage {
  private data = new Map<string, string>()
  getItem(key: string): string | null {
    return this.data.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.data.set(key, String(value))
  }
  removeItem(key: string): void {
    this.data.delete(key)
  }
  clear(): void {
    this.data.clear()
  }
}

type GlobalWithWindow = { window?: unknown }
const globals = globalThis as unknown as GlobalWithWindow
const originalWindow = globals.window

/** Test-local storage, independent of the DOM's real Storage type. */
function testStorage(): MemoryStorage {
  const win = globals.window as { localStorage: MemoryStorage } | undefined
  if (!win) throw new Error('test window was not installed')
  return win.localStorage
}

beforeEach(() => {
  globals.window = { localStorage: new MemoryStorage() }
})

afterAll(() => {
  if (originalWindow === undefined) delete globals.window
  else globals.window = originalWindow
})

describe('provider registry', () => {
  test('exports exactly four allow-listed ids in order', () => {
    expect([...PROVIDER_IDS]).toEqual([
      'gemini',
      'openai',
      'anthropic',
      'openrouter',
    ])
    expect(Object.keys(AI_PROVIDERS)).toEqual([...PROVIDER_IDS])
    for (const id of PROVIDER_IDS) {
      expect(AI_PROVIDERS[id].id).toBe(id)
      expect(AI_PROVIDERS[id].label.length).toBeGreaterThan(0)
      expect(AI_PROVIDERS[id].keyHelpUrl.startsWith('https://')).toBe(true)
      expect(AI_PROVIDERS[id].defaultModel.length).toBeGreaterThan(0)
    }
  })

  test('default models and base URLs are explicit', () => {
    expect(AI_PROVIDERS.gemini.defaultModel).toBe('gemini-2.0-flash')
    expect(AI_PROVIDERS.openai.defaultModel).toBe('gpt-4o-mini')
    expect(AI_PROVIDERS.anthropic.defaultModel).toBe('claude-3-5-haiku-latest')
    expect(AI_PROVIDERS.openrouter.defaultModel).toBe('openai/gpt-4o-mini')
    expect(AI_PROVIDERS.gemini.baseUrl).toBeUndefined()
    expect(AI_PROVIDERS.gemini.keyLocation).toBe('url')
    expect(AI_PROVIDERS.openai.baseUrl).toBe('https://api.openai.com/v1')
    expect(AI_PROVIDERS.anthropic.baseUrl).toBe('https://api.anthropic.com/v1')
    expect(AI_PROVIDERS.openrouter.baseUrl).toBe('https://openrouter.ai/api/v1')
    for (const id of ['openai', 'anthropic', 'openrouter'] as AiProviderId[]) {
      expect(AI_PROVIDERS[id].keyLocation).toBe('header')
    }
  })

  test('header names are stable and include the legacy alias', () => {
    expect(AI_HEADERS.provider).toBe('x-ai-provider')
    expect(AI_HEADERS.key).toBe('x-ai-key')
    expect(AI_HEADERS.legacyKey).toBe('x-gemini-key')
    expect(AI_HEADERS.disabled).toBe('x-wa-ai-disabled')
  })
})

describe('provider id validation and aliases', () => {
  test('only exact registry ids pass isAiProviderId', () => {
    for (const id of PROVIDER_IDS) expect(isAiProviderId(id)).toBe(true)
    for (const bad of ['Gemini', 'claude', '', 'toString', null, 1, {}]) {
      expect(isAiProviderId(bad)).toBe(false)
    }
  })

  test('aliases and casing resolve to canonical ids', () => {
    expect(normalizeProviderId('GOOGLE')).toBe('gemini')
    expect(normalizeProviderId(' google-gemini ')).toBe('gemini')
    expect(normalizeProviderId('ChatGPT')).toBe('openai')
    expect(normalizeProviderId('claude')).toBe('anthropic')
    expect(normalizeProviderId('Open-Router')).toBe('openrouter')
    expect(normalizeProviderId('not-a-provider')).toBe('gemini')
    expect(normalizeProviderId('toString')).toBe('gemini')
    expect(normalizeProviderId('constructor')).toBe('gemini')
    expect(normalizeProviderId(null)).toBe('gemini')
    expect(getProvider('bogus' as AiProviderId).id).toBe('gemini')
    expect(getProvider('toString' as AiProviderId).id).toBe('gemini')
  })

  test('registry and alias tables cannot be mutated', () => {
    expect(Object.isFrozen(AI_PROVIDERS)).toBe(true)
    expect(Object.isFrozen(AI_PROVIDERS.gemini)).toBe(true)
    expect(Object.isFrozen(PROVIDER_IDS)).toBe(true)
    expect(Object.isFrozen(AI_PROVIDER_ALIASES)).toBe(true)
    expect(Object.isFrozen(AI_HEADERS)).toBe(true)
  })
})

describe('config normalization', () => {
  test('trims values, resolves defaults and never mutates the input', () => {
    const raw = {
      provider: 'CLAUDE',
      key: '  sk-test  ',
      model: '  my-model  ',
      baseUrl: 'https://example.com/v1/',
    }
    const before = { ...raw }
    const config = normalizeAiConfig(raw)
    expect(config.provider).toBe('anthropic')
    expect(config.key).toBe('sk-test')
    expect(config.model).toBe('my-model')
    expect(config.baseUrl).toBe('https://example.com/v1')
    expect(raw).toEqual(before)
    expect(normalizeAiConfig(raw)).not.toBe(config)
  })

  test('missing model/base URL fall back to the provider defaults', () => {
    expect(normalizeAiConfig({ provider: 'openai', key: 'k' })).toEqual({
      provider: 'openai',
      key: 'k',
      model: 'gpt-4o-mini',
      baseUrl: 'https://api.openai.com/v1',
    })
    const gemini = normalizeAiConfig({ key: ' k ' })
    expect(gemini.provider).toBe('gemini')
    expect(gemini.model).toBe('gemini-2.0-flash')
    expect('baseUrl' in gemini).toBe(false)
  })

  test('unsafe or malformed base URLs are ignored', () => {
    expect(
      normalizeAiConfig({ provider: 'openrouter', baseUrl: 'http://localhost' })
        .baseUrl
    ).toBe('https://openrouter.ai/api/v1')
    expect(
      normalizeAiConfig({ provider: 'openai', baseUrl: 'not a url' }).baseUrl
    ).toBe('https://api.openai.com/v1')
  })
})

describe('localStorage config and compatibility wrappers', () => {
  test('empty storage yields a keyless Gemini config and no headers', () => {
    expect(getAiConfig()).toEqual({
      provider: 'gemini',
      key: '',
      model: 'gemini-2.0-flash',
    })
    expect(hasAnyAiKey()).toBe(false)
    expect(aiHeaders()).toEqual({})
  })

  test('a legacy key is migrated into the Gemini slot exactly once', () => {
    testStorage().setItem(AI_KEY_STORAGE, ' old-key ')
    expect(migrateLegacyGeminiKey()).toBe(true)
    expect(testStorage().getItem(AI_KEY_STORAGE)).toBeNull()
    expect(getGeminiKey()).toBe('old-key')
    expect(migrateLegacyGeminiKey()).toBe(false)
    const stored = JSON.parse(
      testStorage().getItem(AI_PROVIDERS_STORAGE) ?? '{}'
    )
    expect(stored).toEqual({
      v: 1,
      provider: 'gemini',
      keys: { gemini: 'old-key' },
    })
  })

  test('per-provider keys are independent and headers carry the active one', () => {
    setAiKey('gemini', ' gemini-key ')
    setAiProvider('openai')
    setAiKey('openai', ' openai-key ')
    expect(getAiConfig().provider).toBe('openai')
    expect(getAiConfig().key).toBe('openai-key')
    expect(getGeminiKey()).toBe('gemini-key')
    expect(hasAnyAiKey()).toBe(true)
    expect(aiHeaders()).toEqual({
      'x-ai-provider': 'openai',
      'x-ai-key': 'openai-key',
      'x-gemini-key': 'openai-key',
    })

    clearAiKey('openai')
    expect(getAiConfig().key).toBe('')
    expect(getAiConfig().provider).toBe('openai')
    expect(hasAnyAiKey()).toBe(true)
    // No active key → no request headers, so the built-in provider is used.
    expect(aiHeaders()).toEqual({})
  })

  test('setGeminiKey writes the new store and clears the legacy entry', () => {
    testStorage().setItem(AI_KEY_STORAGE, 'stale')
    setGeminiKey(' fresh ')
    expect(getGeminiKey()).toBe('fresh')
    expect(testStorage().getItem(AI_KEY_STORAGE)).toBeNull()
    setGeminiKey('')
    expect(getGeminiKey()).toBe('')
  })

  test('privacy-off still suppresses the key header', () => {
    setAiKey('gemini', 'secret-value')
    testStorage().setItem('wa-viewer:privacy', '{"ai":false}')
    expect(aiHeaders()).toEqual({ 'x-wa-ai-disabled': '1' })
  })
})

describe('callAi wire formats (fetch stubbed — no network)', () => {
  test('Gemini keeps its original endpoint and body', async () => {
    const getCall = mockFetch({
      candidates: [{ content: { parts: [{ text: ' ok ' }] } }],
    })
    const result = await callAi({ provider: 'gemini', key: 'k' }, 'SYS', 'USER')
    expect(result).toBe('ok')
    const call = getCall()
    expect(call.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=k'
    )
    expect(call.init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(call.init.body as string)).toEqual({
      systemInstruction: { parts: [{ text: 'SYS' }] },
      contents: [{ role: 'user', parts: [{ text: 'USER' }] }],
      generationConfig: { temperature: 0.7 },
    })
  })

  test('OpenAI uses chat completions with a bearer key', async () => {
    const getCall = mockFetch({ choices: [{ message: { content: 'ok' } }] })
    expect(await callAi({ provider: 'openai', key: 'sk-test' }, 'SYS', 'USER')).toBe('ok')
    const call = getCall()
    expect(call.url).toBe('https://api.openai.com/v1/chat/completions')
    expect(call.init.headers).toMatchObject({ Authorization: 'Bearer sk-test' })
    expect(JSON.parse(call.init.body as string)).toEqual({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: 'SYS' },
        { role: 'user', content: 'USER' },
      ],
      temperature: 0.7,
    })
  })

  test('OpenRouter uses its own base URL and default model', async () => {
    const getCall = mockFetch({ choices: [{ message: { content: 'ok' } }] })
    await callAi({ provider: 'openrouter', key: 'or-key' }, 'SYS', 'USER')
    expect(getCall().url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(JSON.parse(getCall().init.body as string).model).toBe(
      'openai/gpt-4o-mini'
    )
  })

  test('Anthropic uses the messages API with x-api-key', async () => {
    const getCall = mockFetch({ content: [{ type: 'text', text: ' ok' }] })
    expect(await callAi({ provider: 'anthropic', key: 'sk-ant' }, 'SYS', 'USER')).toBe('ok')
    const call = getCall()
    expect(call.url).toBe('https://api.anthropic.com/v1/messages')
    expect(call.init.headers).toMatchObject({
      'x-api-key': 'sk-ant',
      'anthropic-version': '2023-06-01',
    })
    expect(JSON.parse(call.init.body as string)).toEqual({
      model: 'claude-3-5-haiku-latest',
      max_tokens: 2048,
      system: 'SYS',
      messages: [{ role: 'user', content: 'USER' }],
    })
  })

  test('rejections never leak the key or the raw response', async () => {
    mockFetch({ ignored: 'sk-secret' }, 403)
    try {
      await callAi({ provider: 'openai', key: 'sk-secret' }, 'SYS', 'USER')
      throw new Error('expected callAi to reject')
    } catch (err) {
      expect(err).toBeInstanceOf(AiError)
      const message = (err as Error).message
      expect(message).toBe('That OpenAI API key was rejected — check it in Settings')
      expect(message).not.toContain('sk-secret')
    }
  })
})
