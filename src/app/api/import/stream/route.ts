import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import JSZip from 'jszip'
import { db } from '@/lib/db'
import { parseWhatsAppText, guessTitleFromFilename } from '@/lib/whatsapp-parser'
import type { ParsedMessage } from '@/lib/whatsapp-parser'
import { refreshChatAggregates } from '@/lib/chat-service'
import {
  saveMediaFile,
  removeChatMedia,
  generateVideoPoster,
  isVideoName,
  isAudioName,
  zipEntrySize,
} from '@/lib/media-store'
import { ArchiveEntryTooLarge, readArchiveEntry } from '@/lib/read-archive-entry'
import { assertAppUnlocked } from '@/lib/server-lock'

export const runtime = 'nodejs'
export const maxDuration = 300

const MAX_FILE_BYTES = 400 * 1024 * 1024 // total upload
const MAX_ENTRY_BYTES = 80 * 1024 * 1024 // single media entry
const MAX_MEDIA_FILES = 2000
const MAX_TOTAL_EXTRACT_BYTES = 600 * 1024 * 1024 // zip-bomb total budget
const MAX_TXT_BYTES = 20 * 1024 * 1024 // decompressed chat .txt cap
const PERSIST_CHUNK = 200 // messages per createMany batch
const EMIT_INTERVAL_MS = 25 // ~40 NDJSON message lines per second max

const NDJSON_HEADERS = {
  'Content-Type': 'application/x-ndjson',
  'Cache-Control': 'no-store',
  'X-Accel-Buffering': 'no',
}

function ndjsonError(status: number, message: string): NextResponse {
  return new NextResponse(JSON.stringify({ type: 'error', message }) + '\n', {
    status,
    headers: NDJSON_HEADERS,
  })
}

function pickChatTxtEntry(names: string[]): string | null {
  const txts = names.filter((n) => /\.txt$/i.test(n))
  if (txts.length === 0) return null
  const base = (n: string) => n.split('/').pop() ?? n
  const preferred =
    txts.find((n) => /^whatsapp chat/i.test(base(n))) ??
    txts.find((n) => base(n) === '_chat.txt')
  return preferred ?? txts[0]
}

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
]

/** "HH:MM, DD MMM" — e.g. "14:32, 06 Jun". */
function formatTime(d: Date): string {
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${hh}:${mm}, ${dd} ${MONTHS[d.getMonth()]}`
}

/** First 80 chars of the message, whitespace-stripped. */
function snippet(m: ParsedMessage): string {
  const raw = m.body || m.mediaName || ''
  return raw.replace(/\s+/g, ' ').trim().slice(0, 80)
}

export async function POST(req: NextRequest) {
  const denied = await assertAppUnlocked(req)
  if (denied) return denied

  // ------------------------------------------------------------------
  // Phase 1 — read the body fully, validate, parse (pre-stream).
  // Any failure here responds with a single NDJSON error line + status.
  // ------------------------------------------------------------------
  const ensureRequestActive = () => {
    if (req.signal.aborted) throw new Error('Import cancelled')
  }
  if (req.signal.aborted) return ndjsonError(408, 'Import cancelled.')
  let file: File | null = null
  let includeAudio = true
  let dateFormat: string | undefined
  let timezone: string | undefined
  try {
    const form = await req.formData()
    const f = form.get('file')
    if (f instanceof File) file = f
    // v1.10 — manual overrides for uncertain date interpretation.
    const fmt = form.get('dateFormat')
    const tz = form.get('timezone')
    if (typeof fmt === 'string' && fmt.trim()) dateFormat = fmt.trim()
    if (typeof tz === 'string' && tz.trim()) timezone = tz.trim()
    // "Include audio files" option (ImportPanel switch / includeAudio=0 form
    // field, same as /api/import): when off, voice-note files are NOT saved
    // to db/media — the audio messages are still created so the transcript
    // stays complete.
    includeAudio = form.get('includeAudio') !== '0'
  } catch {
    return ndjsonError(400, 'Upload could not be read. Please try again.')
  }

  if (!file) {
    return ndjsonError(
      400,
      'No file provided. Attach a .zip or .txt WhatsApp export.'
    )
  }
  if (file.size > MAX_FILE_BYTES) {
    return ndjsonError(413, 'File too large (max 400 MB).')
  }

  const name = file.name
  const isZip = /\.zip$/i.test(name)
  const isTxt = /\.txt$/i.test(name)
  if (!isZip && !isTxt) {
    return ndjsonError(
      415,
      'Unsupported file type. Upload a WhatsApp export (.zip or .txt).'
    )
  }

  let chatText: string
  let txtName: string | null = null
  const fileEntries: { name: string; entry: JSZip.JSZipObject }[] = []

  if (isZip) {
    let zip: JSZip
    try {
      zip = await JSZip.loadAsync(await file.arrayBuffer())
    } catch {
      return ndjsonError(
        400,
        'Could not read the ZIP archive. Is it a valid WhatsApp export?'
      )
    }

    zip.forEach((path, entry) => {
      if (entry.dir) return
      if (/__MACOSX|\.DS_Store|\.nomedia/i.test(path)) return
      fileEntries.push({ name: path, entry })
    })

    txtName = pickChatTxtEntry(fileEntries.map((f) => f.name))
    if (!txtName) {
      return ndjsonError(
        400,
        'No chat .txt file found inside the ZIP. Please export the chat again and include the .txt file.'
      )
    }

    const txtEntry = zip.file(txtName)!
    const txtSize = zipEntrySize(txtEntry)
    if (txtSize > MAX_TXT_BYTES) {
      return ndjsonError(
        413,
        'Chat transcript inside the ZIP is too large (max 20 MB uncompressed).'
      )
    }
    try {
      chatText = (await readArchiveEntry(txtEntry, MAX_TXT_BYTES, ensureRequestActive)).toString('utf8')
    } catch (error) {
      if (req.signal.aborted) return ndjsonError(408, 'Import cancelled.')
      if (error instanceof ArchiveEntryTooLarge) {
        return ndjsonError(413, 'Chat transcript too large (max 20 MB uncompressed).')
      }
      return ndjsonError(400, 'The transcript inside the archive could not be read.')
    }
  } else {
    if (file.size > MAX_TXT_BYTES) {
      return ndjsonError(413, 'Chat transcript too large (max 20 MB uncompressed).')
    }
    chatText = await file.text()
  }

  if (req.signal.aborted) return ndjsonError(408, 'Import cancelled.')
  const parsed = parseWhatsAppText(chatText, { dateFormat, timezone })
  if (parsed.messages.length === 0) {
    return ndjsonError(
      422,
      'Could not parse any messages from this file. Make sure it is an unmodified WhatsApp chat export.'
    )
  }

  const title =
    (isZip && txtName ? guessTitleFromFilename(txtName) : '') ||
    guessTitleFromFilename(name)

  // ------------------------------------------------------------------
  // Phase 2 — persist + stream progress as NDJSON while saving.
  // ------------------------------------------------------------------
  let streamCancelled = false
  const cancelled = () => req.signal.aborted || streamCancelled
  const ensureActive = () => {
    if (cancelled()) throw new Error('Import cancelled')
  }

  const total = parsed.messages.length
  const encoder = new TextEncoder()

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false
      const send = (obj: Record<string, unknown>) => {
        if (closed || cancelled()) return
        try {
          controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'))
        } catch {
          closed = true
          streamCancelled = true
        }
      }

      const chatId = randomUUID().replaceAll('-', '')
      let committed = false
      let persisted = 0

      try {
        send({ type: 'start', name, chats: 1, messages: total })

        // Reserve an ID off-database. Staged media cannot be reached by a
        // visible chat until the transcript and aggregates commit together.
        ensureActive()

        // Extract media files (ZIP exports) — same handling as /api/import.
        const mediaMap = new Map<string, string>()
        const wanted = new Set<string>()
        for (const m of parsed.messages) {
          if (m.mediaName && (includeAudio || !isAudioName(m.mediaName))) wanted.add(m.mediaName.toLowerCase())
        }
        if (isZip) {
          const mediaCandidates = fileEntries.filter(
            (f) => f.name !== txtName &&
              !/\.txt$/i.test(f.name) &&
              wanted.has((f.name.split('/').pop() ?? f.name).toLowerCase())
          )
          let totalExtracted = 0 // zip-bomb guard: cumulative uncompressed bytes
          for (const f of mediaCandidates.slice(0, MAX_MEDIA_FILES)) {
            ensureActive()
            // Skip voice notes entirely when audio is excluded
            const base = f.name.split('/').pop() ?? f.name
            if ((!includeAudio && isAudioName(base)) || mediaMap.has(base.toLowerCase())) continue
            // Reject oversized entries BEFORE decompressing them into memory.
            const declared = zipEntrySize(f.entry)
            if (declared >= 0 && declared > MAX_ENTRY_BYTES) continue
            if (declared >= 0 && totalExtracted + declared > MAX_TOTAL_EXTRACT_BYTES) break
            try {
              const data = await readArchiveEntry(f.entry, Math.min(MAX_ENTRY_BYTES, MAX_TOTAL_EXTRACT_BYTES - totalExtracted), ensureActive)
              if (!data || data.length === 0 || data.length > MAX_ENTRY_BYTES) {
                continue
              }
              totalExtracted += data.length
              if (totalExtracted > MAX_TOTAL_EXTRACT_BYTES) break
              const stored = await saveMediaFile(chatId, base, data)
              mediaMap.set(base.toLowerCase(), stored)
              // Warm the video poster thumbnail (best effort, non-fatal)
              if (isVideoName(stored)) {
                await generateVideoPoster(chatId, stored).catch(
                  () => undefined
                )
              }
            } catch {
              // Skip unreadable entries
            }
          }
        }

        // Persist message rows chunk-by-chunk while streaming lines.
        // Audio-excluded imports blank the media reference of skipped files
        // (mediaPath/mediaName end up null) but keep every message row.
        const persistedMessages = includeAudio
          ? parsed.messages
          : parsed.messages.map((m: ParsedMessage) =>
              m.mediaName && isAudioName(m.mediaName)
                ? { ...m, mediaName: null }
                : m
            )
        const rowForMessage = (m: ParsedMessage, i: number) => {
          const stored = m.mediaName ? mediaMap.get(m.mediaName.toLowerCase()) : undefined
          const mediaName = stored ? stored.split('/').pop() ?? stored : m.mediaName
          return {
            chatId,
            idx: i,
            ts: m.ts,
            sender: m.sender,
            body: m.body.slice(0, 8000),
            type: m.type,
            mediaPath: stored ?? null,
            mediaName: mediaName ? mediaName.slice(0, 255) : null,
            pollOptions: m.pollOptions?.length ? JSON.stringify(m.pollOptions) : null,
          }
        }

        ensureActive()
        // Bound per-batch allocations and keep the archive invisible until
        // every message and the summary are committed. No slow file I/O runs
        // while the SQLite write transaction is held.
        await db.$transaction(async (tx) => {
          ensureActive()
          await tx.chat.create({ data: { id: chatId, title, isGroup: parsed.isGroup, sourceFile: name } })
          let lastEmit = 0
          for (let i = 0; i < persistedMessages.length; i += PERSIST_CHUNK) {
            ensureActive()
            const chunk = persistedMessages.slice(i, i + PERSIST_CHUNK)
            await tx.message.createMany({ data: chunk.map((m, j) => rowForMessage(m, i + j)) })
            persisted += chunk.length
            const now = Date.now()
            if (persisted === total || now - lastEmit >= EMIT_INTERVAL_MS) {
              lastEmit = now
              const m = chunk[chunk.length - 1]
              send({ type: 'progress', parsed: persisted })
              send({
                type: 'message',
                chat: title,
                sender: m.sender,
                time: formatTime(m.ts),
                body: snippet(m),
                kind: m.type,
              })
            }
          }
          ensureActive()
          await refreshChatAggregates(chatId, tx)
          ensureActive()
        }, { timeout: 120_000 })
        committed = true
        send({
          type: 'done', chatIds: [chatId], count: persisted,
          attachmentsAdded: mediaMap.size, missingAttachments: wanted.size - mediaMap.size,
        })
      } catch {
        if (!committed) {
          // The database transaction already rolled back. Delete only this
          // import's staged attachments; never delete an existing archive.
          await removeChatMedia(chatId).catch(() => {
            console.error('stream-import-media-cleanup-failed')
          })
        }
        if (!cancelled()) {
          console.error('stream-import-failed')
          send({
            type: 'error',
            message: 'Import failed. Please check the file and try again.',
          })
        }
      } finally {
        closed = true
        try {
          controller.close()
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      streamCancelled = true
    },
  })

  return new Response(stream, { headers: NDJSON_HEADERS })
}
