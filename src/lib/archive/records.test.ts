/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import {
  ARCHIVE_HISTORY_KEY,
  clearArchiveHistory,
  emptyHistory,
  getOriginal,
  loadArchiveHistory,
  normalizeHistory,
  preserveOriginal,
  recordBackupVerification,
  recordImport,
  recordMerge,
  reparseOriginal,
  saveArchiveHistory,
  sha256Text,
  undoMerge,
  type StorageLike,
} from './records'

function memoryStorage(initial: Record<string, string> = {}): StorageLike {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  }
}

describe('archive records', () => {
  test('history round-trips through storage', () => {
    const storage = memoryStorage()
    const h = emptyHistory()
    h.imports.push({
      id: 'i1', at: '2026-12-03T00:00:00.000Z', kind: 'new', fileName: 'a.txt',
      title: 'A', chatId: 'c1', parserVersion: '1.10.0', messagesAdded: 3,
      duplicatesSkipped: 1, attachmentsAdded: 0, missingAttachments: 0,
      warnings: [], dateFormat: null, originalId: null, addedMessageIds: ['m1'],
      checksum: null, status: 'complete',
    })
    expect(saveArchiveHistory(h, storage).ok).toBe(true)
    const loaded = loadArchiveHistory(storage)
    expect(loaded.imports).toHaveLength(1)
    expect(loaded.imports[0].messagesAdded).toBe(3)
    expect(loaded.imports[0].addedMessageIds).toEqual(['m1'])
  })

  test('corrupt or wrong-schema storage degrades to an empty history', () => {
    expect(normalizeHistory('not json').imports).toHaveLength(0)
    expect(normalizeHistory({ schema: 99, imports: [{ id: 'x' }] }).imports).toHaveLength(0)
    expect(loadArchiveHistory(memoryStorage({ [ARCHIVE_HISTORY_KEY]: '{bad' })).merges).toHaveLength(0)
  })

  test('recordImport records a merge and an original id', () => {
    const storage = memoryStorage()
    const r = recordImport({
      kind: 'merge', fileName: 'export.zip', title: 'Family', chatId: 'chat-1',
      parserVersion: '1.10.0', messagesAdded: 2, duplicatesSkipped: 5,
      attachmentsAdded: 1, missingAttachments: 1, originalId: 'org-1',
      warnings: [{ code: 'attachment.missing', message: '1 missing' }],
      storage,
    })
    expect(r.kind).toBe('merge')
    expect(r.originalId).toBe('org-1')
    expect(loadArchiveHistory(storage).imports[0].warnings[0].code).toBe('attachment.missing')
  })

  test('preserving an original keeps the source verbatim and supports reparse', () => {
    const storage = memoryStorage()
    const source = '12/03/2024, 14:23 - Alice: नमस्ते 🙏\r\n'
    const record = preserveOriginal({
      fileName: 'chat.txt', sourceText: source, checksum: 'abc',
      parserVersion: '1.10.0', unparsedLines: ['header line'], storage,
    })
    expect(record).not.toBeNull()
    expect(getOriginal(record!.id, storage)?.sourceText).toBe(source)
    const result = reparseOriginal(record!.id, storage)
    expect(result?.sourceText).toBe(source)
    expect(result?.record.reparseCount).toBe(1)
  })

  test('preserveOriginal refuses oversized originals', () => {
    const storage = memoryStorage()
    expect(preserveOriginal({
      fileName: 'huge.txt', sourceText: 'x'.repeat(2_000_001),
      checksum: 'x', parserVersion: '1.10.0', storage,
    })).toBeNull()
  })

  test('undoMerge deletes only recorded message ids and cannot run twice', async () => {
    const storage = memoryStorage()
    const merge = recordMerge({
      source: 'monthly.zip', targetChatId: 'c1', targetTitle: 'Family',
      added: 2, duplicatesSkipped: 3, addedMessageIds: ['new-1', 'new-2'],
      preMergeMessageIds: ['old-1', 'old-2'], storage,
    })
    const deleted: string[] = []
    const first = await undoMerge(merge.id, async (id) => { deleted.push(id) }, storage)
    expect(first.ok).toBe(true)
    expect(deleted.sort()).toEqual(['new-1', 'new-2'])
    const second = await undoMerge(merge.id, async () => {}, storage)
    expect(second.reason).toBe('already-undone')
    expect(loadArchiveHistory(storage).merges[0].undoneAt).toBeTruthy()
  })

  test('undoMerge reports failures without marking the merge undone', async () => {
    const storage = memoryStorage()
    const merge = recordMerge({
      source: 'x.txt', targetChatId: 'c', targetTitle: 'X',
      added: 1, duplicatesSkipped: 0, addedMessageIds: ['only'], storage,
    })
    const result = await undoMerge(merge.id, async () => { throw new Error(' denied ') }, storage)
    expect(result.ok).toBe(false)
    expect(result.failed).toBe(1)
    expect(loadArchiveHistory(storage).merges[0].undoneAt).toBeUndefined()
  })

  test('backup verification updates last verified timestamp', () => {
    const storage = memoryStorage()
    recordBackupVerification({
      ok: true, version: 2, format: 'json', chats: 1, messages: 2, bytes: 100,
      checksum: 'abc', issues: [], warnings: [],
    }, storage)
    expect(loadArchiveHistory(storage).lastVerifiedBackup).toContain('T')
  })

  test('sha256Text is deterministic and hex-encoded', async () => {
    const a = await sha256Text('नमस्ते 🙏')
    const b = await sha256Text('नमस्ते 🙏')
    expect(a).toBe(b)
    expect(/^(?:[0-9a-f]{64}|fnv:[0-9a-f]{16})$/.test(a)).toBe(true)
  })

  test('clearArchiveHistory removes only metadata', () => {
    const storage = memoryStorage()
    recordImport({
      kind: 'new', fileName: 'a.txt', title: 'A', chatId: 'c', parserVersion: '1',
      messagesAdded: 1, duplicatesSkipped: 0, attachmentsAdded: 0,
      missingAttachments: 0, storage,
    })
    clearArchiveHistory(storage)
    expect(loadArchiveHistory(storage).imports).toHaveLength(0)
  })
})
