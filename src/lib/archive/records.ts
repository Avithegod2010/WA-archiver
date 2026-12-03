/**
 * Archive metadata records — import timeline, merge operations and preserved
 * original exports.
 *
 * Storage is intentionally localStorage-backed (with an injectable interface
 * for tests). That keeps the layer transport-agnostic: it behaves identically
 * in server mode and on-device mode, needs no schema migration, and cannot
 * silently modify an archived original. Records are capped so a long-lived
 * archive cannot exhaust browser storage.
 */

import type {
  ArchiveHistory,
  ArchiveWarning,
  BackupVerification,
  DetectedTimestampFormat,
  ImportKind,
  ImportRecord,
  MergeRecord,
  OriginalExportRecord,
} from './types'

export const ARCHIVE_HISTORY_KEY = 'wa-viewer:archive-history:v1'
const MAX_IMPORTS = 250
const MAX_MERGES = 250
const MAX_ORIGINALS = 30
const MAX_ORIGINAL_TEXT = 2_000_000
const TOTAL_TEXT_BUDGET = 12_000_000

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface SaveResult {
  ok: boolean
  reason?: 'unavailable' | 'quota' | 'invalid'
}

export function browserStorage(): StorageLike | null {
  try {
    if (typeof localStorage === 'undefined') return null
    // Probe: private modes can expose a Storage object that throws on write.
    const probe = '__wa_archive_probe__'
    localStorage.setItem(probe, '1')
    localStorage.removeItem(probe)
    return localStorage
  } catch {
    return null
  }
}

export function emptyHistory(): ArchiveHistory {
  return {
    schema: 1,
    imports: [],
    merges: [],
    originals: [],
    lastVerifiedBackup: null,
    backupVerifications: [],
  }
}

function makeId(prefix: string): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  try {
    if (cryptoObj?.randomUUID) return `${prefix}-${cryptoObj.randomUUID()}`
  } catch {
    // Fall through to the timestamp fallback.
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asWarnings(value: unknown): ArchiveWarning[] {
  if (!Array.isArray(value)) return []
  return value
    .filter(isRecord)
    .slice(0, 200)
    .map((w) => ({
      code: typeof w.code === 'string' ? w.code : 'unknown',
      message: typeof w.message === 'string' ? w.message : String(w.message ?? ''),
      line: typeof w.line === 'number' ? w.line : undefined,
      detail: typeof w.detail === 'string' ? w.detail : undefined,
    }))
}

/** Parse persisted history defensively — never let one bad row break the UI. */
export function normalizeHistory(value: unknown): ArchiveHistory {
  const base = emptyHistory()
  if (!isRecord(value) || value.schema !== 1) return base
  const readArray = (key: 'imports' | 'merges' | 'originals') =>
    Array.isArray(value[key]) ? value[key] : []

  base.imports = readArray('imports')
    .filter(isRecord)
    .slice(-MAX_IMPORTS)
    .map((r) => ({
      id: String(r.id ?? makeId('imp')),
      at: String(r.at ?? new Date(0).toISOString()),
      kind: (['new', 'merge', 'reimport', 'reparse'].includes(String(r.kind))
        ? r.kind
        : 'new') as ImportKind,
      fileName: String(r.fileName ?? ''),
      title: String(r.title ?? ''),
      chatId: String(r.chatId ?? ''),
      parserVersion: String(r.parserVersion ?? 'unknown'),
      messagesAdded: Number(r.messagesAdded ?? 0),
      duplicatesSkipped: Number(r.duplicatesSkipped ?? 0),
      attachmentsAdded: Number(r.attachmentsAdded ?? 0),
      missingAttachments: Number(r.missingAttachments ?? 0),
      warnings: asWarnings(r.warnings),
      dateFormat: isRecord(r.dateFormat)
        ? (r.dateFormat as unknown as DetectedTimestampFormat)
        : null,
      originalId: typeof r.originalId === 'string' ? r.originalId : null,
      addedMessageIds: Array.isArray(r.addedMessageIds)
        ? r.addedMessageIds.map(String)
        : [],
      preMergeMessageIds: Array.isArray(r.preMergeMessageIds)
        ? r.preMergeMessageIds.map(String)
        : undefined,
      checksum: typeof r.checksum === 'string' ? r.checksum : null,
      status: r.status === 'partial' || r.status === 'rolled-back' ? r.status : 'complete',
    }))

  base.merges = readArray('merges')
    .filter(isRecord)
    .slice(-MAX_MERGES)
    .map((r) => ({
      id: String(r.id ?? makeId('mrg')),
      at: String(r.at ?? new Date(0).toISOString()),
      source: String(r.source ?? ''),
      targetChatId: String(r.targetChatId ?? ''),
      targetTitle: String(r.targetTitle ?? ''),
      added: Number(r.added ?? 0),
      duplicatesSkipped: Number(r.duplicatesSkipped ?? 0),
      conflicts: Number(r.conflicts ?? 0),
      addedMessageIds: Array.isArray(r.addedMessageIds) ? r.addedMessageIds.map(String) : [],
      preMergeMessageIds: Array.isArray(r.preMergeMessageIds)
        ? r.preMergeMessageIds.map(String)
        : [],
      undoneAt: typeof r.undoneAt === 'string' ? r.undoneAt : undefined,
    }))

  let textUsed = 0
  base.originals = readArray('originals')
    .filter(isRecord)
    .slice(-MAX_ORIGINALS)
    .flatMap((r) => {
      const raw = typeof r.sourceText === 'string' ? r.sourceText : ''
      // Never silently truncate an "original" — skip records that exceed the
      // budget instead of presenting a modified file as byte-for-byte.
      if (raw.length > MAX_ORIGINAL_TEXT || textUsed + raw.length > TOTAL_TEXT_BUDGET) {
        return []
      }
      textUsed += raw.length
      return [{
        id: String(r.id ?? makeId('org')),
        at: String(r.at ?? new Date(0).toISOString()),
        fileName: String(r.fileName ?? ''),
        checksum: String(r.checksum ?? ''),
        bytes: raw.length,
        parserVersion: String(r.parserVersion ?? 'unknown'),
        sourceText: raw,
        unparsedLines: Array.isArray(r.unparsedLines) ? r.unparsedLines.map(String) : [],
        reparseCount: Number(r.reparseCount ?? 0),
        chatId: typeof r.chatId === 'string' ? r.chatId : null,
      }]
    })

  base.lastVerifiedBackup =
    typeof value.lastVerifiedBackup === 'string' ? value.lastVerifiedBackup : null
  base.backupVerifications = Array.isArray(value.backupVerifications)
    ? value.backupVerifications.filter(isRecord).slice(-50).map((v) => v as unknown as BackupVerification)
    : []
  return base
}

export function loadArchiveHistory(storage: StorageLike | null = browserStorage()): ArchiveHistory {
  if (!storage) return emptyHistory()
  try {
    const raw = storage.getItem(ARCHIVE_HISTORY_KEY)
    return raw ? normalizeHistory(JSON.parse(raw)) : emptyHistory()
  } catch {
    return emptyHistory()
  }
}

export function saveArchiveHistory(
  history: ArchiveHistory,
  storage: StorageLike | null = browserStorage(),
): SaveResult {
  if (!storage) return { ok: false, reason: 'unavailable' }
  try {
    storage.setItem(ARCHIVE_HISTORY_KEY, JSON.stringify(normalizeHistory(history)))
    return { ok: true }
  } catch (err) {
    const name = err instanceof Error ? err.name : ''
    return { ok: false, reason: name.includes('Quota') ? 'quota' : 'invalid' }
  }
}

export interface RecordImportInput {
  kind: ImportKind
  fileName: string
  title: string
  chatId: string
  parserVersion: string
  messagesAdded: number
  duplicatesSkipped: number
  attachmentsAdded: number
  missingAttachments: number
  warnings?: ArchiveWarning[]
  dateFormat?: DetectedTimestampFormat | null
  addedMessageIds?: string[]
  preMergeMessageIds?: string[]
  checksum?: string | null
  status?: ImportRecord['status']
  originalId?: string | null
  storage?: StorageLike | null
}

export function recordImport(input: RecordImportInput): ImportRecord {
  const history = loadArchiveHistory(input.storage)
  const record: ImportRecord = {
    id: makeId('imp'),
    at: new Date().toISOString(),
    kind: input.kind,
    fileName: input.fileName,
    title: input.title,
    chatId: input.chatId,
    parserVersion: input.parserVersion,
    messagesAdded: Math.max(0, input.messagesAdded | 0),
    duplicatesSkipped: Math.max(0, input.duplicatesSkipped | 0),
    attachmentsAdded: Math.max(0, input.attachmentsAdded | 0),
    missingAttachments: Math.max(0, input.missingAttachments | 0),
    warnings: asWarnings(input.warnings),
    dateFormat: input.dateFormat ?? null,
    originalId: input.originalId ?? null,
    addedMessageIds: (input.addedMessageIds ?? []).map(String),
    preMergeMessageIds: input.preMergeMessageIds?.map(String).slice(-5000),
    checksum: input.checksum ?? null,
    status: input.status ?? 'complete',
  }
  history.imports.push(record)
  history.imports = history.imports.slice(-MAX_IMPORTS)
  const saved = saveArchiveHistory(history, input.storage)
  if (!saved.ok) {
    record.warnings.push({
      code: 'history.save-failed',
      message: `Import history could not be saved (${saved.reason ?? 'unknown'}). Undo may be unavailable.`,
    })
    console.warn('[archive] import history could not be saved:', saved.reason)
  }
  return record
}

export interface RecordMergeInput {
  source: string
  targetChatId: string
  targetTitle: string
  added: number
  duplicatesSkipped: number
  conflicts?: number
  addedMessageIds?: string[]
  preMergeMessageIds?: string[]
  storage?: StorageLike | null
}

export function recordMerge(input: RecordMergeInput): MergeRecord {
  const history = loadArchiveHistory(input.storage)
  const record: MergeRecord = {
    id: makeId('mrg'),
    at: new Date().toISOString(),
    source: input.source,
    targetChatId: input.targetChatId,
    targetTitle: input.targetTitle,
    added: Math.max(0, input.added | 0),
    duplicatesSkipped: Math.max(0, input.duplicatesSkipped | 0),
    conflicts: Math.max(0, input.conflicts ?? 0),
    addedMessageIds: (input.addedMessageIds ?? []).map(String),
    preMergeMessageIds: (input.preMergeMessageIds ?? []).map(String),
  }
  history.merges.push(record)
  history.merges = history.merges.slice(-MAX_MERGES)
  const saved = saveArchiveHistory(history, input.storage)
  if (!saved.ok) console.warn('[archive] merge history could not be saved:', saved.reason)
  return record
}

export interface PreserveOriginalInput {
  fileName: string
  sourceText: string
  checksum: string
  parserVersion: string
  unparsedLines?: string[]
  chatId?: string | null
  storage?: StorageLike | null
}

/**
 * Preserve an original export byte-for-byte (as text). Returns null when the
 * store is unavailable or the text exceeds the per-original cap — callers must
 * surface that failure rather than pretending the source was saved.
 */
export function preserveOriginal(input: PreserveOriginalInput): OriginalExportRecord | null {
  const history = loadArchiveHistory(input.storage)
  if (input.sourceText.length > MAX_ORIGINAL_TEXT) return null
  const existingBytes = history.originals.reduce((n, o) => n + o.sourceText.length, 0)
  if (existingBytes + input.sourceText.length > TOTAL_TEXT_BUDGET) return null

  const record: OriginalExportRecord = {
    id: makeId('org'),
    at: new Date().toISOString(),
    fileName: input.fileName,
    checksum: input.checksum,
    bytes: input.sourceText.length,
    parserVersion: input.parserVersion,
    sourceText: input.sourceText,
    unparsedLines: (input.unparsedLines ?? []).map(String),
    reparseCount: 0,
    chatId: input.chatId ?? null,
  }
  history.originals.push(record)
  history.originals = history.originals.slice(-MAX_ORIGINALS)
  const saved = saveArchiveHistory(history, input.storage)
  return saved.ok ? record : null
}

export function getOriginal(
  id: string,
  storage: StorageLike | null = browserStorage(),
): OriginalExportRecord | null {
  return loadArchiveHistory(storage).originals.find((o) => o.id === id) ?? null
}

/** Return the untouched source and increment the reparse counter. */
export function reparseOriginal(
  id: string,
  storage: StorageLike | null = browserStorage(),
): { record: OriginalExportRecord; sourceText: string } | null {
  const history = loadArchiveHistory(storage)
  const record = history.originals.find((o) => o.id === id)
  if (!record) return null
  record.reparseCount += 1
  saveArchiveHistory(history, storage)
  return { record, sourceText: record.sourceText }
}

export interface UndoResult {
  ok: boolean
  deleted: number
  failed: number
  reason?: 'missing' | 'already-undone'
}

/**
 * Undo a merge by deleting exactly the message IDs it created. The original
 * source data and pre-merge rows are never touched.
 */
export async function undoMerge(
  mergeId: string,
  deleteMessage: (id: string) => Promise<void>,
  storage: StorageLike | null = browserStorage(),
): Promise<UndoResult> {
  const history = loadArchiveHistory(storage)
  const merge = history.merges.find((m) => m.id === mergeId)
  if (!merge) return { ok: false, deleted: 0, failed: 0, reason: 'missing' }
  if (merge.undoneAt) return { ok: false, deleted: 0, failed: 0, reason: 'already-undone' }

  let deleted = 0
  const failedIds: string[] = []
  for (const id of merge.addedMessageIds) {
    try {
      await deleteMessage(id)
      deleted += 1
    } catch {
      failedIds.push(id)
    }
  }
  // A partial undo stays retryable: only the still-present ids are retained,
  // and undoneAt is set only when every recorded message was removed.
  const failed = failedIds.length
  if (failed === 0) merge.undoneAt = new Date().toISOString()
  else merge.addedMessageIds = failedIds

  const importRecord = history.imports.find(
    (r) =>
      r.chatId === merge.targetChatId &&
      r.kind === 'merge' &&
      r.addedMessageIds.some((id) => merge.addedMessageIds.includes(id)),
  )
  if (importRecord && failed === 0) importRecord.status = 'rolled-back'
  saveArchiveHistory(history, storage)
  return { ok: failed === 0, deleted, failed }
}

export function recordBackupVerification(
  verification: BackupVerification,
  storage: StorageLike | null = browserStorage(),
): void {
  const history = loadArchiveHistory(storage)
  history.backupVerifications.push(verification)
  history.backupVerifications = history.backupVerifications.slice(-50)
  if (verification.ok) history.lastVerifiedBackup = new Date().toISOString()
  saveArchiveHistory(history, storage)
}

export function clearArchiveHistory(storage: StorageLike | null = browserStorage()): void {
  storage?.removeItem(ARCHIVE_HISTORY_KEY)
}

/** SHA-256 hex of a string, with a deterministic fallback where WebCrypto is absent. */
export async function sha256Text(text: string): Promise<string> {
  const cryptoObj = (globalThis as { crypto?: { subtle?: { digest(algorithm: string, data: ArrayBuffer): Promise<ArrayBuffer> } } }).crypto
  if (cryptoObj?.subtle) {
    try {
      const bytes = new TextEncoder().encode(text)
      const digest = await cryptoObj.subtle.digest('SHA-256', bytes.buffer as ArrayBuffer)
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
    } catch {
      // Fall through to the pure fallback.
    }
  }
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0
  }
  return `fnv:${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
}

/**
 * Read the transcript text out of a .txt or .zip export for preservation.
 * Only the transcript is stored — media bytes stay in the ordinary media
 * store and the original archive is never rewritten.
 */
export async function extractSourceText(file: File): Promise<{ text: string; fileName: string } | null> {
  try {
    if (/\.txt$/i.test(file.name)) {
      return { text: await file.text(), fileName: file.name }
    }
    if (/\.zip$/i.test(file.name)) {
      const JSZip = (await import('jszip')).default
      const zip = await JSZip.loadAsync(await file.arrayBuffer())
      const entries = Object.values(zip.files).filter(
        (entry) => !entry.dir && /\.txt$/i.test(entry.name) && !/__MACOSX|\.DS_Store/.test(entry.name),
      )
      const entry =
        entries.find((e) => /whatsapp chat/i.test(e.name.split('/').pop() ?? '')) ??
        entries.find((e) => /_chat\.txt$/i.test(e.name)) ??
        entries[0]
      if (!entry) return null
      return { text: await entry.async('string'), fileName: entry.name.split('/').pop() ?? entry.name }
    }
  } catch {
    return null
  }
  return null
}
