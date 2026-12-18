/**
 * Parser for WhatsApp exported chat archives (.txt content).
 *
 * Supported line formats:
 *  - Android:  `12/03/2024, 14:23 - John Doe: message text`
 *  - iOS:      `[12/03/2024, 14:23:11] John Doe: message text`
 *  - 12h time: `[15/06/2024, 9:05 PM] John Doe: message text`
 *  - Multiline continuation lines are appended to the previous message.
 *  - System messages (no sender) are detected as `system`.
 */

import {
  linkReactionsAndReplies,
  REACTION_BODY_RE,
  REPLY_PREFIX_RE,
  type ReplyQuote,
  type RoundtripReaction,
} from './whatsapp-roundtrip'
import {
  describeTimestampFormat,
  detectTimestampFormat,
  normalizeUnicodeDigits,
  parseTimestampLine,
  stripDirectionalMarks,
} from './archive/datetime'
import type {
  ArchiveParseOptions,
  ArchiveWarning,
  DetectedTimestampFormat,
} from './archive/types'

export type MessageType =
  | 'text'
  | 'system'
  | 'deleted'
  | 'call'
  | 'poll'
  | 'location'
  | 'contact'
  | 'image'
  | 'video'
  | 'audio'
  | 'sticker'
  | 'gif'
  | 'document'
  | 'media'

export interface ParsedMessage {
  ts: Date
  sender: string | null
  body: string
  type: MessageType
  mediaName: string | null
  /** For polls: option labels detected from `Option: N votes` lines. */
  pollOptions?: string[] | null
  /** Reactions folded onto this message by the round-trip link pass. */
  reactions?: Record<string, string[]> | null
  /** Quote of the message this one replies to (resolved to replyToId on import). */
  replyQuote?: ReplyQuote | null
  /** Intermediate marker while a `reacted … to …` row is unlinked. */
  reaction?: RoundtripReaction | null
}

export interface ParseResult {
  messages: ParsedMessage[]
  participants: string[]
  isGroup: boolean
  dateOrder: 'dmy' | 'mdy'
  /** Parse diagnostics, with 1-based source line numbers where applicable. */
  warnings: ArchiveWarning[]
  /** Header/noise/invalid lines retained verbatim — never emitted as messages. */
  unparsedLines: string[]
  /** Timestamp shape inferred from the export (or forced by options). */
  detectedFormat: DetectedTimestampFormat
  /** Number of lines whose day/month order was ambiguous. */
  ambiguousDates: number
}

/** Group notices across the languages WhatsApp exports actually ship in. */
const GROUP_NOTICE_RE =
  /(created group|group created|joined using this group|changed the subject|added you to the group|removed you from the group|left the group|you were added|created the group|ग्रुप बनाया|समूह बनाया|ग्रुप में शामिल|विषय बदला|गट तयार केला|गटात सामील|विषय बदलला|گروپ بنایا|گروپ میں شامل|عنوان تبدیل|குழு உருவாக்கப்பட்டது|குழுவில் சேர்ந்தது|தலைப்பு மாற்றப்பட்டது|gruppe erstellt|gruppenbeitritt|グループを作成|创建了群组)/i

// [12/03/2024, 14:23:11] | 12/03/2024, 14:23 - | [15/06/2024, 9:05 PM]
const TS_RE =
  /^\[?(\d{1,4})[/.\-](\d{1,2})[/.\-](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AaPp])\.?[Mm]\.?)?\]?\s*(?:[-\u2013]\s*)?/

// Sender is the shortest run of non-colon chars followed by ": " (max 100 chars).
const SENDER_RE = /^([^:\n]{1,100}):\s?/

// Candidate senders that are clearly message bodies, not names.
const SENDER_BLOCKLIST = new Set([
  'location',
  'live location',
  'http',
  'https',
  'poll',
  'image',
  'video',
  'audio',
  'document',
  'sticker',
  'gif',
])

const MEDIA_EXT_RE =
  /^[\w\- .()\[\]]{1,150}\.(jpe?g|png|gif|webp|bmp|heic|svg|mp4|3gp|mkv|mov|avi|webm|opus|ogg|m4a|mp3|wav|aac|amr|flac|pdf|docx?|xlsx?|pptx?|csv|txt|rtf|zip|rar|7z|apk|epub|vcf|ics)$/i

const DOC_EXTS =
  /\.(pdf|docx?|xlsx?|pptx?|csv|txt|rtf|zip|rar|7z|apk|epub|ics)$/i
const AUDIO_EXTS = /\.(opus|ogg|m4a|mp3|wav|aac|amr|flac)$/i
const VIDEO_EXTS = /\.(mp4|3gp|mkv|mov|avi|webm)$/i
const STICKER_EXTS = /\.(webp)$/i
const IMAGE_EXTS = /\.(jpe?g|png|gif|bmp|heic|svg)$/i

export function typeFromFilename(name: string): MessageType {
  const base = name.split('/').pop() ?? name
  if (/\.vcf$/i.test(base)) return 'contact'
  if (/sticker/i.test(base) || STICKER_EXTS.test(base)) return 'sticker'
  if (AUDIO_EXTS.test(base)) return 'audio'
  if (VIDEO_EXTS.test(base)) return /gif$/i.test(base) ? 'gif' : 'video'
  if (IMAGE_EXTS.test(base)) return 'image'
  if (DOC_EXTS.test(base)) return 'document'
  return 'media'
}

export function isMediaFilename(name: string): boolean {
  return MEDIA_EXT_RE.test(name.trim())
}

interface ParsedSegment {
  date: Date
  rest: string
}

function buildDate(m: RegExpMatchArray, order: 'dmy' | 'mdy'): Date | null {
  const first = parseInt(m[1], 10)
  const second = parseInt(m[2], 10)
  let year = parseInt(m[3], 10)
  const hh = parseInt(m[4], 10)
  const mm = parseInt(m[5], 10)
  const ss = m[6] ? parseInt(m[6], 10) : 0
  const ampm = m[7]

  // Reject impossible clock times outright — new Date() silently rolls
  // hour/minute overflow into the next day, which the date check below
  // cannot always catch (e.g. 12:99 stays on the same day).
  if (hh > 23 || mm > 59 || ss > 59) return null

  if (year < 100) year += 2000

  // Disambiguate day/month: a value > 12 can only be a day;
  // otherwise fall back to the globally detected order.
  let day: number
  let month: number
  if (first > 12) {
    day = first
    month = second
  } else if (second > 12) {
    day = second
    month = first
  } else if (order === 'mdy') {
    day = second
    month = first
  } else {
    day = first
    month = second
  }

  let hours = hh
  if (ampm) {
    const isPM = ampm.toLowerCase().startsWith('p')
    if (isPM && hours < 12) hours += 12
    if (!isPM && hours === 12) hours = 0
  }

  const d = new Date(year, month - 1, day, hours, mm, ss)
  if (
    Number.isNaN(d.getTime()) ||
    d.getDate() !== day ||
    d.getMonth() !== month - 1
  ) {
    return null
  }
  return d
}

function classifySenderMessage(body: string): {
  type: MessageType
  mediaName: string | null
  body: string
  pollOptions?: string[] | null
} {
  let text = body.trim()

  // Deleted messages
  if (/^(this message was deleted|you deleted this message)/i.test(text)) {
    return { type: 'deleted', mediaName: null, body: text }
  }

  // Missed calls
  if (/missed (group )?(voice|video) call/i.test(text)) {
    return { type: 'call', mediaName: null, body: text }
  }

  // Polls — real exports embed the options as `Option name: N votes` lines
  if (/^poll:/i.test(text)) {
    const [firstLine, ...restLines] = text.split(/\n/)
    const body = firstLine.replace(/^poll:\s*/i, '')
    const options: string[] = []
    for (const line of restLines) {
      const m = line.match(/^(.+?):\s*\d+\s*votes?$/i)
      if (m) options.push(m[1].trim().slice(0, 100))
    }
    return {
      type: 'poll',
      mediaName: null,
      body,
      pollOptions: options.length >= 2 ? options.slice(0, 12) : null,
    }
  }

  // Contact card (our own export convention — "Contact: name") so the
  // .txt export round-trips; real exports use .vcf attachments instead.
  if (/^contact:\s*\S/i.test(text)) {
    return { type: 'contact', mediaName: null, body: text }
  }

  // Location
  if (
    /^location:/i.test(text) ||
    /^live location/i.test(text) ||
    /https?:\/\/(maps\.app\.goo\.gl|maps\.google\.|www\.google\.[a-z.]+\/maps)/i.test(
      text
    )
  ) {
    return { type: 'location', mediaName: null, body: text }
  }

  // "(file attached)" pattern (iOS + newer Android)
  // Right-anchored and length-bounded: the old unbounded `A+` quantifier was
  // quadratically backtracking (a crafted 320 KB line stalled ~165 s).
  const attached = text.match(/([\w\- .()\[\]]{0,145}\.\w{2,5})\s*\(file attached\)\s*$/i)
  if (attached) {
    const name = attached[1].trim()
    const caption = text.replace(attached[0], '').trim()
    return { type: typeFromFilename(name), mediaName: name, body: caption }
  }

  // "<attached: NAME>" pattern
  const attachedTag = text.match(/<attached:\s*(.+?)>/)
  if (attachedTag) {
    const name = attachedTag[1].trim()
    const caption = text.replace(attachedTag[0], '').trim()
    return { type: typeFromFilename(name), mediaName: name, body: caption }
  }

  // "<Media omitted>" (older Android exports)
  // Linear test: squash whitespace first — the old `(\s*<\s*media omitted\s*>\s*)+$`
  // form backtracked exponentially (~4^k) on runs of tags separated by spaces.
  {
    const compact = text.replace(/\s+/g, '').toLowerCase()
    if (/^(?:<mediaomitted>)+$/.test(compact)) {
      return { type: 'media', mediaName: null, body: '' }
    }
  }

  // Standalone media/document filename
  if (isMediaFilename(text)) {
    return { type: typeFromFilename(text), mediaName: text.trim(), body: '' }
  }

  return { type: 'text', mediaName: null, body: text }
}

export function parseWhatsAppText(
  raw: string,
  options: ArchiveParseOptions = {}
): ParseResult {
  // Keep the original lines for verbatim `unparsedLines`; parse a mark-stripped
  // copy exactly as the legacy parser did.
  const rawLines = String(raw ?? '').split(/\r\n|\r|\n/)
  const lines = rawLines.map((line) => stripDirectionalMarks(line))

  const detected = detectTimestampFormat(lines, options)
  const order: 'dmy' | 'mdy' = detected.order === 'mdy' ? 'mdy' : 'dmy'
  const warnings: ArchiveWarning[] = []
  const unparsedLines: string[] = []
  const segments: ParsedSegment[] = []
  let ambiguousDates = 0
  // Large exports must not produce 100k warning objects / retained strings.
  const diagnosticCounts = new Map<string, number>()
  let suppressedDiagnostics = 0
  const MAX_WARNINGS_PER_CODE = 100
  const MAX_UNPARSED_LINES = 200

  const keep = (index: number): void => {
    if (options.preserveUnparsed === false) return
    if (unparsedLines.length < MAX_UNPARSED_LINES) unparsedLines.push(rawLines[index])
    else suppressedDiagnostics++
  }
  const warn = (
    code: string,
    message: string,
    index: number,
    detail?: string
  ): void => {
    const count = (diagnosticCounts.get(code) ?? 0) + 1
    diagnosticCounts.set(code, count)
    if (count > MAX_WARNINGS_PER_CODE) {
      suppressedDiagnostics++
      return
    }
    warnings.push({
      code,
      message,
      line: index + 1,
      detail: (detail ?? '').slice(0, 120),
    })
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const parsed = parseTimestampLine(line, detected, options)
    if (parsed) {
      segments.push({ date: parsed.date, rest: parsed.rest })
      if (parsed.ambiguous) {
        ambiguousDates++
        warn(
          'date.ambiguous',
          `Day/month order was ambiguous; assumed ${order === 'mdy' ? 'month first' : 'day first'}.`,
          i,
          parsed.matched
        )
      }
      if (parsed.yearInferred) {
        warn(
          'date.year-inferred',
          'Timestamp had no year; a year was inferred.',
          i,
          parsed.matched
        )
      }
      continue
    }

    // Legacy fallback: the original timestamp grammar (and its `buildDate`)
    // stays available so unusual but historically accepted rows keep parsing.
    const normalized = normalizeUnicodeDigits(line)
    const fallback = normalized.match(TS_RE)
    if (fallback) {
      const legacyDate = buildDate(fallback, order)
      if (legacyDate) {
        segments.push({
          date: legacyDate,
          rest: normalized.slice(fallback[0].length),
        })
        continue
      }
      warn('date.invalid', 'Timestamp is not a valid calendar date.', i, line)
      keep(i)
      continue
    }

    if (line.trim().length === 0) continue
    if (segments.length > 0) {
      segments[segments.length - 1].rest += '\n' + line
      continue
    }
    // Header / BOM / noise before the first timestamp is no longer dropped.
    keep(i)
    warn('line.unparsed', 'Line is not a timestamp or a message continuation.', i, line)
  }

  const messages: ParsedMessage[] = []

  for (const seg of segments) {
    const ts = seg.date

    let rest = seg.rest.replace(/^\s+/, '')
    let sender: string | null = null

    const senderMatch = rest.match(SENDER_RE)
    if (senderMatch) {
      const candidate = senderMatch[1].trim()
      if (!SENDER_BLOCKLIST.has(candidate.toLowerCase())) {
        sender = candidate
        rest = rest.slice(senderMatch[0].length)
      }
    }

    if (!sender) {
      messages.push({
        ts,
        sender: null,
        body: rest.trim(),
        type: 'system',
        mediaName: null,
      })
      continue
    }

    // Reaction rows ("Alice: reacted 👍 to \"…\"") skip type detection —
    // the round-trip linker folds them into their target message below.
    const reactionMatch = rest.match(REACTION_BODY_RE)
    if (reactionMatch) {
      messages.push({
        ts,
        sender,
        body: rest.trim(),
        type: 'text',
        mediaName: null,
        reaction: {
          emoji: (reactionMatch[1] ?? '').trim(),
          by: sender,
          target: reactionMatch[2]?.trim() ?? '',
        },
      })
      continue
    }

    const cls = classifySenderMessage(rest)
    messages.push({
      ts,
      sender,
      body: cls.body,
      type: cls.type,
      mediaName: cls.mediaName,
      pollOptions: cls.pollOptions ?? null,
    })
  }

  // Quotes can occupy the first line and leave the real body on a
  // continuation line. Classify that complete body, not the quote prefix.
  for (const msg of messages) {
    if (!msg.sender || msg.reaction) continue
    const quote = msg.body.match(REPLY_PREFIX_RE)
    if (!quote) continue
    const cls = classifySenderMessage(msg.body.slice(quote[0].length))
    msg.replyQuote = { sender: quote[1].trim(), body: quote[2].trim() }
    msg.body = cls.body
    msg.type = cls.type
    msg.mediaName = cls.mediaName
    msg.pollOptions = cls.pollOptions ?? null
  }

  // Fold reactions into their targets + resolve `[Replied to …]` prefixes
  // (v1.9 — reactions & reply threads now round-trip through .txt too).
  const linked = linkReactionsAndReplies(messages)

  // Participants ordered by message count
  const counts = new Map<string, number>()
  for (const msg of linked) {
    if (msg.sender) counts.set(msg.sender, (counts.get(msg.sender) ?? 0) + 1)
  }
  const participants = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name)

  // Group detection: 3+ distinct senders, or explicit group system notices
  const hasGroupNotice = linked.some(
    (m) => m.type === 'system' && GROUP_NOTICE_RE.test(m.body)
  )
  const isGroup = participants.length > 2 || hasGroupNotice

  const detectedFormat: DetectedTimestampFormat = {
    order,
    separator: detected.separator,
    clock: detected.clock,
    hasSeconds: detected.hasSeconds,
    yearFormat: detected.yearFormat,
    timezone: options.timezone !== undefined ? options.timezone : detected.timezone,
    locale: detected.locale,
    ambiguousDates,
    confidence: detected.confidence,
    description: '',
  }
  detectedFormat.description = describeTimestampFormat(detectedFormat)
  if (suppressedDiagnostics > 0) {
    warnings.push({
      code: 'diagnostics.truncated',
      message: `${suppressedDiagnostics} additional parser warnings or unparsed lines were omitted to keep the preview bounded.`,
    })
  }

  return {
    messages: linked,
    participants,
    isGroup,
    dateOrder: order,
    warnings,
    unparsedLines,
    detectedFormat,
    ambiguousDates,
  }
}

/** Derive a chat title from the export filename. */
export function guessTitleFromFilename(filename: string): string {
  // Nested zips keep the transcript in a folder — titles must come from the
  // bare filename only ("WhatsApp Chat with X/Foo.txt" → "Foo", not the
  // duplicated "WhatsApp Chat with X/WhatsApp Chat with X").
  const basename = filename.split('/').pop() ?? filename
  let base = basename.replace(/\.(txt|zip)$/i, '').trim()
  base = base.replace(/^whatsapp chat with /i, '').trim()
  base = base.replace(/^whatsapp chat /i, '').trim()
  return base || 'Imported Chat'
}

const MEDIA_LABEL: Partial<Record<MessageType, string>> = {
  image: 'Photo',
  gif: 'GIF',
  video: 'Video',
  audio: 'Voice message',
  sticker: 'Sticker',
  document: 'Document',
  contact: 'Contact card',
  location: 'Location',
  poll: 'Poll',
  media: 'Media',
  call: 'Missed call',
  deleted: 'This message was deleted',
}

/** Build a one-line preview for the chat list. */
export function buildPreview(msg: {
  body: string
  type: MessageType
}): string {
  if (msg.type === 'system') return msg.body
  if (msg.type === 'location') return 'Location'
  const label = MEDIA_LABEL[msg.type]
  if (label) return label
  return msg.body.replace(/\s*\n\s*/g, ' ').trim()
}
