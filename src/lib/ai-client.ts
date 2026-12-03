/**
 * Client-side helper for the AI features (Translate / Explain / Reply).
 *
 * Holds the user's own API keys in localStorage under
 * `wa-viewer:ai-providers`:
 *   { v: 1, provider, keys: Record<providerId, key>, baseUrl?, model? }
 * and builds the headers that `POST /api/ai` understands. The old single
 * `wa-viewer:ai-key` entry is migrated into the Gemini slot once, and the
 * old `getGeminiKey` / `setGeminiKey` helpers remain as compatibility wrappers.
 *
 * Keys never leave this device except inside a request the user explicitly
 * triggers, and are never logged. When no key is stored, `aiHeaders()` returns
 * `{}` so the server falls back to its built-in provider.
 *
 * SSR-safe: every storage access is guarded with `typeof window`.
 */

import {
  AI_HEADERS,
  isAiProviderId,
  normalizeAiConfig,
  normalizeProviderId,
  type AiConfig,
  type AiProviderId,
} from './ai-providers'
import { isNetworkFeatureAllowed } from './privacy-settings'

/** Legacy single-key location (still read once, then removed). */
export const AI_KEY_STORAGE = 'wa-viewer:ai-key'
/** Current multi-provider config location. */
export const AI_PROVIDERS_STORAGE = 'wa-viewer:ai-providers'

interface StoredAiConfig {
  v: 1
  provider: AiProviderId
  keys: Record<string, string>
  baseUrl?: string
  model?: string
}

function defaultStored(): StoredAiConfig {
  return { v: 1, provider: 'gemini', keys: {} }
}

function parseStored(raw: string | null): StoredAiConfig {
  if (!raw) return defaultStored()
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return defaultStored()
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return defaultStored()
  }
  const obj = parsed as Record<string, unknown>
  if (obj.v !== 1) return defaultStored()

  const keys: Record<string, string> = {}
  if (obj.keys && typeof obj.keys === 'object' && !Array.isArray(obj.keys)) {
    for (const [id, value] of Object.entries(obj.keys as Record<string, unknown>)) {
      if (typeof value === 'string' && value.trim()) keys[id] = value.trim()
    }
  }
  const result: StoredAiConfig = {
    v: 1,
    provider: normalizeProviderId(obj.provider),
    keys,
  }
  if (typeof obj.baseUrl === 'string' && obj.baseUrl.trim()) {
    result.baseUrl = obj.baseUrl.trim()
  }
  if (typeof obj.model === 'string' && obj.model.trim()) {
    result.model = obj.model.trim()
  }
  return result
}

/** Read without triggering migration — used by the migrator itself. */
function readStoredRaw(): StoredAiConfig {
  if (typeof window === 'undefined') return defaultStored()
  try {
    return parseStored(window.localStorage.getItem(AI_PROVIDERS_STORAGE))
  } catch {
    return defaultStored()
  }
}

function writeStoredRaw(config: StoredAiConfig): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(AI_PROVIDERS_STORAGE, JSON.stringify(config))
  } catch {
    // Storage unavailable (private mode etc.) — nothing we can do.
  }
}

/**
 * Fold the old single Gemini key into the new record, then drop the old
 * entry. Idempotent: once the legacy key is gone this is a no-op.
 */
export function migrateLegacyGeminiKey(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const legacy = window.localStorage.getItem(AI_KEY_STORAGE)
    if (!legacy || !legacy.trim()) return false
    const stored = readStoredRaw()
    const keys = { ...stored.keys }
    if (!keys.gemini) keys.gemini = legacy.trim()
    writeStoredRaw({ ...stored, keys })
    window.localStorage.removeItem(AI_KEY_STORAGE)
    return true
  } catch {
    return false
  }
}

function readStored(): StoredAiConfig {
  migrateLegacyGeminiKey()
  return readStoredRaw()
}

function writeStored(config: StoredAiConfig): void {
  writeStoredRaw(config)
}

/** Full active config: selected provider, its key, model and base URL. */
export function getAiConfig(): AiConfig {
  const stored = readStored()
  return normalizeAiConfig({
    provider: stored.provider,
    key: stored.keys[stored.provider] ?? '',
    baseUrl: stored.baseUrl,
    model: stored.model,
  })
}

/** Switch the active provider. Unknown ids are ignored. */
export function setAiProvider(id: AiProviderId): void {
  if (!isAiProviderId(id)) return
  const stored = readStored()
  writeStored({ ...stored, provider: id })
}

/** Store a trimmed key for one provider; an empty value clears that slot. */
export function setAiKey(id: AiProviderId, key: string): void {
  if (!isAiProviderId(id)) return
  const stored = readStored()
  const keys = { ...stored.keys }
  const trimmed = key.trim()
  if (trimmed) keys[id] = trimmed
  else delete keys[id]
  writeStored({ ...stored, keys })
}

/** Remove one provider's key without touching the others. */
export function clearAiKey(id: AiProviderId): void {
  setAiKey(id, '')
}

/** True when at least one provider has a stored key. */
export function hasAnyAiKey(): boolean {
  return Object.values(readStored().keys).some((key) => key.trim().length > 0)
}

/* ---- Compatibility wrappers for older callers (Gemini key slot) -------- */

/** Reads the stored Gemini key ('' when none / storage unavailable). */
export function getGeminiKey(): string {
  return readStored().keys.gemini ?? ''
}

/** Trims and saves the Gemini key. An empty value clears it. */
export function setGeminiKey(key: string): void {
  setAiKey('gemini', key)
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(AI_KEY_STORAGE)
  } catch {
    // Storage unavailable — nothing we can do.
  }
}

/**
 * Headers for /api/ai requests: carries the selected provider and its key
 * when one is set, otherwise `{}` so the server uses its built-in provider.
 * The legacy `x-gemini-key` header is sent alongside `x-ai-key` so older
 * servers/clients keep working.
 */
export function aiHeaders(): Record<string, string> {
  // Privacy Center — AI switched off means the request never carries a key
  // and the server refuses it with a readable error.
  if (!isNetworkFeatureAllowed('ai')) {
    return { [AI_HEADERS.disabled]: '1' }
  }
  const config = getAiConfig()
  if (!config.key) return {}
  return {
    [AI_HEADERS.provider]: config.provider,
    [AI_HEADERS.key]: config.key,
    [AI_HEADERS.legacyKey]: config.key,
  }
}
