/**
 * Multi-provider AI registry (v1.14.0).
 *
 * A single allow-list of the AI providers this app can talk to, plus the pure
 * normalization helpers shared by the client (localStorage config), the device
 * transport and the /api/ai route. No network calls and no secrets live here.
 *
 * Keys are always supplied by the user and sent directly to the chosen
 * provider — this app never stores a key on a server.
 */

export type AiProviderId = 'gemini' | 'openai' | 'anthropic' | 'openrouter'

/** Where a provider expects the user's key on the outgoing request. */
export type AiKeyLocation = 'url' | 'header'

export interface AiProviderDefinition {
  readonly id: AiProviderId
  readonly label: string
  /** Where the user obtains their own key (shown in Settings). */
  readonly keyHelpUrl: string
  readonly defaultModel: string
  /** Chat-completions providers only; Gemini uses its fixed REST endpoint. */
  readonly baseUrl?: string
  readonly keyLocation: AiKeyLocation
}

/** Normalized config consumed by `callAi` and returned by `getAiConfig`. */
export interface AiConfig {
  provider: AiProviderId
  key: string
  baseUrl?: string
  model?: string
}

export const AI_PROVIDERS: Readonly<
  Record<AiProviderId, Readonly<AiProviderDefinition>>
> = Object.freeze({
  gemini: Object.freeze({
    id: 'gemini',
    label: 'Gemini',
    keyHelpUrl: 'https://aistudio.google.com/apikey',
    defaultModel: 'gemini-2.0-flash',
    keyLocation: 'url' as const,
  }),
  openai: Object.freeze({
    id: 'openai',
    label: 'OpenAI',
    keyHelpUrl: 'https://platform.openai.com/api-keys',
    defaultModel: 'gpt-4o-mini',
    baseUrl: 'https://api.openai.com/v1',
    keyLocation: 'header' as const,
  }),
  anthropic: Object.freeze({
    id: 'anthropic',
    label: 'Anthropic',
    keyHelpUrl: 'https://console.anthropic.com/settings/keys',
    defaultModel: 'claude-3-5-haiku-latest',
    baseUrl: 'https://api.anthropic.com/v1',
    keyLocation: 'header' as const,
  }),
  openrouter: Object.freeze({
    id: 'openrouter',
    label: 'OpenRouter',
    keyHelpUrl: 'https://openrouter.ai/keys',
    defaultModel: 'openai/gpt-4o-mini',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyLocation: 'header' as const,
  }),
})

/** Stable, ordered list for select menus and allow-list iteration. */
export const PROVIDER_IDS: readonly AiProviderId[] = Object.freeze([
  'gemini',
  'openai',
  'anthropic',
  'openrouter',
])

/** Header names used between the client and POST /api/ai. */
export const AI_HEADERS = Object.freeze({
  provider: 'x-ai-provider',
  key: 'x-ai-key',
  /** Kept so older clients (and older servers) still work. */
  legacyKey: 'x-gemini-key',
  disabled: 'x-wa-ai-disabled',
})

/** Friendly spellings accepted from older/UI values, mapped to registry ids. */
export const AI_PROVIDER_ALIASES: Readonly<Record<string, AiProviderId>> =
  Object.freeze({
    gemini: 'gemini',
    google: 'gemini',
    'google-gemini': 'gemini',
    openai: 'openai',
    'open-ai': 'openai',
    gpt: 'openai',
    chatgpt: 'openai',
    anthropic: 'anthropic',
    claude: 'anthropic',
    openrouter: 'openrouter',
    'open-router': 'openrouter',
  })

/** Exact allow-list check — unknown values are NOT valid provider ids. */
export function isAiProviderId(value: unknown): value is AiProviderId {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(AI_PROVIDERS, value)
  )
}

/** Registry lookup; unknown/legacy ids fall back to Gemini. */
export function getProvider(id: AiProviderId): AiProviderDefinition {
  return isAiProviderId(id) ? AI_PROVIDERS[id] : AI_PROVIDERS.gemini
}

/** Case-insensitive id/alias resolution with Gemini as the safe default. */
export function normalizeProviderId(raw: unknown): AiProviderId {
  if (isAiProviderId(raw)) return raw
  if (typeof raw !== 'string') return 'gemini'
  const alias = raw.trim().toLowerCase()
  return Object.prototype.hasOwnProperty.call(AI_PROVIDER_ALIASES, alias)
    ? AI_PROVIDER_ALIASES[alias]
    : 'gemini'
}

function normalizeModel(raw: unknown, provider: AiProviderId): string {
  if (typeof raw === 'string' && raw.trim()) return raw.trim().slice(0, 200)
  return getProvider(provider).defaultModel
}

function normalizeBaseUrl(raw: unknown, provider: AiProviderId): string | undefined {
  const fallback = getProvider(provider).baseUrl
  if (typeof raw !== 'string' || !raw.trim() || !fallback) return fallback
  try {
    const url = new URL(raw.trim())
    // A persisted/forwarded URL must never redirect a key to a local service.
    if (url.protocol !== 'https:') return fallback
    return url.toString().replace(/\/+$/, '')
  } catch {
    return fallback
  }
}

/**
 * Pure config normalizer. Never mutates its input and never records a key in
 * an error or a log. Missing values resolve to safe provider defaults.
 */
export function normalizeAiConfig(raw: {
  provider?: unknown
  key?: unknown
  baseUrl?: unknown
  model?: unknown
}): AiConfig {
  const source = raw && typeof raw === 'object' ? raw : {}
  const provider = normalizeProviderId(source.provider)
  const config: AiConfig = {
    provider,
    key: typeof source.key === 'string' ? source.key.trim() : '',
    model: normalizeModel(source.model, provider),
  }
  const baseUrl = normalizeBaseUrl(source.baseUrl, provider)
  if (baseUrl) config.baseUrl = baseUrl
  return config
}
