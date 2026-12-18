/// <reference types="bun-types" />

import { expect, test } from 'bun:test'
import { createRequire } from 'node:module'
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
  const all = async (sql: string, params?: unknown[]) => {
    const query = db.exec(sql, params)[0]
    return (query?.values ?? []).map((row) =>
      Object.fromEntries(query.columns.map((key, index) => [key, row[index]]))
    )
  }
  const engine = {
    ready: async () => {},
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
    client: new LocalDataClient(engine),
    failAfter: (count: number) => { failureAfter = count },
    failFlushOnce: () => { flushFailure = true },
    isPersisted: () => persisted,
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
  const { db, all, client } = await fixture()
  try {
    const text = { ts: new Date(date), sender: 'Fixture', body: 'Same minute, same message', type: 'text', mediaName: null }
    const image = { ...text, body: '', type: 'image', mediaName: 'fixture.jpg' }
    const input = { title: 'Synthetic', sourceFile: 'synthetic.zip', isGroup: false }
    const { chatId } = await client.importParsed({ ...input, messages: [text, image] })
    const result = await client.importParsed({
      ...input, chatId, merge: true, messages: [text, text, image],
      mediaMap: new Map([['fixture.jpg', 'new.jpg']]),
    })
    expect(result).toEqual({ chatId, added: 1, duplicatesSkipped: 2 })
    const media = await all('SELECT mediaPath FROM "Message" WHERE type = ?', ['image'])
    expect(media).toEqual([{ mediaPath: 'new.jpg' }])
    const retry = await client.importParsed({
      ...input, chatId, merge: true, messages: [text, text, image],
      mediaMap: new Map([['fixture.jpg', 'unsaved.jpg']]),
    })
    expect(retry.added).toBe(0)
    expect(await all('SELECT mediaPath FROM "Message" WHERE type = ?', ['image'])).toEqual(media)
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
