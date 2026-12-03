/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import {
  addTag,
  createCollection,
  exportMetadata,
  getMetadata,
  loadIndex,
  mediaKey,
  normalizeIndex,
  removeTag,
  saveIndex,
  smartMatches,
  toggleCollectionItem,
  toggleFavorite,
  updateMetadata,
  type StorageLike,
} from './metadata'

function memory(): StorageLike {
  const map = new Map<string, string>()
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  }
}

const key = mediaKey('chat-1', 'msg-1')

describe('media metadata index', () => {
  test('starts empty and survives corrupt storage', () => {
    const s = memory()
    expect(loadIndex(s).collections).toHaveLength(0)
    s.setItem('wa-viewer:media-intel:v1', '{bad json')
    expect(loadIndex(s).items).toEqual({})
    expect(normalizeIndex({ schema: 99 }).items).toEqual({})
  })

  test('stores favorite, tags, note and cached OCR text', () => {
    const s = memory()
    expect(toggleFavorite(key, s)).toBe(true)
    addTag(key, 'receipt', s)
    addTag(key, 'receipt', s)
    updateMetadata(key, { note: 'invoice', ocrText: 'TOTAL 42', ocrStatus: 'done' }, s)
    const meta = getMetadata(key, s)
    expect(meta.favorite).toBe(true)
    expect(meta.tags).toEqual(['receipt'])
    expect(meta.note).toBe('invoice')
    expect(meta.ocrText).toBe('TOTAL 42')
    removeTag(key, 'receipt', s)
    expect(getMetadata(key, s).tags).toEqual([])
  })

  test('collections toggle items and smart rules filter', () => {
    const s = memory()
    const col = createCollection('Trips', 'holiday photos', null, s)
    expect(col).not.toBeNull()
    expect(toggleCollectionItem(col!.id, key, s)).toBe(true)
    expect(getMetadata(key, s).collections).toContain(col!.id)
    expect(toggleCollectionItem(col!.id, key, s)).toBe(false)

    const matches = smartMatches(
      { category: 'photos', chatId: 'chat-1', fromMs: 1000, toMs: 3000 },
      [
        { key: 'a', category: 'photos', chatId: 'chat-1', ts: new Date(2000).toISOString() },
        { key: 'b', category: 'videos', chatId: 'chat-1', ts: new Date(2000).toISOString() },
        { key: 'c', category: 'photos', chatId: 'chat-2', ts: new Date(2000).toISOString() },
        { key: 'd', category: 'photos', chatId: 'chat-1', ts: new Date(4000).toISOString() },
      ],
    )
    expect(matches).toEqual(['a'])
  })

  test('sanitized export excludes cached extracted text', () => {
    const s = memory()
    updateMetadata(key, { ocrText: 'private text', documentText: 'private doc', note: 'my note' }, s)
    const exported = JSON.parse(exportMetadata(s))
    expect(exported.items[key].ocrText).toBe('')
    expect(exported.items[key].documentText).toBe('')
    expect(exported.items[key].note).toBe('my note')
  })

  test('saveIndex round-trips', () => {
    const s = memory()
    updateMetadata(key, { note: 'hello' }, s)
    expect(saveIndex(loadIndex(s), s)).toBe(true)
    expect(getMetadata(key, s).note).toBe('hello')
  })
})
