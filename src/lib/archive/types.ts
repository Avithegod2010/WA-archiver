/**
 * Shared contracts for the v1.10 "archive engine".
 *
 * These types are intentionally dependency-free so they can be imported from
 * browser code, server route handlers, workers, and Bun tests alike.
 */

export type Confidence = 'high' | 'medium' | 'low'

export interface ArchiveWarning {
  /** Stable machine-readable code, e.g. `date.ambiguous`, `zip.encrypted`. */
  code: string
  /** Human-readable, localized-at-the-callsite description. */
  message: string
  /** 1-based source line where the issue was seen, when applicable. */
  line?: number
  /** Extra context (the offending text, truncated). */
  detail?: string
}

export interface DetectedTimestampFormat {
  order: 'dmy' | 'mdy' | 'ymd'
  separator: '/' | '.' | '-' | 'mixed' | 'unknown'
  clock: '24h' | '12h' | 'mixed' | 'unknown'
  hasSeconds: boolean
  yearFormat: 'yyyy' | 'yy' | 'missing' | 'mixed' | 'unknown'
  timezone: string | null
  locale: string | null
  ambiguousDates: number
  confidence: Confidence
  /** Short human-readable interpretation, e.g. `DD/MM/YYYY · 24h · local time`. */
  description: string
}

export interface TimestampParseOptions {
  /** `auto` (default) infers from the export; true/false force day-first. */
  dayFirst?: 'auto' | boolean
  /** Explicit pattern such as `DD/MM/YYYY`, `MM/DD/YYYY`, `YYYY-MM-DD`. */
  dateFormat?: string
  /** IANA timezone for interpreting wall-clock timestamps; null = device local. */
  timezone?: string | null
  /** Year used for yearless exports when no neighbour can supply one. */
  defaultYear?: number
  /** BCP-47 locale hint used for month/AM-PM words. */
  locale?: string
  /** Interpret timestamps as UTC regardless of timezone. */
  assumeUtc?: boolean
}

export interface ParsedTimestamp {
  date: Date
  /** The remainder of the line after the timestamp and sender separator. */
  rest: string
  /** The exact timestamp text that matched. */
  matched: string
  ambiguous: boolean
  yearInferred: boolean
}

export interface ArchiveParseOptions extends TimestampParseOptions {
  /** Keep lines that could not be parsed (default true). */
  preserveUnparsed?: boolean
}

/** A message-like object used by fingerprinting, independent of DB rows. */
export interface FingerprintMessage {
  ts: Date | string | number
  sender: string | null
  body: string
  type?: string
  mediaName?: string | null
  mediaPath?: string | null
  id?: string
  starred?: boolean
  edited?: boolean
}

export interface SenderAlias {
  alias: string
  canonical: string
}

export interface FingerprintOptions {
  /** Display-name aliases used to stabilize sender identity across renames. */
  aliases?: SenderAlias[]
  /** Include the normalized attachment filename in the fingerprint. */
  includeMedia?: boolean
  /** Fingerprint schema version; defaults to the current version. */
  version?: number
}

export interface MergeConflict {
  code: string
  message: string
  incoming: FingerprintMessage
  existing?: FingerprintMessage
  /** sha256 of attachment bytes when known. */
  mediaHash?: string
}

export interface MergePreview {
  incomingCount: number
  duplicateCount: number
  newCount: number
  conflictCount: number
  conflicts: MergeConflict[]
  /** Exact attachment matches by content hash (does not add new messages). */
  exactMediaDuplicates: number
  overlapStart: string | null
  overlapEnd: string | null
  warnings: ArchiveWarning[]
}

export interface BackupVerification {
  ok: boolean
  version: number | null
  format: 'json' | 'encrypted' | 'sync' | 'unknown'
  chats: number
  messages: number
  bytes: number
  checksum: string | null
  issues: ArchiveWarning[]
  warnings: ArchiveWarning[]
}

export interface RestoreSelection {
  chatIds?: string[] | null
  fromMs?: number | null
  toMs?: number | null
  senders?: string[] | null
  includeStarredOnly?: boolean
  mediaTypes?: string[] | null
}

export interface RestorePlan {
  chatsToCreate: string[]
  chatsToSkip: string[]
  messagesToRestore: number
  messagesToSkip: number
  selectedMessages: number
  warnings: ArchiveWarning[]
}

export interface HealthIssue {
  code: string
  severity: 'info' | 'warning' | 'error'
  message: string
  count?: number
  detail?: string
}

export interface RepairAction {
  id: string
  label: string
  description: string
  destructive: boolean
  requiresConfirmation: boolean
}

export interface HealthReport {
  generatedAt: string
  chats: number
  messages: number
  mediaReferences: number
  missingMedia: number
  duplicateMessages: number
  duplicateMediaFiles: number
  parseWarnings: number
  integrityStatus: 'ok' | 'warning' | 'error'
  lastSuccessfulImport: string | null
  lastVerifiedBackup: string | null
  storageBytes: number
  issues: HealthIssue[]
  repairs: RepairAction[]
}

export interface SelectiveExportOptions {
  fromMs?: number | null
  toMs?: number | null
  senders?: string[] | null
  starredOnly?: boolean
  mediaTypes?: string[] | null
  includeSystem?: boolean
}

export type ImportKind = 'new' | 'merge' | 'reimport' | 'reparse'

export interface ImportRecord {
  id: string
  at: string
  kind: ImportKind
  fileName: string
  title: string
  chatId: string
  parserVersion: string
  messagesAdded: number
  duplicatesSkipped: number
  attachmentsAdded: number
  missingAttachments: number
  warnings: ArchiveWarning[]
  dateFormat: DetectedTimestampFormat | null
  originalId: string | null
  /** Message IDs created by this import, used for undo. */
  addedMessageIds: string[]
  /** Message IDs present before a merge, used for safe recovery. */
  preMergeMessageIds?: string[]
  checksum: string | null
  status: 'complete' | 'partial' | 'rolled-back'
}

export interface MergeRecord {
  id: string
  at: string
  source: string
  targetChatId: string
  targetTitle: string
  added: number
  duplicatesSkipped: number
  conflicts: number
  addedMessageIds: string[]
  preMergeMessageIds: string[]
  undoneAt?: string
}

export interface OriginalExportRecord {
  id: string
  at: string
  fileName: string
  checksum: string
  bytes: number
  parserVersion: string
  /** Original transcript text, stored unmodified. */
  sourceText: string
  /** Lines that could not be parsed, retained verbatim. */
  unparsedLines: string[]
  reparseCount: number
  chatId: string | null
}

export interface ArchiveHistory {
  schema: 1
  imports: ImportRecord[]
  merges: MergeRecord[]
  originals: OriginalExportRecord[]
  lastVerifiedBackup: string | null
  backupVerifications: BackupVerification[]
}
