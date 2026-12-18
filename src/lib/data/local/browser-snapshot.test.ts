/// <reference types="bun-types" />

import { expect, test } from 'bun:test'
import { createRequire } from 'node:module'
import { LocalEngine, type SqlJsModule } from './engine'
import { SnapshotFlush } from './browser-snapshot'

const initialize = createRequire(import.meta.url)('sql.js') as () => Promise<SqlJsModule>

test('reentrant flush joins the active drain and retains newer changes', async () => {
  const flush = new SnapshotFlush()
  let writes = 0
  let joined: Promise<void> | undefined
  flush.markChanged()
  const write = async () => {
    if (++writes !== 1) return
    flush.markChanged()
    joined = flush.flush(write)
  }
  const active = flush.flush(write)
  await active
  expect(joined).toBe(active)
  expect(writes).toBe(2)
  expect(flush.isDirty()).toBe(false)
})

test('discard waits for a failing in-flight save without saving queued changes', async () => {
  const flush = new SnapshotFlush()
  flush.markChanged()
  let fail!: (error: Error) => void
  const gate = new Promise<void>((_, reject) => { fail = reject })
  let writes = 0
  const write = () => { writes++; return gate }
  const active = flush.flush(write)
  // Observe without asking Bun's rejection matcher to wait before triggering the failure.
  const reported = active.catch((error: unknown) => error)
  await Promise.resolve()
  flush.markChanged()
  const discard = flush.discard()
  fail(new Error('fixture write failure'))
  await discard
  const error = await reported
  expect(error).toBeInstanceOf(Error)
  expect((error as Error).message).toBe('fixture write failure')
  await flush.flush(write)
  expect(writes).toBe(1)
  expect(flush.isDirty()).toBe(false)
})

async function browserFixture(run: (store: {
  image: Uint8Array | null
  unreadable: boolean
  failUntilDelete: boolean
  writes: number
  deletes: number
  withoutLocks: () => void
}) => Promise<void>) {
  const SQL = await initialize()
  const store = { image: null as Uint8Array | null, unreadable: false, failUntilDelete: false, writes: 0, deletes: 0,
    withoutLocks() { Object.defineProperty(navigator, 'locks', { value: undefined }) },
  }
  class Handle {
    async getFile() {
      if (store.unreadable) throw new Error('fixture unreadable copy')
      return new Blob([new Uint8Array(store.image ?? [])])
    }
    async createWritable() {
      let pending: Uint8Array
      return {
        write: async (bytes: Uint8Array) => { pending = bytes.slice() },
        close: async () => {
          if (store.failUntilDelete) throw new Error('fixture cannot save before deletion')
          store.image = pending
          store.writes++
        },
        abort: async () => {},
      }
    }
  }
  const directory = {
    async getFileHandle(_: string, options?: { create: boolean }) {
      if (!store.image && !options?.create) throw new DOMException('Missing fixture', 'NotFoundError')
      return new Handle()
    },
    async removeEntry() {
      store.image = null
      store.deletes++
      store.failUntilDelete = false
    },
  }
  let lock: Promise<unknown> = Promise.resolve()
  const replacements = {
    FileSystemFileHandle: Handle,
    indexedDB: undefined,
    window: { initSqlJs: () => Promise.resolve(SQL) },
    document: { querySelector: () => ({}) },
    navigator: {
      storage: { getDirectory: () => Promise.resolve(directory) },
      locks: { request: <T>(_: string, action: () => Promise<T>) => {
        const job = lock.then(action)
        lock = job.catch(() => undefined)
        return job
      } },
    },
  }
  const prior = Object.keys(replacements).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
  for (const [name, value] of Object.entries(replacements)) {
    Object.defineProperty(globalThis, name, { configurable: true, value })
  }
  try {
    await run(store)
  } finally {
    for (const [name, descriptor] of prior) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
}

test('writes raw SQLite and rejects an old concurrent writer without replacing saved data', () => browserFixture(async (store) => {
  const one = new LocalEngine()
  const stale = new LocalEngine()
  await one.ready()
  await stale.ready()
  await one.run('CREATE TABLE synthetic (body TEXT)')
  await one.run('INSERT INTO synthetic VALUES (?)', ['preserve me'])
  await one.flush()

  const saved = store.image!
  const SQL = await initialize()
  const legacyReader = new SQL.Database(saved)
  try {
    expect(legacyReader.exec('SELECT body FROM synthetic')[0].values).toEqual([['preserve me']])
  } finally { legacyReader.close() }

  await stale.run('CREATE TABLE other_synthetic (body TEXT)')
  await expect(stale.flush()).rejects.toThrow('changed in another tab')
  expect(store.image).toBe(saved)
}))

test('unreadable saved database is neither replaced nor treated as empty', () => browserFixture(async (store) => {
  store.image = new Uint8Array([1, 2, 3])
  const saved = store.image
  const engine = new LocalEngine()
  await expect(engine.ready()).rejects.toThrow('unreadable')
  expect(store.writes).toBe(0)
  expect(store.image).toBe(saved)
}))

test('wipe discards dirty state even if saving before deletion would fail', () => browserFixture(async (store) => {
  const engine = new LocalEngine()
  await engine.ready()
  await engine.run('CREATE TABLE wipe_fixture (body TEXT)')
  store.failUntilDelete = true
  await engine.reset()
  expect(store.deletes).toBe(1)
  expect(await engine.scalar("SELECT count(*) FROM sqlite_master WHERE name='wipe_fixture'")).toBe(0)
}))

test('existing current-schema archive remains readable when Web Locks are unavailable', () => browserFixture(async (store) => {
  const writer = new LocalEngine()
  await writer.ready()
  await writer.run('CREATE TABLE read_fixture (body TEXT)')
  await writer.run('INSERT INTO read_fixture VALUES (?)', ['still readable'])
  await writer.flush()
  const image = store.image
  store.withoutLocks()
  const reader = new LocalEngine()
  await reader.ready()
  expect(await reader.scalar('SELECT body FROM read_fixture')).toBe('still readable')
  await expect(reader.run('DELETE FROM read_fixture')).rejects.toThrow('read-only')
  await expect(reader.reset()).rejects.toThrow('read-only')
  expect(store.image).toBe(image)
}))

test('wipe invalidates stale tab even when both persisted archives start empty', () => browserFixture(async () => {
  const writer = new LocalEngine()
  const stale = new LocalEngine()
  await writer.ready()
  await stale.ready()
  await stale.run('CREATE TABLE resurrect_fixture (body TEXT)')
  await writer.reset()
  await expect(stale.flush()).rejects.toThrow('changed in another tab')
  expect(await writer.scalar("SELECT count(*) FROM sqlite_master WHERE name='resurrect_fixture'")).toBe(0)
}))

test('restoring byte-identical old backup invalidates an older writer', () => browserFixture(async () => {
  const writer = new LocalEngine()
  const stale = new LocalEngine()
  await writer.ready()
  const previous = await writer.exportDb()
  await stale.ready()
  await stale.run('CREATE TABLE stale_restore (body TEXT)')
  await writer.run('CREATE TABLE temporary_newer (body TEXT)')
  await writer.flush()
  await writer.restoreFromBytes(previous)
  await expect(stale.flush()).rejects.toThrow('changed in another tab')
  expect(await writer.scalar("SELECT count(*) FROM sqlite_master WHERE name IN ('temporary_newer', 'stale_restore')")).toBe(0)
}))
