'use client'

/**
 * Idea #22 — Native SQLite driver for the Capacitor APK.
 *
 * When the app runs inside the Android shell, queries go through
 * @capacitor-community/sqlite (device SQLite, no WASM memory ceiling and no
 * OPFS serialization) instead of sql.js + OPFS. Browsers and the dev server
 * keep the sql.js + OPFS/IndexedDB engine (engine.ts) — this module is only
 * activated when `Capacitor.isNativePlatform()` is true.
 *
 */

import { Capacitor } from '@capacitor/core'
import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from '@capacitor-community/sqlite'
import {
  APP_SNAPSHOT_TABLES, decodeNativeSnapshot, encodeNativeSnapshot, nativeRestoreStatements,
  nativeRows, type SqlBatchStatement,
} from './native-snapshot'

export { NATIVE_SNAPSHOT_MAGIC } from './native-snapshot'

const conn = new SQLiteConnection(CapacitorSQLite)

/** True only inside the native (APK) shell with the plugin present. */
export function nativeAvailable(): boolean {
  try {
    return (
      Capacitor.isNativePlatform() &&
      Capacitor.isPluginAvailable('CapacitorSQLite')
    )
  } catch {
    return false
  }
}

export class NativeDriver {
  /** Write-through persistence — no explicit flush needed. */
  readonly needsFlush = false
  private db: SQLiteDBConnection | null = null
  private pending: Promise<unknown> = Promise.resolve()

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const operation = this.pending.then(fn)
    this.pending = operation.catch(() => undefined)
    return operation
  }

  private readonly fileName: string

  constructor(fileName: string) {
    this.fileName = fileName
  }

  get isOpen(): boolean {
    return this.db !== null
  }

  /** Open (idempotent) and set safe defaults. */
  async open(): Promise<void> {
    if (this.db) return
    // A failed native close can leave both plugin registries intact.
    // Reuse that handle instead of overwriting it when the engine retries.
    const registered = (await conn.isConnection(this.fileName, false)).result
    const connection = registered
      ? await conn.retrieveConnection(this.fileName, false)
      : await conn.createConnection(this.fileName, false, 'no-encryption', 1, false)
    try {
      if (!(await connection.isDBOpen()).result) await connection.open()
      await connection.execute('PRAGMA foreign_keys = ON;', false)
      this.db = connection
    } catch (error) {
      await conn.closeConnection(this.fileName, false).catch(() => undefined)
      throw error
    }
  }

  /** Mutating statement (INSERT/UPDATE/DELETE). */
  async run(sql: string, params?: unknown[]): Promise<void> {
    await this.exclusive(() => this.db!.run(sql, params ?? []))
  }

  /** Bulk-import alias — the plugin persists write-through either way. */
  async runNoSave(sql: string, params?: unknown[]): Promise<void> {
    await this.run(sql, params)
  }

  /** Multi-statement DDL / scripts. */
  async exec(sql: string): Promise<void> {
    await this.exclusive(() => this.db!.execute(sql, false))
  }

  /** Run the complete batch in one plugin-owned transaction. */
  async batch(statements: SqlBatchStatement[]): Promise<void> {
    await this.exclusive(() => this.executeBatch(statements))
  }

  private async executeBatch(statements: SqlBatchStatement[]): Promise<void> {
    if (!statements.length) return
    await this.db!.executeSet(
      statements.map(({ sql, params }) => ({ statement: sql, values: params ?? [] })),
      true
    )
  }

  async all(sql: string, params?: unknown[]): Promise<Record<string, unknown>[]> {
    return this.exclusive(() => this.queryRows(sql, params))
  }

  private async queryRows(sql: string, params?: unknown[]): Promise<Record<string, unknown>[]> {
    return nativeRows((await this.db!.query(sql, params ?? [])).values)
  }

  private async schemaFor(table: (typeof APP_SNAPSHOT_TABLES)[number]): Promise<string[]> {
    const info = await this.queryRows(`PRAGMA table_info("${table}")`)
    return info.map(({ name }) => {
      if (typeof name !== 'string') throw new Error('Invalid native SQLite column')
      return name
    })
  }

  /** Aggregate/scalar queries use the value under the plugin's column name. */
  async scalar(sql: string, params?: unknown[]): Promise<unknown> {
    const [first] = await this.all(sql, params)
    return first ? Object.values(first)[0] ?? null : null
  }

  /** Approximate database size from SQLite page counters. */
  async byteLength(): Promise<number> {
    try {
      const pages = (await this.scalar('PRAGMA page_count')) as number | null
      const size = (await this.scalar('PRAGMA page_size')) as number | null
      if (typeof pages === 'number' && typeof size === 'number') {
        return pages * size
      }
    } catch {
      /* fall through */
    }
    return 0
  }

  /** Native persists write-through — nothing to do. */
  async flush(): Promise<void> {}

  /**
   * Keep the pinned plugin's JSON envelope, but read actual keyed rows:
   * its Android exporter can coerce the literal string "null" to SQL NULL.
   */
  async exportSnapshot(): Promise<Uint8Array> {
    return this.exclusive(async () => {
      const db = this.db!
      await db.beginTransaction()
      try {
        const tables: Array<{ name: (typeof APP_SNAPSHOT_TABLES)[number]; schema: Array<{ column: string }>; values: unknown[][] }> = []
        for (const name of APP_SNAPSHOT_TABLES) {
          const columns = await this.schemaFor(name)
          const rows = await this.queryRows(`SELECT * FROM "${name}"`)
          tables.push({
            name,
            schema: columns.map((column) => ({ column })),
            values: rows.map((row) => columns.map((column) => {
              if (!Object.prototype.hasOwnProperty.call(row, column) || row[column] === undefined) {
                throw new Error('Incomplete native SQLite result row')
              }
              return row[column]
            })),
          })
        }
        const bytes = encodeNativeSnapshot({
          database: this.fileName, mode: 'full', version: 1, encrypted: false, tables,
        }, this.fileName)
        await db.commitTransaction()
        return bytes
      } catch (error) {
        await db.rollbackTransaction().catch(() => undefined)
        throw error
      }
    })
  }

  /** Validate first and replace app records in a single transaction. */
  async importSnapshot(bytes: Uint8Array): Promise<void> {
    const tables = decodeNativeSnapshot(bytes, this.fileName)
    await this.exclusive(async () => {
      const schemas = new Map<((typeof APP_SNAPSHOT_TABLES)[number]), string[]>()
      for (const table of APP_SNAPSHOT_TABLES) schemas.set(table, await this.schemaFor(table))
      await this.executeBatch(nativeRestoreStatements(tables, schemas))
    })
  }

  private async closeConnection(): Promise<void> {
    if (!this.db) return
    await conn.closeConnection(this.fileName, false)
    this.db = null
  }

  async close(): Promise<void> {
    await this.exclusive(() => this.closeConnection())
  }

  async deletePersisted(): Promise<void> {
    await this.exclusive(async () => {
      if (!this.db) throw new Error('Native database is not open')
      try {
        await this.db.delete()
      } catch (error) {
        // Android closes its handle before unlinking, but leaves the
        // connection registered even if unlinking fails. Release it before
        // LocalEngine reopens the retained file; preserve the deletion error.
        await this.closeConnection().catch(() => undefined)
        throw error
      }
      await this.closeConnection()
    })
  }
}
