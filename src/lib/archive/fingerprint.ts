/**
 * v1.10 — message + attachment fingerprints and the read-only merge preview.
 *
 * Pure and isomorphic: no Prisma / React / Next imports, no I/O (except the
 * WebCrypto digest for attachments). Runs identically in the browser, in a
 * Web Worker, in Bun tests and on the server.
 *
 * The message key is derived only from *stored* fields (ts, sender, body,
 * type and optionally the media name), so a key computed from a parsed export
 * matches the key recomputed from the DB row that was written for it.
 */

import { makeMsgKey } from '../import-dedup'
import type {
  ArchiveWarning,
  FingerprintMessage,
  FingerprintOptions,
  MergeConflict,
  MergePreview,
  SenderAlias,
} from './types'

/** Must match the insert-time body slice in both persist paths. */
const BODY_CAP = 8000
const CURRENT_VERSION = 2
const MAX_CONFLICTS = 100

/** Bidi controls, joiners and zero-width/invisible formatting marks. */
const MARKS_RE = /[\u061C\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g

/** Decimal-digit zero code points (each block has exactly 10 code points). */
const DIGIT_STARTS = [
  0x0030, 0x0660, 0x06f0, 0x07c0, 0x0966, 0x09e6, 0x0a66, 0x0ae6,
  0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0x0de6, 0x0e50, 0x0ed0,
  0x0f20, 0x1040, 0x1090, 0x17e0, 0x1810, 0x1946, 0x19d0, 0x1a80,
  0x1a90, 0x1b50, 0x1bb0, 0x1c40, 0x1c50, 0xa620, 0xa8d0, 0xa900,
  0xa9d0, 0xa9f0, 0xaa50, 0xabf0, 0xff10, 0x1d7ce,
]

/** Stable canonical value for "the device owner" across exports/languages. */
const SELF_CANONICAL = '@self'
const SELF_LABELS = new Set([
  'you',
  'आप',
  'آپ',
  'நீங்கள்',
  'तू',
  'you (you)',
])

// ---- Text normalization -----------------------------------------------------

function asciiDigit(cp: number): string | null {
  for (const start of DIGIT_STARTS) {
    if (cp >= start && cp <= start + 9) return String(cp - start)
  }
  // Mathematical digit blocks are five consecutive runs of ten.
  if (cp >= 0x1d7ce && cp <= 0x1d7ff) return String((cp - 0x1d7ce) % 10)
  return null
}

function normalizeDigits(input: string): string {
  let out = ''
  let changed = false
  for (const ch of input) {
    if (ch < '\u0080') {
      out += ch
      continue
    }
    const digit = asciiDigit(ch.codePointAt(0) ?? 0)
    if (digit === null) {
      out += ch
    } else {
      out += digit
      changed = true
    }
  }
  return changed ? out : input
}

/** Common first stage for senders and bodies (no case folding here). */
function baseNormalize(input: string): string {
  return normalizeDigits(
    String(input ?? '').replace(MARKS_RE, '').normalize('NFC')
  )
}

/** Strip WhatsApp's ` (1)`, ` (2)` … collision suffixes from a basename. */
function normalizeMediaName(name: string | null | undefined): string {
  const base = baseNormalize(String(name ?? ''))
    .replace(/\\/g, '/')
    .split('/')
    .pop() ?? ''
  return base
    .replace(/\s*\((?:\d+)\)(?=\.[^.]+$)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * Normalized sender identity: marks stripped, NFC, trimmed, whitespace
 * collapsed, digits folded to ASCII, case-folded, then alias/self mapped.
 */
export function normalizeSender(name: string | null, aliases?: SenderAlias[]): string {
  const base = normalizeBody(String(name ?? '')).toLowerCase()
  if (!base) return ''

  const normalizedAliases: Array<{ alias: string; canonical: string }> = []
  if (Array.isArray(aliases)) {
    for (const entry of aliases) {
      const alias = normalizeBody(String(entry?.alias ?? '')).toLowerCase()
      const canonical = normalizeBody(String(entry?.canonical ?? '')).toLowerCase()
      if (alias && canonical) normalizedAliases.push({ alias, canonical })
    }
  }
  // An explicit alias is authoritative, including for a self label.
  const exact = normalizedAliases.find((a) => a.alias === base)
  if (exact) return exact.canonical
  if (SELF_LABELS.has(base)) return SELF_CANONICAL

  // Longest match wins: " jo " must not be swallowed by an alias "j".
  normalizedAliases.sort((a, b) => b.alias.length - a.alias.length)
  // Match whole name segments only — "Jo" must not match "John".
  const segments = base.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const joined = segments.join(' ')
  // Pad both sides so a trailing segment ("Jo Smith" + alias "Smith") is
  // matched by the same whole-segment rule as leading/middle segments.
  const padded = ` ${joined} `
  for (const a of normalizedAliases) {
    if (padded.includes(` ${a.alias} `)) return a.canonical
  }
  return base
}

/**
 * Normalized body used for comparisons: marks stripped, NFC, CRLF→LF,
 * whitespace (including NBSP) collapsed, Unicode digits folded to ASCII.
 * Case is deliberately preserved — "OK" and "ok" are different messages.
 */
export function normalizeBody(body: string): string {
  return baseNormalize(String(body ?? ''))
    .replace(/\r\n?/g, '\n')
    .replace(/[\s\u00A0\u2007\u202F\u3000]+/g, ' ')
    .trim()
}

// ---- Timestamp + key helpers ------------------------------------------------

function tsMs(ts: FingerprintMessage['ts'] | null | undefined): number {
  if (ts instanceof Date) return ts.getTime()
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : Number.NaN
  if (typeof ts === 'string') return Date.parse(ts)
  if (ts === null || ts === undefined) return Number.NaN
  return new Date(ts as string).getTime()
}

function tsIso(ts: FingerprintMessage['ts'] | null | undefined): string {
  const ms = tsMs(ts)
  if (!Number.isFinite(ms)) return 'invalid-ts'
  try {
    return new Date(ms).toISOString()
  } catch {
    // Out-of-range finite numbers (e.g. 1e30) are not valid Date values.
    return 'invalid-ts'
  }
}

/** FNV-1a 32-bit; Math.imul keeps the multiply in 32-bit space. */
function fnv1a32(input: string, seed: number): number {
  let h = seed >>> 0
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

function keyHex(joined: string): string {
  const a = fnv1a32(joined, 0x811c9dc5)
  const b = fnv1a32(joined, (0x811c9dc5 ^ 0x9e3779b9) >>> 0)
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')
}

/** Body as stored: slice first, then normalize (and cap again). */
function storedBody(m: FingerprintMessage | null | undefined): string {
  return normalizeBody(String(m?.body ?? '').slice(0, BODY_CAP)).slice(0, BODY_CAP)
}

/**
 * Stable dedup key. `v2:<16hex>` over
 * normalized ISO-ms ts | alias-normalized sender | normalized body (≤8000)
 * | type | optional canonical media name.
 *
 * No content hash in the primary key: stored rows cannot reproduce one.
 * `version: 1` returns the exact legacy `makeMsgKey` value for compatibility
 * checks against older imports.
 */
export function messageFingerprint(
  m: FingerprintMessage,
  opts?: FingerprintOptions
): string {
  const message: FingerprintMessage = m && typeof m === 'object' ? m : ({} as FingerprintMessage)

  if ((opts?.version ?? CURRENT_VERSION) === 1) {
    const legacyTs = message.ts instanceof Date
      ? message.ts
      : typeof message.ts === 'number'
        ? new Date(message.ts)
        : String(message.ts ?? '')
    return makeMsgKey({
      ts: legacyTs,
      sender: message.sender ?? '',
      body: message.body ?? '',
      type: String(message.type ?? ''),
    })
  }

  const parts = [
    tsIso(message.ts),
    normalizeSender(message.sender ?? null, opts?.aliases),
    storedBody(message),
    String(message.type ?? '').trim().toLowerCase(),
  ]
  if (opts?.includeMedia && message.mediaName) {
    parts.push(normalizeMediaName(message.mediaName))
  }
  return `v2:${keyHex(parts.join('\u0000'))}`
}

/**
 * Match one incoming occurrence to at most one existing row. Both device
 * preview and commit use the same fingerprint and consume occurrences in
 * source order. Rows repeated within an incoming export are not discarded.
 */
export function makeOccurrenceMatcher<T extends FingerprintMessage>(
  existing: readonly T[],
  opts?: FingerprintOptions
): (incoming: FingerprintMessage) => T | undefined {
  const buckets = new Map<string, { rows: T[]; next: number }>()
  for (const row of existing) {
    const key = messageFingerprint(row, opts)
    const bucket = buckets.get(key)
    if (bucket) bucket.rows.push(row)
    else buckets.set(key, { rows: [row], next: 0 })
  }
  return (incoming) => {
    const bucket = buckets.get(messageFingerprint(incoming, opts))
    if (bucket && bucket.next < bucket.rows.length) return bucket.rows[bucket.next++]
  }
}

/** SHA-256 over the exact bytes supplied, lowercase hex. */
export async function attachmentFingerprint(
  bytes: Uint8Array | ArrayBuffer
): Promise<string> {
  const view = bytes instanceof Uint8Array ? new Uint8Array(bytes) : new Uint8Array(bytes)
  const digest = await globalThis.crypto.subtle.digest('SHA-256', view)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

// ---- Read-only merge preview ------------------------------------------------

/** Local extension: hashes of incoming attachment bytes, if already known. */
interface FingerprintPreviewOptions extends FingerprintOptions {
  mediaHashes?: string[]
  preserveMultiplicity?: boolean
}

function rows(list: FingerprintMessage[] | undefined): FingerprintMessage[] {
  return Array.isArray(list) ? list : []
}

function slotKey(m: FingerprintMessage, opts?: FingerprintOptions): string {
  return `${tsIso(m?.ts)}\u0000${normalizeSender(m?.sender ?? null, opts?.aliases)}`
}

function rangeOf(list: FingerprintMessage[]): { lo: number; hi: number } {
  let lo = Number.POSITIVE_INFINITY
  let hi = Number.NEGATIVE_INFINITY
  for (const m of list) {
    const ms = tsMs(m?.ts)
    if (!Number.isFinite(ms)) continue
    if (ms < lo) lo = ms
    if (ms > hi) hi = ms
  }
  return { lo, hi }
}

/**
 * Dry-run comparison of two transcripts. Nothing is written; incoming rows
 * are never mutated. Device imports compare multiplicity against existing
 * rows; the legacy server preview retains its in-batch duplicate behavior.
 */
export function buildMergePreview(
  existing: FingerprintMessage[],
  incoming: FingerprintMessage[],
  opts?: FingerprintPreviewOptions
): MergePreview {
  const old = rows(existing)
  const newRows = rows(incoming)
  const warnings: ArchiveWarning[] = []
  const conflicts: MergeConflict[] = []

  const seen = new Set<string>()
  const matchOccurrence = opts?.preserveMultiplicity ? makeOccurrenceMatcher(old, opts) : null
  const slotIndex = new Map<string, FingerprintMessage>()
  const bodyIndex = new Map<string, FingerprintMessage>()

  let invalidDates = 0
  let missingSenders = 0
  let longBodies = 0

  for (const m of old) {
    if (!Number.isFinite(tsMs(m?.ts))) invalidDates++
    if (!m?.sender) missingSenders++
    if (typeof m?.body === 'string' && m.body.length > BODY_CAP) longBodies++
    seen.add(messageFingerprint(m, opts))
    const slot = slotKey(m, opts)
    const body = storedBody(m)
    if (body && !slotIndex.has(slot)) slotIndex.set(slot, m)
    // Body-only index powers cross-chat detection; the first occurrence wins.
    if (body.length >= 4 && !bodyIndex.has(body)) bodyIndex.set(body, m)
  }

  let duplicateCount = 0
  let newCount = 0
  for (const m of newRows) {
    if (!Number.isFinite(tsMs(m?.ts))) invalidDates++
    if (!m?.sender) missingSenders++
    if (typeof m?.body === 'string' && m.body.length > BODY_CAP) longBodies++

    const key = messageFingerprint(m, opts)
    if (matchOccurrence ? matchOccurrence(m) !== undefined : seen.has(key)) {
      duplicateCount++
      continue
    }
    seen.add(key) // in-batch duplicates of this row count as duplicates too
    newCount++

    const body = storedBody(m)
    const slot = slotKey(m, opts)
    if (conflicts.length < MAX_CONFLICTS && Number.isFinite(tsMs(m?.ts))) {
      const atSameTime = slotIndex.get(slot)
      if (atSameTime && storedBody(atSameTime) !== body) {
        conflicts.push({
          code: 'conflict.same-time-different-body',
          message: 'A message with the same timestamp and sender already exists, but its text differs.',
          incoming: m,
          existing: atSameTime,
        })
      } else if (body.length >= 4) {
        const elsewhere = bodyIndex.get(body)
        if (elsewhere && slotKey(elsewhere, opts) !== slot) {
          conflicts.push({
            code: 'conflict.cross-chat',
            message: 'The same text already exists at a different time or sender; it may belong to another conversation.',
            incoming: m,
            existing: elsewhere,
          })
        }
      }
    }
  }

  if (conflicts.length === MAX_CONFLICTS) {
    warnings.push({
      code: 'preview.conflicts-truncated',
      message: `Only the first ${MAX_CONFLICTS} conflicts are reported.`,
    })
  }
  if (invalidDates > 0) {
    warnings.push({
      code: 'fingerprint.invalid-date',
      message: `${invalidDates} message${invalidDates === 1 ? '' : 's'} had an unreadable timestamp.`,
    })
  }
  if (missingSenders > 0) {
    warnings.push({
      code: 'fingerprint.missing-sender',
      message: `${missingSenders} message${missingSenders === 1 ? '' : 's'} had no sender; grouped under an empty sender key.`,
    })
  }
  if (longBodies > 0) {
    warnings.push({
      code: 'fingerprint.body-truncated',
      message: `${longBodies} message${longBodies === 1 ? '' : 's'} had a body longer than ${BODY_CAP} characters; only the stored prefix was compared.`,
    })
  }

  // Media hashes: repeated sha256 values are exact byte-for-byte duplicates.
  let exactMediaDuplicates = 0
  if (Array.isArray(opts?.mediaHashes)) {
    const hashes = new Set<string>()
    for (const hash of opts!.mediaHashes!) {
      const value = String(hash ?? '').trim().toLowerCase()
      if (!value) continue
      if (hashes.has(value)) exactMediaDuplicates++
      else hashes.add(value)
    }
  }

  const oldRange = rangeOf(old)
  const newRange = rangeOf(newRows)
  const start = Math.max(oldRange.lo, newRange.lo)
  const end = Math.min(oldRange.hi, newRange.hi)
  let overlapStart: string | null = null
  let overlapEnd: string | null = null
  if (Number.isFinite(start) && Number.isFinite(end) && start <= end) {
    overlapStart = tsIso(start)
    overlapEnd = tsIso(end)
  }

  return {
    incomingCount: newRows.length,
    duplicateCount,
    newCount,
    conflictCount: conflicts.length,
    conflicts,
    exactMediaDuplicates,
    overlapStart,
    overlapEnd,
    warnings,
  }
}
