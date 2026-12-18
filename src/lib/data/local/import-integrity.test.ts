/// <reference types="bun-types" />

import { expect, test } from 'bun:test'
import { createRequire } from 'node:module'
import { buildMergePreview } from '@/lib/archive/fingerprint'
import { cachedTranscript } from '@/lib/whisper-asr'
import { summarizeImportAttachments } from './import'
import { LocalDataClient } from './client'
import type { LocalEngine, SqlJsModule } from './engine'
import { SCHEMA_SQL } from './schema'

const initSqlJs = createRequire(import.meta.url)('sql.js') as () => Promise<SqlJsModule>
const SQL = await initSqlJs()
const date = '2026-01-01T10:10:00.000Z'

async function fixture() {
  const db = new SQL.Database()
  db.run('PRAGMA foreign_keys = ON;')
  db.run(SCHEMA_SQL)
  let failureAfter = Infinity
  let flushFailure = false
  let persisted = false
  let readOnly = false
  const media = new Map<string, Blob>()
  const all = async (sql: string, params?: unknown[]) => {
    const query = db.exec(sql, params)[0]
    return (query?.values ?? []).map((row) =>
      Object.fromEntries(query.columns.map((key, index) => [key, row[index]]))
    )
  }
  const engine = {
    ready: async () => {},
    assertWritable: () => { if (readOnly) throw new Error("Synthetic read-only database") },
    flush: async () => {
      if (flushFailure) {
        flushFailure = false
        throw new Error('Injected flush failure')
      }
      persisted = true
    },
    run: async (sql: string, params?: unknown[]) => { db.run(sql, params) },
    runNoSave: async (sql: string, params?: unknown[]) => { db.run(sql, params) },
    all,
    first: async (sql: string, params?: unknown[]) => (await all(sql, params))[0] ?? null,
    scalar: async (sql: string, params?: unknown[]) => db.exec(sql, params)[0]?.values[0]?.[0] ?? null,
    batch: async (statements: { sql: string; params?: unknown[] }[]) => {
      db.run('BEGIN')
      try {
        for (const [index, { sql, params }] of statements.entries()) {
          if (index === failureAfter) throw new Error('Injected write failure')
          db.run(sql, params)
        }
        db.run('COMMIT')
      } catch (err) {
        db.run('ROLLBACK')
        throw err
      }
    },
  } as unknown as LocalEngine
  return {
    db,
    all,
    client: new LocalDataClient(engine, async (_chatId, name) => {
      const blob = media.get(name)
      return blob ? { blob, size: blob.size, type: blob.type, storedAt: date } : null
    }),
    media,
    failAfter: (count: number) => { failureAfter = count },
    failFlushOnce: () => { flushFailure = true },
    isPersisted: () => persisted,
    setReadOnly: () => { readOnly = true },
  }
}

function backup() {
  const messages = ['first', 'second', 'third'].map((body, idx) => ({
    id: 'row' + idx, idx, ts: date, sender: 'Fixture', body, type: 'text',
  }))
  return new File([JSON.stringify({
    chats: [
      { id: 'existing', title: 'Do not replace', messages },
      { id: 'restored', title: 'Synthetic', messages },
    ],
  })], 'synthetic.json')
}

for (const statements of [1, 3]) {
  test('failed restore after ' + statements + ' statements rolls back and is retryable', async () => {
    const { db, all, client, failAfter } = await fixture()
    try {
      db.run('INSERT INTO "Chat" (id, title, createdAt) VALUES (?, ?, ?)', ['existing', 'Keep this', date])
      failAfter(statements)
      await expect(client.importBackup(backup())).rejects.toThrow('Injected write failure')
      expect(await all('SELECT id, title FROM "Chat"')).toEqual([{ id: 'existing', title: 'Keep this' }])
      expect(await all('SELECT id FROM "Message"')).toEqual([])

      failAfter(Infinity)
      expect(await client.importBackup(backup())).toEqual({ chats: 1, messages: 3 })
      expect(await client.importBackup(backup())).toEqual({ chats: 0, messages: 0 })
      expect(await all('SELECT messageCount, lastPreview FROM "Chat" WHERE id = ?', ['restored']))
        .toEqual([{ messageCount: 3, lastPreview: 'third' }])
    } finally { db.close() }
  })
}

test('merge preserves repeated messages and backfills only a matching missing attachment', async () => {
  const { db, all, client, media } = await fixture()
  try {
    const text = { ts: new Date(date), sender: 'Fixture', body: 'Same minute, same message', type: 'text', mediaName: null }
    const image = { ...text, body: '', type: 'image', mediaName: 'fixture.jpg' }
    const input = { title: 'Synthetic', sourceFile: 'synthetic.zip', isGroup: false }
    const { chatId } = await client.importParsed({ ...input, messages: [text, image] })
    const preview = buildMergePreview([text, image], [text, text, image], { preserveMultiplicity: true })
    const result = await client.importParsed({
      ...input, chatId, merge: true, messages: [text, text, image],
      mediaMap: new Map([['fixture.jpg', 'new.jpg']]),
    })
    expect(result).toEqual({ chatId, added: 1, duplicatesSkipped: 2 })
    expect([preview.newCount, preview.duplicateCount]).toEqual([result.added, result.duplicatesSkipped])
    const mediaRows = await all('SELECT mediaPath FROM "Message" WHERE type = ?', ['image'])
    expect(mediaRows).toEqual([{ mediaPath: 'new.jpg' }])
    media.set('new.jpg', new Blob(['synthetic image']))
    const available: string[] = []
    const retry = await client.importParsed({
      ...input, chatId, merge: true, messages: [text, text, image],
      mediaMap: new Map([['fixture.jpg', 'unsaved.jpg']]),
      onExistingAttachment: (name) => available.push(name),
    })
    expect(retry.added).toBe(0)
    expect(available).toEqual(['fixture.jpg'])
    expect(await all('SELECT mediaPath FROM "Message" WHERE type = ?', ['image'])).toEqual(mediaRows)
    media.delete('new.jpg')
    await client.importParsed({
      ...input, chatId, merge: true, messages: [image],
      mediaMap: new Map([['fixture.jpg', 'replacement.jpg']]),
    })
    expect(await all('SELECT mediaPath FROM "Message" WHERE type = ?', ['image']))
      .toEqual([{ mediaPath: 'replacement.jpg' }])
  } finally { db.close() }
})


test('duplicate-only retry flushes a complete previous restore after persistence failure', async () => {
  const { db, all, client, failFlushOnce, isPersisted } = await fixture()
  try {
    db.run('INSERT INTO "Chat" (id, title, createdAt) VALUES (?, ?, ?)', ['existing', 'Keep this', date])
    failFlushOnce()
    await expect(client.importBackup(backup())).rejects.toThrow('Injected flush failure')
    expect(isPersisted()).toBe(false)
    expect(await all('SELECT messageCount FROM "Chat" WHERE id = ?', ['restored']))
      .toEqual([{ messageCount: 3 }])
    expect(await client.importBackup(backup())).toEqual({ chats: 0, messages: 0 })
    expect(isPersisted()).toBe(true)
    expect(await all('SELECT id FROM "Message" ORDER BY idx'))
      .toEqual([{ id: 'row0' }, { id: 'row1' }, { id: 'row2' }])
  } finally { db.close() }
})


test('fresh import cannot publish just the chat row on batch failure', async () => {
  const { db, all, client, failAfter } = await fixture()
  try {
    failAfter(1)
    const input = {
      newChatId: 'staged-fresh', title: 'Synthetic', sourceFile: 'synthetic.txt', isGroup: false,
      messages: [{ ts: new Date(date), sender: 'Fixture', body: 'Body', type: 'text', mediaName: null }],
    }
    await expect(client.importParsed(input)).rejects.toThrow('Injected write failure')
    expect(await all('SELECT id FROM "Chat"')).toEqual([])
    expect(await all('SELECT id FROM "Message"')).toEqual([])
    failAfter(Infinity)
    expect((await client.importParsed(input)).added).toBe(1)
    expect(await all('SELECT id, messageCount FROM "Chat"')).toEqual([{ id: 'staged-fresh', messageCount: 1 }])
  } finally { db.close() }
})

test('reports a staged attachment as missing when no committed row retains it', () => {
  const wanted = new Set(['a.jpg', 'b.jpg', 'previous.jpg', 'absent.jpg'])
  const staged = new Map([['a.jpg', 'a_1.jpg'], ['b.jpg', 'b_1.jpg']])
  expect(summarizeImportAttachments(wanted, new Set(['previous.jpg']), staged, new Set(['a_1.jpg'])))
    .toEqual({ mediaFiles: 1, missingAttachments: 2 })
})

test('distinct backup chat IDs with the same truncated title are restored independently', async () => {
  const { db, all, client } = await fixture()
  try {
    const common = 'a'.repeat(300)
    const chats = ['one', 'two'].map((id) => ({
      id, title: common + id, sourceFile: 'fixture.json',
      messages: [{ id: 'msg-' + id, idx: 0, ts: date, sender: 'Fixture', body: id, type: 'text' }],
    }))
    const file = new File([JSON.stringify({ chats })], 'same-title.json')
    expect(await client.importBackup(file)).toEqual({ chats: 2, messages: 2 })
    expect(await client.importBackup(file)).toEqual({ chats: 0, messages: 0 })
    expect(await all('SELECT id FROM "Chat" ORDER BY id')).toEqual([{ id: 'one' }, { id: 'two' }])
  } finally { db.close() }
})

test('duplicate-only retry restores its own transcript, not an unrelated row', async () => {
  const { db, client, failFlushOnce } = await fixture()
  const snapshot = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const values = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => values.get(k) ?? null,
      setItem: (k: string, v: string) => { values.set(k, v) },
      get length() { return values.size },
      key: (i: number) => [...values.keys()][i] ?? null,
      removeItem: (k: string) => { values.delete(k) },
    },
  })
  try {
    const audio = { idx: 0, ts: date, sender: 'Fixture', body: 'audio', type: 'audio', transcript: 'Restored words' }
    db.run('INSERT INTO "Chat" (id, title, createdAt) VALUES (?, ?, ?)', ['other', 'Other', date])
    db.run('INSERT INTO "Message" (id, chatId, idx, ts, sender, body, type) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ['unrelated', 'other', 0, date, audio.sender, audio.body, audio.type])
    const file = new File([JSON.stringify({ chats: [{
      id: 'fixture', title: 'Synthetic', messages: [{ id: 'own', ...audio }, { id: 'unrelated', ...audio }],
    }] })], 'fixture.json')
    failFlushOnce()
    await expect(client.importBackup(file)).rejects.toThrow('Injected flush failure')
    expect(cachedTranscript('own')).toBeNull()
    expect(await client.importBackup(file)).toEqual({ chats: 0, messages: 0, transcripts: 1 })
    expect(cachedTranscript('own')).toBe('Restored words')
    expect(cachedTranscript('unrelated')).toBeNull()
  } finally {
    if (snapshot) Object.defineProperty(globalThis, 'localStorage', snapshot)
    else Reflect.deleteProperty(globalThis, 'localStorage')
    db.close()
  }
})


test('read-only database refuses attachment staging before opening the media store', async () => {
  const { db, client, setReadOnly } = await fixture()
  try {
    setReadOnly()
    await expect(client.assertImportWritable()).rejects.toThrow('Synthetic read-only database')
    // The test process has no IndexedDB; the specific rejection proves the
    // separate media store was never reached.
    await expect(client.putMedia('fixture', 'image.jpg', new Blob(['image'])))
      .rejects.toThrow('Synthetic read-only database')
  } finally { db.close() }
})
