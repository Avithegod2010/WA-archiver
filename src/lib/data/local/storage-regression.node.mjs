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
  let begin
  const started = new Promise((resolve) => { begin = resolve })
  let writes = 0
  flush.markChanged()
  const result = flush.flush(async () => {
    if (++writes === 1) {
      begin()
      await firstWrite
    }
  })
  await started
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

test('native snapshots distinguish explicit empty tables from missing rows before apply', () => {
  for (const absent of [undefined, null]) {
    const incomplete = fixture([])
    incomplete.tables.find(({ name }) => name === 'Message').values = absent
    const bytes = new TextEncoder().encode('WABJ1:' + JSON.stringify(incomplete))
    assert.throws(() => decodeNativeSnapshot(bytes, dbName), /Not a valid/)
    assert.throws(() => encodeNativeSnapshot(incomplete, dbName), /Invalid native snapshot data/)
  }
  assert.throws(() => nativeRows(undefined), /Missing native SQLite result rows/)
  assert.throws(() => nativeRows(null), /Missing native SQLite result rows/)
  assert.deepEqual(nativeRows([]), [])
  assert.deepEqual(decodeNativeSnapshot(encodeNativeSnapshot(fixture([]), dbName), dbName)
    .find(({ name }) => name === 'Message').values, [])
})

test('new snapshots use a single-byte-safe JSON envelope and read prior UTF-8 snapshots', () => {
  const messages = [['café 🌍'], ['नमस्ते']]
  const snapshot = fixture(messages)
  const encoded = encodeNativeSnapshot(snapshot, dbName)
  assert.ok(encoded.every((byte) => byte < 128))
  assert.deepEqual(JSON.parse(new TextDecoder('latin1').decode(encoded).slice('WABJ1:'.length)), snapshot)
  const priorUtf8 = new TextEncoder().encode('WABJ1:' + JSON.stringify(snapshot))
  assert.deepEqual(decodeNativeSnapshot(priorUtf8, dbName)
    .find(({ name }) => name === 'Message').values, messages)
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

test('native failed deletion releases its registry entry and reopening preserves retained data', async () => {
  const { registerHooks } = await import('node:module')
  const source = `
    export const Capacitor = { isNativePlatform: () => true };
    export const CapacitorSQLite = {};
    export class SQLiteConnection {
      handle;
      async isConnection() { return { result: Boolean(this.handle) }; }
      async createConnection() {
        if (this.handle) throw new Error('already registered');
        let open = false;
        this.handle = {
          async isDBOpen() { return { result: open }; },
          async open() { open = true; },
          async execute() {},
          async query() {
            if (!open) throw new Error('closed');
            return { values: [{ marker: 'retained' }] };
          },
          async delete() { open = false; throw new Error('synthetic deletion failure'); },
        };
        return this.handle;
      }
      async closeConnection() { this.handle = undefined; }
      async retrieveConnection() { return this.handle; }
    }
  `
  const url = 'data:text/javascript,' + encodeURIComponent(source)
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === '@capacitor/core' || specifier === '@capacitor-community/sqlite') {
        return { url, shortCircuit: true }
      }
      if (specifier === './native-snapshot') {
        return next('./native-snapshot.ts', context)
      }
      return next(specifier, context)
    },
  })
  try {
    const { NativeDriver } = await import('./native-driver.ts')
    const live = new NativeDriver(dbName)
    await live.open()
    await assert.rejects(live.deletePersisted(), /synthetic deletion failure/)
    assert.equal(live.isOpen, false)
    const reopened = new NativeDriver(dbName)
    await reopened.open()
    assert.deepEqual(await reopened.all('SELECT marker'), [{ marker: 'retained' }])
    await reopened.close()
  } finally {
    hooks.deregister()
  }
})
