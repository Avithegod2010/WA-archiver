'use client'

/**
 * On-device database engine.
 *
 * Two interchangeable drivers behind one async facade:
 *
 *  - WasmDriver (default, browsers + dev): sql.js (SQLite compiled to
 *    WebAssembly) loaded as a static asset from /sql-wasm.js + /sql-wasm.wasm.
 *    The whole database is a single file, exported to OPFS (IndexedDB
 *    fallback) with debounced autosave + pagehide/visibilitychange flush.
 *
 *  - NativeDriver (idea #22, Capacitor APK shell): @capacitor-community/
 *    sqlite — device SQLite with write-through persistence and no WASM
 *    memory ceiling, for very large exports. Snapshots serialize to JSON
 *    (see native-driver.ts); WASM keeps raw SQLite images.
 *
 * The driver is chosen once at init(): native when running inside the
 * Capacitor shell, WASM everywhere else. All query methods are async so the
 * client layer never needs to know which one is active.
 */

import { SCHEMA_SQL, SCHEMA_VERSION } from './schema'
import { SnapshotFlush, unpackBrowserSnapshot } from './browser-snapshot'
import { type SqlBatchStatement } from './native-snapshot'
import { assetUrl } from '@/lib/asset-base'
import {
  NativeDriver,
  nativeAvailable,
} from './native-driver'

// ---- Minimal sql.js typings (only what this engine uses) -----------------

export interface SqlJsStatement {
  bind(values: unknown[]): boolean
  step(): boolean
  getAsObject(): Record<string, unknown>
  free(): boolean
  reset(): void
}

export interface SqlJsDatabase {
  run(sql: string, params?: unknown[]): SqlJsDatabase
  exec(sql: string, params?: unknown[]): SqlQueryResult[]
  prepare(sql: string): SqlJsStatement
  export(): Uint8Array
  close(): void
}

export interface SqlQueryResult {
  columns: string[]
  values: unknown[][]
}

interface SqlJsStatic {
  (config?: { locateFile?: (file: string) => string }): Promise<SqlJsModule>
}

/** The resolved sql.js module (what initSqlJs resolves to). */
export interface SqlJsModule {
  Database: new (data?: Uint8Array | null) => SqlJsDatabase
}

declare global {
  interface Window {
    initSqlJs?: SqlJsStatic
  }
}

// ---- Script loading -------------------------------------------------------

function loadScriptOnce(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[data-wa-sql="${src}"]`
    )
    if (existing) {
      if (window.initSqlJs) return resolve()
      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener(
        'error',
        () => reject(new Error('Failed to load the SQLite engine')),
        { once: true }
      )
      return
    }
    const s = document.createElement('script')
    s.src = src
    s.async = true
    s.dataset.waSql = src
    s.onload = () => resolve()
    s.onerror = () =>
      reject(new Error('Failed to load the SQLite engine (script)'))
    document.head.appendChild(s)
  })
}

// ---- OPFS / IndexedDB persistence (WASM driver) ---------------------------

const DB_FILE = 'wa-viewer.sqlite3'
const IDB_NAME = 'wa-viewer-local'
const IDB_STORE = 'kv'
const DB_LOCK = 'wa-viewer-local-browser-persistence'
type BrowserPersistence = 'opfs' | 'indexeddb'
type BrowserImages = [Uint8Array | null, Uint8Array | null]

async function withBrowserWriteLock<T>(action: () => Promise<T>): Promise<T> {
  if (!navigator.locks) throw new Error('This browser cannot safely coordinate local database writes')
  return navigator.locks.request(DB_LOCK, () => action())
}

async function readBrowserImages(): Promise<BrowserImages> {
  // Read OPFS whenever we can, even if this context cannot write to it.
  return Promise.all([
    typeof navigator.storage?.getDirectory === 'function' ? opfsRead().catch((error) => {
      if (error instanceof DOMException && error.name === 'NotFoundError') return null
      throw error
    }) : Promise.resolve(null),
    typeof indexedDB === 'undefined' ? Promise.resolve(null) : idbGet(DB_FILE),
  ])
}

async function fingerprints(images: BrowserImages): Promise<(string | null)[]> {
  return Promise.all(images.map(async (bytes) => {
    if (bytes === null) return null
    if (!(bytes instanceof Uint8Array)) throw new Error('Unexpected saved database value')
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))
    return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')
  }))
}

export type PersistenceKind = 'opfs' | 'indexeddb' | 'native'

function opfsAvailable(): boolean {
  try {
    return (
      typeof navigator !== 'undefined' &&
      !!navigator.storage?.getDirectory &&
      typeof FileSystemFileHandle !== 'undefined' &&
      typeof FileSystemFileHandle.prototype.createWritable === 'function'
    )
  } catch {
    return false
  }
}

async function idbOpen(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'))
  })
}

async function idbPut(key: string, value: Uint8Array): Promise<void> {
  const db = await idbOpen()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      tx.objectStore(IDB_STORE).put(value.slice(), key)
      tx.oncomplete = () => resolve()
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'))
    })
  } finally {
    db.close()
  }
}

async function idbGet(key: string): Promise<Uint8Array | null> {
  const db = await idbOpen()
  try {
    return await new Promise<Uint8Array | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly')
      const req = tx.objectStore(IDB_STORE).get(key)
      req.onsuccess = () => resolve((req.result as Uint8Array) ?? null)
      req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'))
    })
  } finally {
    db.close()
  }
}

async function opfsWrite(bytes: Uint8Array): Promise<void> {
  const root = await navigator.storage.getDirectory()
  const handle = await root.getFileHandle(DB_FILE, { create: true })
  const writable = await handle.createWritable()
  try {
    await writable.write(new Uint8Array(bytes))
    await writable.close()
  } catch (error) {
    await writable.abort().catch(() => undefined)
    throw error
  }
}

async function opfsRead(): Promise<Uint8Array | null> {
  const root = await navigator.storage.getDirectory()
  const handle = await root.getFileHandle(DB_FILE)
  const file = await handle.getFile()
  return new Uint8Array(await file.arrayBuffer())
}

async function opfsDelete(): Promise<void> {
  const root = await navigator.storage.getDirectory()
  try {
    await root.removeEntry(DB_FILE)
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== 'NotFoundError') throw error
  }
}

// ---- The driver seam --------------------------------------------------------

interface EngineDriver {
  /** Execute a mutating statement. */
  run(sql: string, params?: unknown[]): Promise<void>
  /** Execute without marking dirty (bulk import paths — wasm only cares). */
  runNoSave(sql: string, params?: unknown[]): Promise<void>
  /** Apply a set of mutations atomically. */
  batch(statements: SqlBatchStatement[]): Promise<void>
  /** SELECT → row objects. */
  all(sql: string, params?: unknown[]): Promise<Record<string, unknown>[]>
  /** Single scalar value. */
  scalar(sql: string, params?: unknown[]): Promise<unknown>
  /** Multi-statement DDL / scripts. */
  exec(sql: string): Promise<void>
  /** Snapshot bytes (raw SQLite image on wasm, JSON envelope on native). */
  exportSnapshot(): Promise<Uint8Array>
  /** Swap/replace the database with a snapshot. */
  importSnapshot(bytes: Uint8Array): Promise<void>
  /** Byte length of the current database image (storage meters). */
  byteLength(): Promise<number>
  /** Whether mutations need an explicit persistence flush. */
  readonly needsFlush: boolean
  flush(): Promise<void>
  close(): Promise<void>
  deletePersisted(): Promise<void>
}

// ---- WASM driver ------------------------------------------------------------

class WasmDriver implements EngineDriver {
  readonly needsFlush = true
  private db: SqlJsDatabase | null = null
  private sql: SqlJsModule | null = null
  private readonly pending = new SnapshotFlush()
  private baseline: (string | null)[] = []
  private location: BrowserPersistence = 'indexeddb'

  get canPersist(): boolean {
    return Boolean(navigator.locks && globalThis.crypto?.subtle &&
      (this.location === 'opfs' ? opfsAvailable() : typeof indexedDB !== 'undefined'))
  }

  private requireWritable(): void {
    if (!this.canPersist) throw new Error('Local database is read-only in this browser')
  }

  constructor(
    private readonly onDirtyChange: (dirty: boolean) => void,
    private readonly onSaved: (persistence: 'opfs' | 'indexeddb') => void
  ) {}

  async init(): Promise<'opfs' | 'indexeddb'> {
    await loadScriptOnce(assetUrl('/sql-wasm.js'))
    if (!window.initSqlJs) {
      throw new Error('SQLite engine did not initialise')
    }
    const SQL = await window.initSqlJs({
      locateFile: (file: string) =>
        file.endsWith('.wasm') ? assetUrl('/sql-wasm.wasm') : assetUrl(`/${file}`),
    })
    this.sql = SQL

    const images = await readBrowserImages()
    // Validate every existing copy before enabling writes. An unreadable newer
    // copy must not be displaced by an older readable fallback.
    const decoded = images.map((bytes) => {
      if (!bytes) return null
      const image = unpackBrowserSnapshot(bytes)
      if (!image) throw new Error('A saved database copy is unreadable; no files changed')
      let check: SqlJsDatabase | undefined
      try {
        check = new SQL.Database(image.bytes)
        check.run('SELECT COUNT(*) FROM sqlite_master')
      } finally {
        check?.close()
      }
      return image
    })
    if (decoded[0] && decoded[1] && decoded.some((image) => image && image.generation > 0)) {
      throw new Error('Conflicting database snapshots require recovery; no files changed')
    }
    // Retain the old reader's OPFS-first behavior for two raw legacy copies.
    // Once a location has data, never write to a different backend on failure.
    this.location = decoded[0] ? 'opfs' : decoded[1] ? 'indexeddb' :
      opfsAvailable() ? 'opfs' : 'indexeddb'
    if (this.canPersist) this.baseline = await fingerprints(images)
    const image = decoded[this.location === 'opfs' ? 0 : 1]
    this.db = new SQL.Database(image?.bytes)
    this.db.run('PRAGMA foreign_keys = ON;')
    return this.location
  }

  private assertDb(): SqlJsDatabase {
    if (!this.db) throw new Error('Engine not initialised')
    return this.db
  }

  async run(sql: string, params?: unknown[]): Promise<void> {
    this.requireWritable()
    this.assertDb().run(sql, params)
    this.pending.markChanged()
    this.onDirtyChange(true)
  }

  async runNoSave(sql: string, params?: unknown[]): Promise<void> {
    this.requireWritable()
    this.assertDb().run(sql, params)
    this.pending.markChanged()
  }

  async batch(statements: SqlBatchStatement[]): Promise<void> {
    this.requireWritable()
    if (!statements.length) return
    const db = this.assertDb()
    db.run('BEGIN')
    try {
      for (const { sql, params } of statements) db.run(sql, params)
      db.run('COMMIT')
    } catch (error) {
      db.run('ROLLBACK')
      throw error
    }
    this.pending.markChanged()
    this.onDirtyChange(true)
  }

  async all(
    sql: string,
    params?: unknown[]
  ): Promise<Record<string, unknown>[]> {
    const results = this.assertDb().exec(sql, params)
    if (results.length === 0) return []
    const { columns, values } = results[0]
    return values.map((row) => {
      const obj: Record<string, unknown> = {}
      columns.forEach((c, i) => (obj[c] = row[i]))
      return obj
    })
  }

  async scalar(sql: string, params?: unknown[]): Promise<unknown> {
    const results = this.assertDb().exec(sql, params)
    return results[0]?.values[0]?.[0] ?? null
  }

  async exec(sql: string): Promise<void> {
    this.requireWritable()
    this.assertDb().run(sql)
    this.pending.markChanged()
    this.onDirtyChange(true)
  }

  private exportImage(): Uint8Array {
    const db = this.assertDb()
    const bytes = db.export()
    // sql.js reopens its connection during export; connection-level PRAGMAs reset.
    db.run('PRAGMA foreign_keys = ON;')
    return bytes
  }

  async exportSnapshot(): Promise<Uint8Array> {
    return this.exportImage()
  }

  async importSnapshot(bytes: Uint8Array): Promise<void> {
    this.requireWritable()
    if (!this.sql) throw new Error('Engine not initialised')
    let next: SqlJsDatabase
    try {
      next = new this.sql.Database(bytes)
      next.run('SELECT COUNT(*) FROM sqlite_master')
    } catch {
      throw new Error('Not a valid database snapshot')
    }
    this.db?.close()
    this.db = next
    this.db.run('PRAGMA foreign_keys = ON;')
    this.pending.markChanged()
    this.onDirtyChange(true)
  }

  async byteLength(): Promise<number> {
    try {
      return this.db ? this.exportImage().length : 0
    } catch {
      return 0
    }
  }

  /** Flush the newest image, including mutations made during an async write. */
  async flush(): Promise<void> {
    if (!this.db) return
    await this.pending.flush(() => withBrowserWriteLock(async () => {
      const current = await fingerprints(await readBrowserImages())
      if (current.some((value, index) => value !== this.baseline[index])) {
        throw new Error('Saved database changed in another tab. Export unsaved changes before reloading.')
      }
      const bytes = this.exportImage()
      const [fingerprint] = await fingerprints([bytes, null])
      const index = this.location === 'opfs' ? 0 : 1
      if (fingerprint === this.baseline[index]) return
      // The old reader expects a raw SQLite image at both legacy locations.
      if (this.location === 'opfs') await opfsWrite(bytes)
      else await idbPut(DB_FILE, bytes)
      this.baseline[index] = fingerprint
      this.onSaved(this.location)
    }))
    this.onDirtyChange(this.pending.isDirty())
  }

  async close(): Promise<void> {
    await this.flush()
    this.db?.close()
    this.db = null
  }

  async abandon(): Promise<void> {
    await this.pending.discard()
    this.db?.close()
    this.db = null
  }

  async deletePersisted(): Promise<void> {
    this.requireWritable()
    // No in-flight save may recreate a file after it is removed.
    await this.abandon()
    await withBrowserWriteLock(async () => {
      if (typeof navigator.storage?.getDirectory === 'function') await opfsDelete()
      if (typeof indexedDB !== 'undefined') {
        const db = await idbOpen()
        try {
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, 'readwrite')
            tx.objectStore(IDB_STORE).delete(DB_FILE)
            tx.oncomplete = () => resolve()
            tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('IndexedDB removal failed'))
          })
        } finally {
          db.close()
        }
      }
    })
  }

}

// ---- The engine facade ------------------------------------------------------

export class LocalEngine {
  private driver: EngineDriver | null = null
  private wasm: WasmDriver | null = null
  private persistence: PersistenceKind | null = null
  private readyPromise: Promise<void> | null = null
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private lastSavedAt: string | null = null

  /** Init (idempotent). Picks the driver, restores the file, migrates. */
  ready(): Promise<void> {
    if (!this.readyPromise) {
      this.readyPromise = this.init().catch((err) => {
        // Allow a later retry after a failure
        this.readyPromise = null
        throw err
      })
    }
    return this.readyPromise
  }

  private async init(): Promise<void> {
    // Idea #22 — inside the APK the device SQLite takes over.
    if (nativeAvailable()) {
      const native = new NativeDriver(DB_FILE)
      await native.open()
      this.driver = native
      this.persistence = 'native'
      await this.migrate()
      return
    }

    const wasm = new WasmDriver(
      (dirty) => {
        if (dirty && !this.saveTimer) {
          this.saveTimer = setTimeout(() => {
            this.saveTimer = null
            this.flushInBackground()
          }, 600)
        }
      },
      (persistence) => {
        this.persistence = persistence
        this.lastSavedAt = new Date().toISOString()
      }
    )
    this.persistence = await wasm.init()
    this.wasm = wasm
    this.driver = wasm
    try {
      const hasMeta = await wasm.scalar("SELECT 1 FROM sqlite_master WHERE type='table' AND name='_meta'")
      const version = hasMeta ? await wasm.scalar("SELECT value FROM _meta WHERE key='schema_version'") : null
      // Already-current archives open without any write, including on browsers
      // that can read the saved data but lack a shared write lock.
      if (Number(version) !== SCHEMA_VERSION) await this.migrate()
    } catch (error) {
      await wasm.abandon()
      this.driver = null
      this.wasm = null
      this.persistence = null
      throw error
    }
  }

  /** Apply the schema; bump-safe for future versions. */
  private async migrate(restoring = false): Promise<void> {
    const driver = this.driver
    if (!driver) throw new Error('Engine not initialised')
    await driver.exec(SCHEMA_SQL)
    const row = await driver.scalar(
      "SELECT value FROM _meta WHERE key = 'schema_version'"
    )
    const current = row as string | null
    if (driver.needsFlush && (restoring || current == null)) {
      // Keep raw SQLite rollback-compatible, but give each freshly created or
      // restored image a unique identity so old tabs cannot pass the fence.
      await driver.run(
        "INSERT OR REPLACE INTO _meta (key, value) VALUES ('browser_snapshot_identity', ?)",
        [crypto.randomUUID()]
      )
    }
    if (current == null) {
      await driver.run(
        "INSERT INTO _meta (key, value) VALUES ('schema_version', ?)",
        [String(SCHEMA_VERSION)]
      )
      await this.flush()
    }
    // v1.12: additive performance indexes. No data is modified or removed.
    if (current != null && Number(current) < 2) {
      const { SCHEMA_V2_SQL } = await import('./schema')
      await driver.exec(SCHEMA_V2_SQL)
      await driver.run(
        "UPDATE _meta SET value = ? WHERE key = 'schema_version'",
        [String(SCHEMA_VERSION)],
      )
      await this.flush()
    }
    await this.flush()
  }

  /** Fail before staging writes to another store if the browser archive is read-only. */
  assertWritable(): void {
    this.assertDriver()
    if (this.wasm && !this.wasm.canPersist) throw new Error('Local database is read-only in this browser')
  }

  isReady(): boolean {
    return this.driver !== null
  }

  /** 'native' inside the APK shell; 'opfs'/'indexeddb' for the WASM driver. */
  getPersistence(): PersistenceKind | null {
    return this.persistence
  }

  getLastSavedAt(): string | null {
    return this.lastSavedAt
  }

  // ---- Query helpers -------------------------------------------------------

  private assertDriver(): EngineDriver {
    if (!this.driver) throw new Error('Local database is not ready yet')
    return this.driver
  }

  /** Run a mutating statement and schedule an autosave. */
  async run(sql: string, params?: unknown[]): Promise<void> {
    await this.assertDriver().run(sql, params)
  }

  /** Run statements without waiting for autosave (bulk import paths). */
  async runNoSave(sql: string, params?: unknown[]): Promise<void> {
    await this.assertDriver().runNoSave(sql, params)
  }

  /** Apply a batch of bound-value statements atomically. */
  async batch(statements: SqlBatchStatement[]): Promise<void> {
    await this.assertDriver().batch(statements)
  }

  /** SELECT returning rows as plain objects. */
  async all(
    sql: string,
    params?: unknown[]
  ): Promise<Record<string, unknown>[]> {
    return this.assertDriver().all(sql, params)
  }

  /** SELECT returning the first row or null. */
  async first(
    sql: string,
    params?: unknown[]
  ): Promise<Record<string, unknown> | null> {
    const rows = await this.all(sql, params)
    return rows[0] ?? null
  }

  async scalar(sql: string, params?: unknown[]): Promise<unknown> {
    return this.assertDriver().scalar(sql, params)
  }

  // ---- Persistence -----------------------------------------------------------

  /** Persist now (native drivers persist write-through; wasm exports+writes). */
  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    if (this.wasm) await this.wasm.flush()
    // Native driver: write-through, nothing to do.
  }

  /** Fresh empty database (used by wipe). */
  async reset(): Promise<void> {
    await this.ready()
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    const driver = this.assertDriver()
    this.assertWritable()
    this.driver = null // Block mutations while closing/deleting/initializing.
    this.wasm = null
    this.readyPromise = null
    const restarting = (async () => {
      try {
        await driver.deletePersisted()
      } catch (failure) {
        // Re-open still-available data, but don't report the wipe as a success.
        await this.init().catch(() => undefined)
        throw failure
      }
      await this.init()
    })()
    this.readyPromise = restarting.catch((error) => {
      this.readyPromise = null
      throw error
    })
    await this.readyPromise
  }

  /** Snapshot bytes (rolling snapshots / backups). */
  async exportDb(): Promise<Uint8Array> {
    return this.assertDriver().exportSnapshot()
  }

  /**
   * Swap the live database for the given image (rolling snapshot restore,
   * idea #14). The image is validated by the driver BEFORE the swap so a
   * corrupt snapshot never destroys the live database. The restored image
   * is persisted immediately.
   */
  async restoreFromBytes(bytes: Uint8Array): Promise<void> {
    await this.ready()
    const driver = this.assertDriver()
    await driver.importSnapshot(bytes)
    // Idempotent schema guard (older snapshots migrate forward) + persist.
    await this.migrate(true)
  }

  private flushInBackground(): void {
    void this.flush().catch((error: unknown) => {
      // A debounced mutation can otherwise appear saved when its write was
      // refused. Keep strict behavior for explicit callers, and dedupe notices.
      const message = error instanceof Error && error.message.startsWith('Saved database changed in another tab')
        ? error.message
        : 'Local changes were not saved. Keep this tab open and export a backup before reloading.'
      void import('sonner').then(({ toast }) => {
        toast.error(message, { id: 'wa-device-persistence', duration: 15000 })
      }).catch(() => console.warn(message))
    })
  }

  /** Register page-level flush hooks (call once after first ready()). */
  installLifecycleHooks(): void {
    if (typeof window === 'undefined') return
    // Native persists write-through; only the WASM driver needs flushes.
    window.addEventListener('pagehide', () => this.flushInBackground())
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.flushInBackground()
    })
  }

  async dbBytes(): Promise<number> {
    if (!this.driver) return 0
    return this.driver.byteLength()
  }
}

/** Module-level singleton (client side only). */
let engine: LocalEngine | null = null

export function getEngine(): LocalEngine {
  if (!engine) engine = new LocalEngine()
  return engine
}
