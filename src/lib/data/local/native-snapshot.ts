/** Capacitor SQLite 8.1 full JSON export envelope for local snapshots. */
export const NATIVE_SNAPSHOT_MAGIC = 'WABJ1:'

export interface SqlBatchStatement {
  sql: string
  params?: unknown[]
}

// In dependency order. Schema and SQL come only from the running app.
export const APP_SNAPSHOT_TABLES = ['_meta', 'AppSetting', 'Chat', 'Message', 'ScheduledMessage'] as const

type TableName = (typeof APP_SNAPSHOT_TABLES)[number]
type SqlValue = string | number | null

interface SnapshotTable {
  name: TableName
  columns: string[]
  values: SqlValue[][]
}

export function nativeRows(rows: unknown): Record<string, unknown>[] {
  if (!Array.isArray(rows)) throw new Error('Missing native SQLite result rows')
  return rows.map((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error('Invalid native SQLite result row')
    }
    return row as Record<string, unknown>
  })
}

function parseExport(value: unknown, expectedDatabase: string): SnapshotTable[] {
  const snapshot = value as { database?: unknown; mode?: unknown; encrypted?: unknown; tables?: unknown }
  if (!snapshot || snapshot.database !== expectedDatabase || snapshot.mode !== 'full' ||
      snapshot.encrypted !== false || !Array.isArray(snapshot.tables)) {
    throw new Error('Not a valid native database snapshot')
  }
  const tables: SnapshotTable[] = []
  for (const table of snapshot.tables) {
    if (!table || !APP_SNAPSHOT_TABLES.includes(table.name) ||
        tables.some((entry) => entry.name === table.name) || !Array.isArray(table.schema)) {
      throw new Error('Unexpected table in native database snapshot')
    }
    const columns: string[] = []
    for (const field of table.schema) {
      // The plugin schema may include constraints as well as positional columns.
      if (typeof field?.column !== 'string') continue
      const column = field.column.replace(/^"(.*)"$/, '$1')
      if (columns.includes(column)) throw new Error('Duplicate snapshot column')
      columns.push(column)
    }
    const values = table.values
    if (columns.length === 0 || !Array.isArray(values) || values.some(
      (row: unknown) => !Array.isArray(row) || row.length !== columns.length || row.some(
        (cell: unknown) => cell !== null && typeof cell !== 'string' &&
          !(typeof cell === 'number' && Number.isFinite(cell))
      )
    )) throw new Error('Invalid native snapshot data')
    tables.push({ name: table.name, columns, values })
  }
  if (tables.length !== APP_SNAPSHOT_TABLES.length) {
    throw new Error('Incomplete native database snapshot')
  }
  return tables
}

export function encodeNativeSnapshot(value: unknown, database: string): Uint8Array {
  parseExport(value, database)
  // ASCII JSON is unchanged by both UTF-8 and the older single-byte readers.
  // Escape UTF-16 code units, including each half of an astral surrogate pair.
  const json = JSON.stringify(value).replace(/[^\x00-\x7f]/g, (char) =>
    '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'))
  return new TextEncoder().encode(NATIVE_SNAPSHOT_MAGIC + json)
}

export function decodeNativeSnapshot(bytes: Uint8Array, database: string): SnapshotTable[] {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (!text.startsWith(NATIVE_SNAPSHOT_MAGIC)) throw new Error()
    return parseExport(JSON.parse(text.slice(NATIVE_SNAPSHOT_MAGIC.length)), database)
  } catch {
    throw new Error('Not a valid native database snapshot')
  }
}

export function wipeAppTables(): SqlBatchStatement[] {
  return [...APP_SNAPSHOT_TABLES].reverse().map((table) => ({ sql: `DELETE FROM "${table}"` }))
}

/** Build one atomic replacement; never run SQL embedded in the snapshot. */
export function nativeRestoreStatements(
  tables: SnapshotTable[],
  schemas: ReadonlyMap<TableName, readonly string[]>
): SqlBatchStatement[] {
  const statements = wipeAppTables()
  for (const name of APP_SNAPSHOT_TABLES) {
    const table = tables.find((t) => t.name === name)!
    const known = schemas.get(name) ?? []
    if (known.length !== table.columns.length ||
        table.columns.some((column, idx) => known[idx] !== column)) {
      throw new Error('Native snapshot columns do not match the current app schema')
    }
    const columns = known.map((column) => '"' + column.replaceAll('"', '""') + '"').join(', ')
    const placeholders = known.map(() => '?').join(', ')
    const sql = `INSERT INTO "${name}" (${columns}) VALUES (${placeholders})`
    for (const params of table.values) statements.push({ sql, params })
  }
  return statements
}
