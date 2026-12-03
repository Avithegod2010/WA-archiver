/**
 * Advanced import preview — a pure, read-only summary shown before an import
 * is committed. It deliberately does no writes and throws on nothing.
 */

import {
  findMergeCandidates,
  type ImportMergeCandidate,
  type MergeCandidateChat,
} from '../import-dedup'
import { describeTimestampFormat } from './datetime'
import type {
  ArchiveWarning,
  DetectedTimestampFormat,
} from './types'

export interface PreviewParsedMessage {
  ts: Date | string
  sender: string | null
  body: string
  type: string
  mediaName?: string | null
}

export interface PreviewParsed {
  messages: PreviewParsedMessage[]
  participants: string[]
  isGroup: boolean
  dateOrder?: 'dmy' | 'mdy' | 'ymd'
  warnings?: ArchiveWarning[]
  unparsedLines?: string[]
  detectedFormat?: DetectedTimestampFormat | null
  ambiguousDates?: number
}

export interface AdvancedImportPreview {
  title: string
  participants: string[]
  isGroup: boolean
  totalMessages: number
  attachments: number
  missingAttachments: string[]
  firstAt: string | null
  lastAt: string | null
  estimatedBytes: number
  detectedFormat: DetectedTimestampFormat | null
  interpretation: string
  warnings: ArchiveWarning[]
  unparsedLines: string[]
  existingMatches: ImportMergeCandidate[]
  /** Human-readable one-line summary for the dialog header. */
  headline: string
}

function basename(name: string): string {
  return name.replace(/\\/g, '/').split('/').pop() ?? name
}

/** Strip collision suffixes WhatsApp adds when a filename repeats. */
export function canonicalMediaName(name: string): string {
  return basename(name)
    .toLowerCase()
    .replace(/\s*\(\d+\)(?=\.[^.]+$)/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .normalize('NFC')
}

export interface BuildAdvancedPreviewInput {
  parsed: PreviewParsed
  fileName: string
  title?: string
  /** Names/paths of attachments available in the export archive. */
  availableAttachments?: string[]
  /** Known attachment sizes in bytes, keyed by canonical name. */
  attachmentSizes?: Record<string, number>
  existingChats?: MergeCandidateChat[]
  /** Byte size of the source file, used for the storage estimate. */
  sourceBytes?: number
}

export function buildAdvancedPreview(input: BuildAdvancedPreviewInput): AdvancedImportPreview {
  const { parsed, fileName } = input
  const messages = Array.isArray(parsed.messages) ? parsed.messages : []

  let firstMs = Number.POSITIVE_INFINITY
  let lastMs = Number.NEGATIVE_INFINITY
  const referenced = new Set<string>()
  const attachments: string[] = []
  for (const m of messages) {
    const ms = new Date(m.ts).getTime()
    if (Number.isFinite(ms)) {
      if (ms < firstMs) firstMs = ms
      if (ms > lastMs) lastMs = ms
    }
    const name = m.mediaName ?? (m.type && m.type !== 'text' && m.type !== 'system' ? m.body : null)
    if (name && typeof name === 'string' && name.trim()) {
      attachments.push(name.trim())
      referenced.add(canonicalMediaName(name))
    }
  }

  const available = new Set((input.availableAttachments ?? []).map(canonicalMediaName))
  const missingAttachments = [...referenced].filter((name) => !available.has(name)).sort()
  const warnings = [...(parsed.warnings ?? [])]
  if (missingAttachments.length > 0) {
    warnings.push({
      code: 'attachment.missing',
      message: `${missingAttachments.length} attachment${missingAttachments.length === 1 ? '' : 's'} referenced in the transcript are missing from the archive.`,
      detail: missingAttachments.slice(0, 8).join(', '),
    })
  }
  const unparsedLines = parsed.unparsedLines ?? []
  if (unparsedLines.length > 0) {
    warnings.push({
      code: 'line.unparsed',
      message: `${unparsedLines.length} source line${unparsedLines.length === 1 ? '' : 's'} could not be interpreted and were preserved as-is.`,
    })
  }

  let attachmentBytes = 0
  for (const [name, size] of Object.entries(input.attachmentSizes ?? {})) {
    if (referenced.has(canonicalMediaName(name)) && Number.isFinite(size)) {
      attachmentBytes += Math.max(0, size)
    }
  }
  // 1.4x accounts for SQLite row overhead and indices.
  const estimatedBytes = Math.ceil((input.sourceBytes ?? 0) + attachmentBytes) +
    Math.ceil(messages.length * 120 * 1.4)

  const format = parsed.detectedFormat ?? null
  const interpretation = format
    ? describeTimestampFormat(format)
    : parsed.dateOrder
      ? `${parsed.dateOrder.toUpperCase()} · 24h · device time`
      : 'Unknown date format · review before importing'

  const existingMatches = findMergeCandidates({
    title: input.title ?? '',
    sourceFile: fileName,
    chats: input.existingChats ?? [],
  })

  const firstAt = Number.isFinite(firstMs) ? new Date(firstMs).toISOString() : null
  const lastAt = Number.isFinite(lastMs) ? new Date(lastMs).toISOString() : null
  const title =
    input.title?.trim() ||
    fileName
      .replace(/\.(txt|zip)$/i, '')
      .replace(/^whatsapp chat with /i, '')
      .trim() ||
    'Imported Chat'
  const headline =
    `${messages.length.toLocaleString()} message${messages.length === 1 ? '' : 's'}` +
    ` · ${attachments.length} attachment${attachments.length === 1 ? '' : 's'}` +
    (existingMatches.length ? ` · ${existingMatches.length} possible existing conversation${existingMatches.length === 1 ? '' : 's'}` : '')

  return {
    title,
    participants: [...(parsed.participants ?? [])],
    isGroup: Boolean(parsed.isGroup),
    totalMessages: messages.length,
    attachments: attachments.length,
    missingAttachments,
    firstAt,
    lastAt,
    estimatedBytes,
    detectedFormat: format,
    interpretation,
    warnings,
    unparsedLines: [...unparsedLines],
    existingMatches,
    headline,
  }
}

/** Format bytes for the preview without pulling in a UI dependency. */
export function formatPreviewBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'unknown'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}
