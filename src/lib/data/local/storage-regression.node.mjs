import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { packBrowserSnapshot, unpackBrowserSnapshot, SnapshotFlush } from './browser-snapshot.ts'
import {
  APP_SNAPSHOT_TABLES,
  nativeRows,
  encodeNativeSnapshot,
  decodeNativeSnapshot,
  nativeRestoreStatements,
} from './native-snapshot.ts'

const dbName = 'wa-viewer.sqlite3'
const legacyImage = new Uint8Array(128)
legacyImage.set(new TextEncoder().encode('SQLite format 3\0'))

test('fallback stores and legacy raw SQLite bytes have an explicit order', () => {
  const oldOpfs = unpackBrowserSnapshot(packBrowserSnapshot(legacyImage, 3))
  const newerFallback = unpackBrowserSnapshot(packBrowserSnapshot(legacyImage, 4))
  assert.equal(Math.max(oldOpfs.generation, newerFallback.generation), 4)
  assert.deepEqual(newerFallback.bytes, legacyImage)
  assert.equal(unpackBrowserSnapshot(legacyImage).generation, 0)
  assert.equal(unpackBrowserSnapshot(new Uint8Array(128)), null)
  assert.equal(unpackBrowserSnapshot(packBrowserSnapshot(legacyImage, 5).subarray(0, 30)), null)
})

test('a mutation during a delayed flush schedules a second snapshot; callers share completion', async () => {
  const flush = new SnapshotFlush()
  let release
  const firstWrite = new Promise((resolve) => { release = resolve })
  let writes = 0
  flush.markChanged()
  const result = flush.flush(async () => { if (++writes === 1) await firstWrite })
  flush.markChanged()
  assert.equal(flush.flush(async () => assert.fail('already flushing')), result)
  assert.equal(flush.isDirty(), true)
  release()
  await result
  assert.equal(writes, 2)
  assert.equal(flush.isDirty(), false)
})

test('a failed write stays dirty so it can be retried', async () => {
  const flush = new SnapshotFlush()
  flush.markChanged()
  await assert.rejects(flush.flush(async () => { throw new Error('storage full') }))
  assert.equal(flush.isDirty(), true)
  await flush.flush(async () => {})
  assert.equal(flush.isDirty(), false)
})

function fixture(values) {
  return {
    database: dbName, encrypted: false, mode: 'full', version: 1,
    tables: APP_SNAPSHOT_TABLES.map((name) => ({
      name, schema: [{ column: '"marker"' }], values: name === 'Message' ? values : [],
    })),
  }
}
const schemas = new Map(APP_SNAPSHOT_TABLES.map((name) => [name, ['marker']]))

test('native adapter reads keyed results; snapshot preserves multilingual text and literal null strings', () => {
  const row = { value: '保存在本机', attachment: null }
  assert.deepEqual(nativeRows([row]), [row])
  assert.throws(() => nativeRows([['wrong shape']]))
  const messages = [['Привет 🌍 مرحبا'], ['null'], [null], ['attachment-reference.webp']]
  const tables = decodeNativeSnapshot(encodeNativeSnapshot(fixture(messages), dbName), dbName)
  assert.deepEqual(tables.find(({ name }) => name === 'Message').values, messages)
  const insert = nativeRestoreStatements(tables, schemas).find(({ sql }) => sql.startsWith('INSERT'))
  assert.equal(insert.sql, 'INSERT INTO "Message" ("marker") VALUES (?)')
  assert.deepEqual(insert.params, messages[0])
})

test('malformed old snapshots and schema mismatches fail before replacement', () => {
  const legacyBroken = new TextEncoder().encode('WABJ1:[object Object]')
  assert.throws(() => decodeNativeSnapshot(legacyBroken, dbName), /Not a valid/)
  assert.throws(() => encodeNativeSnapshot({ ...fixture([]), tables: [] }, dbName), /Incomplete/)
  const tables = decodeNativeSnapshot(encodeNativeSnapshot(fixture([]), dbName), dbName)
  assert.throws(() => nativeRestoreStatements(tables, new Map()), /columns/)
})

test('bound native restore SQL preserves prior rows when a synthetic apply fails inside a transaction', () => {
  const db = new DatabaseSync(':memory:')
  try {
    for (const name of APP_SNAPSHOT_TABLES) db.exec(`CREATE TABLE "${name}" (marker TEXT UNIQUE)`)
    db.exec("INSERT INTO Message (marker) VALUES ('existing')")
    const bytes = encodeNativeSnapshot(fixture([['duplicate'], ['duplicate']]), dbName)
    const stmts = nativeRestoreStatements(decodeNativeSnapshot(bytes, dbName), schemas)
    db.exec('BEGIN')
    assert.throws(() => { for (const { sql, params } of stmts) db.prepare(sql).run(...(params ?? [])) })
    db.exec('ROLLBACK')
    assert.equal(db.prepare('SELECT marker FROM Message').get().marker, 'existing')
  } finally {
    db.close()
  }
})
