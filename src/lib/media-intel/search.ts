/**
 * v1.13 — unified, fully local search index.
 *
 * Extends (never replaces) the message-body-only GET /api/search contract:
 * message bodies stay searchable, and filenames, OCR, document text, voice
 * transcripts, tags, notes and link URLs become additional indexed sources.
 * Pure and dependency-free; no network, no database, no mutation of inputs.
 */

export type SearchSource =
  | 'message'
  | 'filename'
  | 'ocr'
  | 'document'
  | 'transcript'
  | 'tag'
  | 'note'
  | 'link'

export interface IndexEntry {
  key: string
  messageId?: string
  chatId: string
  source: SearchSource
  text: string
  ts?: string
  sender?: string
}

export interface IndexMediaInput {
  id: string
  chatId: string
  chatTitle?: string | null
  mediaName?: string | null
  mediaPath?: string | null
  body?: string | null
  type?: string | null
  ts?: string | number | Date | null
  sender?: string | null
  starred?: boolean
}

export interface IndexMetadataInput {
  tags?: string[]
  note?: string
  ocrText?: string
  documentText?: string
}

export interface BuildLocalIndexInput {
  /** Media-hub rows (AllMediaItem-shaped) to index. */
  media: IndexMediaInput[]
  /** Metadata keyed by `chatId::messageId`, or by bare message id. */
  metadata?: Record<string, IndexMetadataInput>
  /** Voice transcripts keyed by `chatId::messageId`, or by bare message id. */
  transcripts?: Record<string, string>
}

export interface SearchOptions {
  chatIds?: string[]
  sources?: string[]
  fromMs?: number
  toMs?: number
  limit?: number
}

export interface SearchHit {
  entry: IndexEntry
  score: number
}

export interface SearchHitSummary {
  total: number
  /** Only non-zero counts; keys are in the canonical source order. */
  bySource: Partial<Record<SearchSource, number>>
}

export const SEARCH_SOURCES: readonly SearchSource[] = [
  'message', 'filename', 'ocr', 'document', 'transcript', 'tag', 'note', 'link',
]

const MAX_TEXT = 5000
const MAX_ENTRIES = 200_000
const MAX_SCAN = 200_000
const MAX_QUERY = 200
const DEFAULT_LIMIT = 100
const MAX_LIMIT = 1000
const MAX_URLS = 20
const MAX_TAGS = 50

/** Same URL shapes as src/lib/chat-analytics.ts (kept local to stay portable). */
const URL_RE = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi

/** Higher priority wins ties with an equally early match. */
const SOURCE_PRIORITY: Record<SearchSource, number> = {
  message: 8,
  filename: 7,
  tag: 6,
  note: 5,
  transcript: 4,
  link: 3,
  ocr: 2,
  document: 1,
}

function tsString(ts: unknown): string | undefined {
  if (ts instanceof Date) {
    const ms = ts.getTime()
    return Number.isFinite(ms) ? ts.toISOString() : undefined
  }
  if (typeof ts === 'number' && Number.isFinite(ts)) {
    try {
      return new Date(ts).toISOString()
    } catch {
      return undefined
    }
  }
  return typeof ts === 'string' ? ts : undefined
}

function basename(name: string): string {
  return name.replace(/\\/g, '/').split('/').pop() ?? ''
}

function recordGet<T>(record: Record<string, T> | undefined, key: string, id: string): T | undefined {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return undefined
  return record[key] ?? record[id]
}

function keyFor(base: string, source: SearchSource, index: number): string {
  if (source === 'message') return base
  const suffix = index > 0 ? `:${index}` : ''
  return `${base}::${source}${suffix}`
}

function addEntry(
  out: IndexEntry[],
  base: string,
  media: IndexMediaInput,
  source: SearchSource,
  value: unknown,
  ts: string | undefined,
  sender: string | undefined,
  index = 0,
): void {
  if (out.length >= MAX_ENTRIES) return
  if (typeof value !== 'string') return
  const text = value.slice(0, MAX_TEXT).trim()
  if (!text) return
  out.push({
    key: keyFor(base, source, index),
    messageId: media.id,
    chatId: media.chatId,
    source,
    text,
    ...(ts ? { ts } : {}),
    ...(sender ? { sender } : {}),
  })
}

/**
 * Build one bounded entry per source. Empty text is skipped; missing metadata
 * or transcripts are simply absent (backward compatible with pre-v1.13 data).
 */
export function buildLocalIndex(input: BuildLocalIndexInput): IndexEntry[] {
  const list = Array.isArray(input?.media) ? input.media : []
  const metadata = input?.metadata
  const transcripts = input?.transcripts
  const out: IndexEntry[] = []

  for (const media of list) {
    if (out.length >= MAX_ENTRIES) break
    if (!media || typeof media !== 'object') continue
    const chatId = typeof media.chatId === 'string' ? media.chatId : ''
    const id = typeof media.id === 'string' ? media.id : ''
    if (!chatId || !id) continue

    const base = `${chatId}::${id}`
    const ts = tsString(media.ts)
    const sender = typeof media.sender === 'string' ? media.sender : undefined
    const body = typeof media.body === 'string' ? media.body : ''
    const name = typeof media.mediaName === 'string' && media.mediaName.trim()
      ? media.mediaName
      : typeof media.mediaPath === 'string'
        ? basename(media.mediaPath)
        : ''
    const meta = recordGet(metadata, base, id)

    addEntry(out, base, media, 'message', body, ts, sender)
    addEntry(out, base, media, 'filename', name, ts, sender)
    addEntry(out, base, media, 'ocr', meta?.ocrText, ts, sender)
    addEntry(out, base, media, 'document', meta?.documentText, ts, sender)
    if (Array.isArray(meta?.tags)) {
      meta!.tags.slice(0, MAX_TAGS).forEach((tag, i) => {
        addEntry(out, base, media, 'tag', tag, ts, sender, i)
      })
    }
    addEntry(out, base, media, 'note', meta?.note, ts, sender)

    const transcript = recordGet(transcripts, base, id)
    addEntry(out, base, media, 'transcript', transcript, ts, sender)

    const urls = body.match(URL_RE)
    if (urls) {
      urls.slice(0, MAX_URLS).forEach((url, i) => {
        addEntry(out, base, media, 'link', url, ts, sender, i)
      })
    }
  }
  return out
}

function entryTime(entry: IndexEntry): number {
  if (typeof entry.ts !== 'string') return 0
  const ms = Date.parse(entry.ts)
  return Number.isFinite(ms) ? ms : 0
}

/**
 * Case-insensitive substring search over the local index. Query is capped at
 * 200 chars and at most 200000 entries are scanned. Results are ordered by
 * score (earlier match + source priority), then newest first, then key/source
 * for determinism. Default cap is 100 hits (explicit `limit` up to 1000).
 */
export function searchLocalIndex(
  entries: IndexEntry[],
  query: string,
  opts: SearchOptions = {},
): SearchHit[] {
  if (!Array.isArray(entries)) return []
  const q = String(query ?? '').slice(0, MAX_QUERY).trim().toLowerCase()
  if (!q) return []

  const chatIds = Array.isArray(opts?.chatIds) && opts.chatIds.length
    ? new Set(opts.chatIds.filter((v): v is string => typeof v === 'string'))
    : null
  const sources = Array.isArray(opts?.sources) && opts.sources.length
    ? new Set(opts.sources.filter((v): v is string => typeof v === 'string'))
    : null
  const fromMs = typeof opts?.fromMs === 'number' && Number.isFinite(opts.fromMs) ? opts.fromMs : null
  const toMs = typeof opts?.toMs === 'number' && Number.isFinite(opts.toMs) ? opts.toMs : null
  const rawLimit = typeof opts?.limit === 'number' && Number.isFinite(opts.limit)
    ? Math.floor(opts.limit)
    : DEFAULT_LIMIT
  const limit = Math.min(Math.max(rawLimit, 0), MAX_LIMIT)
  if (limit === 0) return []

  const hits: Array<{ hit: SearchHit; time: number }> = []
  const scan = Math.min(entries.length, MAX_SCAN)
  for (let i = 0; i < scan; i++) {
    const entry = entries[i]
    if (!entry || typeof entry !== 'object') continue
    if (chatIds && !chatIds.has(entry.chatId)) continue
    if (sources && !sources.has(entry.source)) continue
    if (fromMs != null || toMs != null) {
      const ms = entryTime(entry)
      if (fromMs != null && ms < fromMs) continue
      if (toMs != null && ms > toMs) continue
    }
    const text = typeof entry.text === 'string' ? entry.text.toLowerCase() : ''
    const index = text.indexOf(q)
    if (index < 0) continue
    const priority = SOURCE_PRIORITY[entry.source] ?? 0
    hits.push({
      hit: { entry, score: 1000 - Math.min(index, 500) + priority * 10 },
      time: entryTime(entry),
    })
  }

  hits.sort((a, b) =>
    b.hit.score - a.hit.score ||
    b.time - a.time ||
    a.hit.entry.key.localeCompare(b.hit.entry.key) ||
    a.hit.entry.source.localeCompare(b.hit.entry.source),
  )
  return hits.slice(0, limit).map((h) => h.hit)
}

/** Compact per-source counts for UI badges (canonical source order). */
export function groupSearchHits(hits: SearchHit[]): SearchHitSummary {
  const counts = new Map<SearchSource, number>()
  let total = 0
  for (const hit of Array.isArray(hits) ? hits : []) {
    const source = hit?.entry?.source
    if (!SEARCH_SOURCES.includes(source)) continue
    counts.set(source, (counts.get(source) ?? 0) + 1)
    total++
  }
  const bySource: Partial<Record<SearchSource, number>> = {}
  for (const source of SEARCH_SOURCES) {
    const count = counts.get(source)
    if (count) bySource[source] = count
  }
  return { total, bySource }
}
