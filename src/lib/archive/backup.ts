/**
 * Backup verification + selective restore planning (v1.10 archive engine).
 *
 * Dependency-free and isomorphic: no fs, no React, no Prisma. Every export
 * here is pure and never throws on malformed input — callers get a structured
 * report (or the untouched input string) instead.
 */

import type {
  ArchiveWarning,
  BackupVerification,
  RestorePlan,
  RestoreSelection,
} from './types'

type Obj = Record<string, unknown>

function asObject(value: unknown): Obj | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Obj)
    : null
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** ISO strings, epoch numbers, Date-like objects — NaN for anything else. */
function tsToMs(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'string') {
    const t = Date.parse(value)
    return Number.isNaN(t) ? NaN : t
  }
  return NaN
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function warn(code: string, message: string, detail?: string): ArchiveWarning {
  return detail === undefined ? { code, message } : { code, message, detail }
}

function clip(value: unknown): string {
  return String(value).slice(0, 120)
}

/* ------------------------------------------------------------------ */
/* Checksum                                                            */
/* ------------------------------------------------------------------ */

/**
 * WebCrypto's `subtle.digest` is async, but this API is synchronous by
 * contract. When subtle is available we compute the *same* SHA-256 digest
 * synchronously; when it isn't (older workers/Node) we fall back to a pure
 * FNV-1a hash with an explicit `fnv:` prefix so callers can tell them apart.
 */
function hasSubtle(): boolean {
  try {
    const g = globalThis as unknown as { crypto?: { subtle?: unknown } }
    return !!g?.crypto?.subtle
  } catch {
    return false
  }
}

function utf8Bytes(input: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(input)
  const out: number[] = []
  for (let i = 0; i < input.length; i++) {
    let cp = input.charCodeAt(i)
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < input.length) {
      const lo = input.charCodeAt(i + 1)
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00)
        i++
      }
    }
    if (cp < 0x80) out.push(cp)
    else if (cp < 0x800)
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f))
    else if (cp < 0x10000)
      out.push(
        0xe0 | (cp >> 12),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      )
    else
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      )
  }
  return new Uint8Array(out)
}

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n))
}

/** Pure synchronous SHA-256 → lowercase hex (WebCrypto-compatible digest). */
function sha256Hex(input: string): string {
  const bytes = utf8Bytes(input)
  const bitLen = bytes.length * 8
  const blocks = Math.ceil((bytes.length + 9) / 64)
  const buf = new Uint8Array(blocks * 64)
  buf.set(bytes)
  buf[bytes.length] = 0x80
  const view = new DataView(buf.buffer)
  view.setUint32(buf.length - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(buf.length - 4, bitLen >>> 0, false)

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ])
  const w = new Uint32Array(64)

  for (let off = 0; off < buf.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false)
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let [a, b, c, d, e, f, g, hh] = h
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const t1 = (hh + s1 + ch + K[i] + w[i]) >>> 0
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (s0 + maj) >>> 0
      hh = g
      g = f
      f = e
      e = (d + t1) >>> 0
      d = c
      c = b
      b = a
      a = (t1 + t2) >>> 0
    }
    h[0] = (h[0] + a) >>> 0
    h[1] = (h[1] + b) >>> 0
    h[2] = (h[2] + c) >>> 0
    h[3] = (h[3] + d) >>> 0
    h[4] = (h[4] + e) >>> 0
    h[5] = (h[5] + f) >>> 0
    h[6] = (h[6] + g) >>> 0
    h[7] = (h[7] + hh) >>> 0
  }
  return Array.from(h, (x) => x.toString(16).padStart(8, '0')).join('')
}

function fnvHex(input: string): string {
  let hash = 0x811c9dc5
  for (const byte of utf8Bytes(input)) {
    hash ^= byte
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `fnv:${hash.toString(16).padStart(8, '0')}`
}

/** Stable key order so whitespace/key-order changes don't change the digest. */
function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize)
  const obj = asObject(value)
  if (!obj) return value
  const out: Obj = {}
  for (const key of Object.keys(obj).sort()) {
    if (obj[key] !== undefined) out[key] = normalize(obj[key])
  }
  return out
}

function checksumOf(value: unknown): string {
  const normalized = JSON.stringify(normalize(value))
  return hasSubtle() ? sha256Hex(normalized) : fnvHex(normalized)
}

/* ------------------------------------------------------------------ */
/* Verification                                                        */
/* ------------------------------------------------------------------ */

function looksTruncated(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed || !/[}\]]$/.test(trimmed)) return true
  let depth = 0
  let inString = false
  let escaped = false
  for (const ch of trimmed) {
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{' || ch === '[') depth++
    else if (ch === '}' || ch === ']') depth--
  }
  return depth !== 0 || inString
}

function isAbsolutePath(path: string): boolean {
  return (
    path.startsWith('/') ||
    path.startsWith('\\') ||
    /^[A-Za-z]:[\\/]/.test(path) ||
    /^[a-z][a-z0-9+.-]*:/i.test(path)
  )
}

const ENCRYPTED_WARNING = 'Encrypted backup — decrypt before verification'

/**
 * Verify a backup JSON string without ever throwing. Encrypted envelopes are
 * identified but cannot be inspected without a passphrase — they get a
 * warning and `ok: false` rather than a fatal structural issue.
 */
export function verifyBackupJson(text: string): BackupVerification {
  const source = typeof text === 'string' ? text : ''
  const result: BackupVerification = {
    ok: true,
    version: null,
    format: 'unknown',
    chats: 0,
    messages: 0,
    bytes: utf8Bytes(source).length,
    checksum: null,
    issues: [],
    warnings: [],
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch {
    result.ok = false
    result.issues.push(
      warn('json.invalid', 'Invalid JSON — the backup file could not be parsed')
    )
    if (looksTruncated(source)) {
      result.issues.push(
        warn('json.truncated', 'Backup appears truncated — the file is incomplete')
      )
    }
    return result
  }

  result.checksum = checksumOf(parsed)
  const root = asObject(parsed)
  if (!root) {
    result.ok = false
    result.issues.push(
      warn('backup.invalidRoot', 'Backup root must be a JSON object')
    )
    return result
  }

  if (root.waArchiverEncrypted === true) {
    result.format = 'encrypted'
    result.version = numberOrNull(root.v)
    result.warnings.push(warn('backup.encrypted', ENCRYPTED_WARNING))
    result.ok = false
    return result
  }
  if (str(root.magic) === 'wa-sync') {
    result.format = 'sync'
    result.version = numberOrNull(root.v)
    result.warnings.push(warn('backup.encrypted', ENCRYPTED_WARNING))
    result.ok = false
    return result
  }

  const version = numberOrNull(root.version)
  result.version = version === null ? null : Math.trunc(version)
  if (version === null) {
    result.warnings.push(
      warn('backup.versionMissing', 'Backup has no version field — assuming current format')
    )
  } else if (![1, 2, 3].includes(result.version as number)) {
    result.warnings.push(
      warn(
        'backup.versionUnknown',
        `Unknown backup version ${result.version} — verified with current rules`,
        clip(version)
      )
    )
  }

  if (!Array.isArray(root.chats)) {
    result.ok = false
    result.issues.push(
      warn('backup.chatsNotArray', 'Field "chats" must be an array')
    )
    return result
  }

  result.format = 'json'
  result.chats = root.chats.length
  const chatIds = new Set<string>()
  const messageIds = new Set<string>()

  for (let ci = 0; ci < root.chats.length; ci++) {
    const chat = asObject(root.chats[ci])
    if (!chat) {
      result.issues.push(
        warn('chat.invalid', 'Chat entry is not an object', `index ${ci}`)
      )
      continue
    }
    const label = `chat ${ci + 1}`
    const id = str(chat.id).trim()
    const title = str(chat.title).trim()
    if (!id)
      result.issues.push(warn('chat.missingId', 'Chat is missing an id', label))
    if (!title)
      result.issues.push(warn('chat.missingTitle', 'Chat is missing a title', label))
    if (id) {
      if (chatIds.has(id))
        result.issues.push(
          warn('chat.duplicateId', 'Duplicate chat id', clip(id))
        )
      else chatIds.add(id)
    }

    if (!Array.isArray(chat.messages)) {
      if (chat.messages !== undefined) {
        result.warnings.push(
          warn('chat.messagesNotArray', 'Chat "messages" is not an array', label)
        )
      }
      continue
    }

    for (let mi = 0; mi < chat.messages.length; mi++) {
      const msg = asObject(chat.messages[mi])
      if (!msg) {
        result.issues.push(
          warn('message.invalid', 'Message entry is not an object', `${label}, message ${mi + 1}`)
        )
        continue
      }
      result.messages++
      const where = `${label}, message ${mi + 1}`
      const mid = str(msg.id).trim()
      if (mid) {
        if (messageIds.has(mid))
          result.issues.push(
            warn('message.duplicateId', 'Duplicate message id', clip(mid))
          )
        else messageIds.add(mid)
      }
      if (Number.isNaN(tsToMs(msg.ts)))
        result.issues.push(
          warn('message.invalidTimestamp', 'Message has an invalid timestamp', clip(msg.ts))
        )
      const mediaPath = str(msg.mediaPath)
      if (mediaPath.includes('..') || isAbsolutePath(mediaPath))
        result.issues.push(
          warn('message.unsafeMediaPath', 'Media path is absolute or contains ".."', clip(mediaPath))
        )
      if (str(msg.body).length > 8000)
        result.issues.push(
          warn('message.bodyTooLong', 'Message body exceeds 8000 characters', where)
        )
    }
  }

  result.ok = result.issues.length === 0
  return result
}

/* ------------------------------------------------------------------ */
/* Shared selection helpers                                            */
/* ------------------------------------------------------------------ */

interface MessageFilter {
  fromMs: number | null
  toMs: number | null
  senders: Set<string> | null
  starredOnly: boolean
  mediaTypes: string[] | null
}

function stringSet(values: unknown): Set<string> | null {
  if (!Array.isArray(values)) return null
  return new Set(values.filter((v): v is string => typeof v === 'string'))
}

function filterFrom(selection: RestoreSelection | undefined): MessageFilter {
  const sel = asObject(selection)
  const extra = sel?.starredOnly
  return {
    fromMs: numberOrNull(sel?.fromMs),
    toMs: numberOrNull(sel?.toMs),
    senders: stringSet(sel?.senders),
    starredOnly:
      sel?.includeStarredOnly === true || extra === true || extra === 1,
    mediaTypes: Array.isArray(sel?.mediaTypes)
      ? (sel?.mediaTypes as unknown[]).filter(
          (v): v is string => typeof v === 'string'
        )
      : null,
  }
}

const NON_MEDIA_TYPES = new Set([
  'text',
  'system',
  'call',
  'deleted',
  'poll',
])

/**
 * A message matches when its type is named explicitly, or (for any
 * non-text/non-system type) when the catch-all `media` type is requested.
 * An empty/absent list means no media-type filtering.
 */
function matchesMediaTypes(type: string, mediaTypes: string[] | null): boolean {
  if (!mediaTypes || mediaTypes.length === 0) return true
  const wanted = new Set(mediaTypes.map((t) => t.toLowerCase()))
  const actual = type.toLowerCase()
  if (wanted.has(actual)) return true
  return !NON_MEDIA_TYPES.has(actual) && wanted.has('media')
}

/** System notices have no sender — like the app's import selection, they
 *  survive a sender filter and are controlled by the caller separately. */
function matchesMessage(msg: Obj, filter: MessageFilter): boolean {
  const at = tsToMs(msg.ts)
  if (filter.fromMs !== null && !(at >= filter.fromMs)) return false
  if (filter.toMs !== null && !(at <= filter.toMs)) return false
  const sender = str(msg.sender)
  if (filter.senders !== null && sender && !filter.senders.has(sender))
    return false
  if (filter.starredOnly && msg.starred !== true && msg.starred !== 1)
    return false
  return matchesMediaTypes(str(msg.type) || 'text', filter.mediaTypes)
}

/* ------------------------------------------------------------------ */
/* Restore planning + selective backup                                 */
/* ------------------------------------------------------------------ */

/**
 * Pure dry run: no writes, no database, no mutation of `backup` or `current`.
 * A chat is skipped when its id is already present, or when its title matches
 * a current chat and it declares a source file (the restore route's
 * title+sourceFile rule; `current` carries only ids/titles, so title is the
 * available proxy for the stored source file).
 */
export function planRestore(
  backup: unknown,
  current: Array<{ id: string; title: string }>,
  selection?: RestoreSelection
): RestorePlan {
  const plan: RestorePlan = {
    chatsToCreate: [],
    chatsToSkip: [],
    messagesToRestore: 0,
    messagesToSkip: 0,
    selectedMessages: 0,
    warnings: [],
  }
  const root = asObject(backup)
  if (!root || !Array.isArray(root.chats)) {
    plan.warnings.push(
      warn('restore.invalidBackup', 'Backup has no "chats" array — nothing to restore')
    )
    return plan
  }

  const currentList = Array.isArray(current) ? current : []
  const ids = new Set(currentList.map((c) => str(asObject(c)?.id)))
  const titles = new Set(currentList.map((c) => str(asObject(c)?.title)))
  const seenChats = new Set<string>()
  const status = new Map<number, 'create' | 'skip'>()
  const keys: string[] = []

  root.chats.forEach((raw, index) => {
    const chat = asObject(raw)
    if (!chat) {
      plan.warnings.push(
        warn('restore.invalidChat', 'Chat entry is not an object', `index ${index}`)
      )
      status.set(index, 'skip')
      keys[index] = ''
      return
    }
    const id = str(chat.id)
    const title = str(chat.title)
    const sourceFile = str(chat.sourceFile)
    const key = id || title || `chat-${index + 1}`
    keys[index] = key
    const duplicateInBackup = seenChats.has(key)
    seenChats.add(key)
    const skip =
      duplicateInBackup ||
      (!!id && ids.has(id)) ||
      (!!title && !!sourceFile && titles.has(title))
    if (skip) {
      if (!plan.chatsToSkip.includes(key)) plan.chatsToSkip.push(key)
      status.set(index, 'skip')
    } else {
      plan.chatsToCreate.push(key)
      status.set(index, 'create')
      if (id) ids.add(id)
      if (title) titles.add(title)
    }
  })

  const filter = filterFrom(selection)
  const selectedChatIds = stringSet(selection?.chatIds)

  for (let index = 0; index < root.chats.length; index++) {
    const chat = asObject(root.chats[index])
    if (!chat) continue
    const chatSelected =
      selectedChatIds === null ||
      selectedChatIds.has(str(chat.id)) ||
      selectedChatIds.has(str(chat.title))
    const messages = Array.isArray(chat.messages) ? chat.messages : []
    for (const raw of messages) {
      const msg = asObject(raw)
      if (!msg || !chatSelected || !matchesMessage(msg, filter)) {
        plan.messagesToSkip++
        continue
      }
      plan.selectedMessages++
      if (status.get(index) === 'create') plan.messagesToRestore++
      else plan.messagesToSkip++
    }
  }

  if (plan.chatsToCreate.length === 0) {
    plan.warnings.push(
      warn('restore.noNewChats', 'Every chat in the backup already exists or was filtered out')
    )
  }
  return plan
}

/**
 * Build a smaller, compact backup JSON containing only the requested chats
 * and messages. All other top-level and per-chat fields are preserved.
 * Invalid/unrecognized input is returned byte-for-byte unchanged.
 */
export function selectiveBackupJson(
  text: string,
  selection: RestoreSelection
): string {
  if (typeof text !== 'string' || !selection || typeof selection !== 'object') {
    return text
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return text
  }
  const root = asObject(parsed)
  if (!root || !Array.isArray(root.chats)) return text

  const filter = filterFrom(selection)
  const chatIds = stringSet(selection.chatIds)
  const chats = root.chats
    .map((raw): Obj | null => {
      const chat = asObject(raw)
      if (!chat) return null
      if (
        chatIds !== null &&
        !chatIds.has(str(chat.id)) &&
        !chatIds.has(str(chat.title))
      ) {
        return null
      }
      const messages = Array.isArray(chat.messages)
        ? chat.messages.filter((rawMsg) => {
            const msg = asObject(rawMsg)
            return msg !== null && matchesMessage(msg, filter)
          })
        : chat.messages
      return { ...chat, messages }
    })
    .filter((chat): chat is Obj => chat !== null)

  return JSON.stringify({ ...root, chats })
}
