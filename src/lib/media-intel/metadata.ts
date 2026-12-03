/**
 * Local attachment metadata: tags, notes, favorites, collections and cached
 * processing results. Stored in localStorage with an injectable interface for
 * tests. Never modifies an original message or attachment.
 */

import type { MediaCategory } from './classify'

export const MEDIA_INDEX_KEY = 'wa-viewer:media-intel:v1'
const MAX_ITEMS = 5000
const MAX_COLLECTIONS = 200
const MAX_TEXT = 200_000

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export type ProcessingStatus = 'none' | 'queued' | 'processing' | 'done' | 'error'

export interface MediaMetadata {
  key: string
  tags: string[]
  note: string
  favorite: boolean
  collections: string[]
  ocrText: string
  ocrStatus: ProcessingStatus
  documentText: string
  documentStatus: ProcessingStatus
  updatedAt: string
}

export interface SmartRule {
  category?: MediaCategory
  chatId?: string
  sender?: string
  fromMs?: number | null
  toMs?: number | null
  favorited?: boolean
}

export interface MediaCollection {
  id: string
  name: string
  description: string
  createdAt: string
  itemKeys: string[]
  smart: SmartRule | null
}

export interface MediaIndex {
  schema: 1
  items: Record<string, MediaMetadata>
  collections: MediaCollection[]
}

export function browserStorage(): StorageLike | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const probe = '__wa_media_probe__'
    localStorage.setItem(probe, '1')
    localStorage.removeItem(probe)
    return localStorage
  } catch {
    return null
  }
}

export function mediaKey(chatId: string, messageId: string): string {
  return `${chatId}::${messageId}`
}

export function emptyIndex(): MediaIndex {
  return { schema: 1, items: {}, collections: [] }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

export function normalizeIndex(value: unknown): MediaIndex {
  const out = emptyIndex()
  if (!isRecord(value) || value.schema !== 1) return out
  if (isRecord(value.items)) {
    for (const [key, raw] of Object.entries(value.items).slice(0, MAX_ITEMS)) {
      if (!isRecord(raw) || !key) continue
      out.items[key] = {
        key,
        tags: Array.isArray(raw.tags) ? raw.tags.map(str).filter(Boolean).slice(0, 50) : [],
        note: str(raw.note).slice(0, 2000),
        favorite: raw.favorite === true,
        collections: Array.isArray(raw.collections) ? raw.collections.map(str).filter(Boolean) : [],
        ocrText: str(raw.ocrText).slice(0, MAX_TEXT),
        ocrStatus: validStatus(raw.ocrStatus),
        documentText: str(raw.documentText).slice(0, MAX_TEXT),
        documentStatus: validStatus(raw.documentStatus),
        updatedAt: str(raw.updatedAt),
      }
    }
  }
  if (Array.isArray(value.collections)) {
    out.collections = value.collections
      .filter(isRecord)
      .slice(0, MAX_COLLECTIONS)
      .map((c) => ({
        id: str(c.id) || makeId('col'),
        name: str(c.name).slice(0, 100) || 'Untitled collection',
        description: str(c.description).slice(0, 500),
        createdAt: str(c.createdAt),
        itemKeys: Array.isArray(c.itemKeys) ? c.itemKeys.map(str).filter(Boolean) : [],
        smart: isRecord(c.smart) ? (c.smart as unknown as SmartRule) : null,
      }))
  }
  return out
}

function validStatus(v: unknown): ProcessingStatus {
  return v === 'queued' || v === 'processing' || v === 'done' || v === 'error' ? v : 'none'
}

function makeId(prefix: string): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  try {
    if (c?.randomUUID) return `${prefix}-${c.randomUUID()}`
  } catch {
    /* fallback */
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function loadIndex(storage: StorageLike | null = browserStorage()): MediaIndex {
  if (!storage) return emptyIndex()
  try {
    const raw = storage.getItem(MEDIA_INDEX_KEY)
    return raw ? normalizeIndex(JSON.parse(raw)) : emptyIndex()
  } catch {
    return emptyIndex()
  }
}

export function saveIndex(index: MediaIndex, storage: StorageLike | null = browserStorage()): boolean {
  if (!storage) return false
  try {
    storage.setItem(MEDIA_INDEX_KEY, JSON.stringify(normalizeIndex(index)))
    return true
  } catch {
    return false
  }
}

export function getMetadata(
  key: string,
  storage: StorageLike | null = browserStorage(),
): MediaMetadata {
  return loadIndex(storage).items[key] ?? {
    key, tags: [], note: '', favorite: false, collections: [],
    ocrText: '', ocrStatus: 'none', documentText: '', documentStatus: 'none',
    updatedAt: '',
  }
}

export function updateMetadata(
  key: string,
  patch: Partial<Omit<MediaMetadata, 'key'>>,
  storage: StorageLike | null = browserStorage(),
): MediaMetadata {
  const index = loadIndex(storage)
  const current = index.items[key] ?? getMetadata(key, storage)
  const next: MediaMetadata = {
    ...current,
    ...patch,
    key,
    tags: patch.tags ? [...new Set(patch.tags)].slice(0, 50) : current.tags,
    updatedAt: new Date().toISOString(),
  }
  index.items[key] = next
  const keys = Object.keys(index.items)
  if (keys.length > MAX_ITEMS) {
    for (const stale of keys.slice(0, keys.length - MAX_ITEMS)) delete index.items[stale]
  }
  saveIndex(index, storage)
  return next
}

export function toggleFavorite(key: string, storage?: StorageLike | null): boolean {
  const next = !getMetadata(key, storage).favorite
  updateMetadata(key, { favorite: next }, storage)
  return next
}

export function addTag(key: string, tag: string, storage?: StorageLike | null): void {
  const value = tag.trim().slice(0, 60)
  if (!value) return
  const current = getMetadata(key, storage)
  updateMetadata(key, { tags: [...current.tags, value] }, storage)
}

export function removeTag(key: string, tag: string, storage?: StorageLike | null): void {
  const current = getMetadata(key, storage)
  updateMetadata(key, { tags: current.tags.filter((t) => t !== tag) }, storage)
}

export function createCollection(
  name: string,
  description = '',
  smart: SmartRule | null = null,
  storage?: StorageLike | null,
): MediaCollection | null {
  const index = loadIndex(storage)
  const collection: MediaCollection = {
    id: makeId('col'),
    name: name.trim().slice(0, 100) || 'Untitled collection',
    description: description.slice(0, 500),
    createdAt: new Date().toISOString(),
    itemKeys: [],
    smart,
  }
  index.collections.push(collection)
  index.collections = index.collections.slice(-MAX_COLLECTIONS)
  return saveIndex(index, storage) ? collection : null
}

export function toggleCollectionItem(
  collectionId: string,
  key: string,
  storage?: StorageLike | null,
): boolean {
  const index = loadIndex(storage)
  const collection = index.collections.find((c) => c.id === collectionId)
  if (!collection || collection.smart) return false
  const has = collection.itemKeys.includes(key)
  collection.itemKeys = has
    ? collection.itemKeys.filter((k) => k !== key)
    : [...collection.itemKeys, key]
  const meta = index.items[key] ?? getMetadata(key, storage)
  meta.collections = has
    ? meta.collections.filter((c) => c !== collectionId)
    : [...meta.collections, collectionId]
  index.items[key] = meta
  saveIndex(index, storage)
  return !has
}

export interface SmartItem {
  key: string
  category: MediaCategory
  chatId: string
  sender?: string | null
  ts?: string | number
  favorite?: boolean
}

export function smartMatches(rule: SmartRule, items: SmartItem[]): string[] {
  return items
    .filter((item) => {
      if (rule.category && item.category !== rule.category) return false
      if (rule.chatId && item.chatId !== rule.chatId) return false
      if (rule.sender && (item.sender ?? '') !== rule.sender) return false
      if (rule.favorited === true && !item.favorite) return false
      const ms = item.ts ? new Date(item.ts).getTime() : NaN
      if (rule.fromMs != null && (!Number.isFinite(ms) || ms < rule.fromMs)) return false
      if (rule.toMs != null && (!Number.isFinite(ms) || ms > rule.toMs)) return false
      return true
    })
    .map((item) => item.key)
}

/** Export metadata without message bodies — only keys, tags, notes and flags. */
export function exportMetadata(storage?: StorageLike | null): string {
  const index = loadIndex(storage)
  const clean: MediaIndex = {
    schema: 1,
    collections: index.collections,
    items: {},
  }
  for (const [key, item] of Object.entries(index.items)) {
    clean.items[key] = {
      ...item,
      // Cached extracted text can contain private content — exclude it.
      ocrText: '', documentText: '', note: item.note.slice(0, 2000),
    }
  }
  return JSON.stringify(clean, null, 2)
}
