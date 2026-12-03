/**
 * v1.13 — document metadata and safe preview helpers.
 *
 * Pure and dependency-free (no DOM, Node APIs or React) so the same code can
 * run in the browser, in tests and on the server. Nothing in here executes file
 * content: text decoding is opt-in and only happens for plain text formats,
 * and the HTML helper always escapes the input for a sandboxed iframe.
 */

/** Broad format groups used for filtering/preview decisions. */
export type DocumentFormat =
  | 'pdf'
  | 'text'
  | 'office'
  | 'ebook'
  | 'archive'
  | 'image'
  | 'html'
  | 'svg'
  | 'script'
  | 'macro'
  | 'unknown'

export interface DocumentDetection {
  format: DocumentFormat
  /** Lowercase extension without the leading dot; empty when absent. */
  ext: string
  safe: boolean
  reason?: string
}

export const PDF_EXTRACTION_REASON =
  'PDF text extraction requires an optional parser; use OCR for scanned pages'

const OFFICE_EXT = new Set(['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp'])
const TEXT_EXT = new Set(['txt', 'md', 'csv', 'tsv', 'json', 'xml', 'rtf'])
const MACRO_EXT = new Set(['docm', 'xlsm', 'pptm'])
const HTML_EXT = new Set(['htm', 'html', 'xhtml'])
const SCRIPT_EXT = new Set(['js', 'mjs', 'cjs', 'vbs', 'vbe'])
const EBOOK_EXT = new Set(['epub'])
const PDF_EXT = new Set(['pdf'])
const ARCHIVE_EXT = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz'])
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg'])
const ACTIVE_EXT = new Set<string>([
  ...MACRO_EXT, ...HTML_EXT, ...SCRIPT_EXT, 'svg', 'hta',
])

const ZIP_MAGICS = [
  [0x50, 0x4b, 0x03, 0x04], // local file header
  [0x50, 0x4b, 0x05, 0x06], // empty archive
  [0x50, 0x4b, 0x07, 0x08], // spanned archive
]
const GZIP_MAGIC = [0x1f, 0x8b]
const RAR_MAGIC = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07]
const SEVENZIP_MAGIC = [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG_MAGIC = [0xff, 0xd8, 0xff]

const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g
const BIDI_RE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g

function bytesOf(input?: Uint8Array | ArrayBuffer): Uint8Array | null {
  if (!input) return null
  if (input instanceof Uint8Array) return input
  if (typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer) {
    return new Uint8Array(input)
  }
  return null
}

function startsWith(bytes: Uint8Array, magic: number[], offset = 0): boolean {
  if (bytes.length < offset + magic.length) return false
  return magic.every((b, i) => bytes[offset + i] === b)
}

function isZip(bytes: Uint8Array): boolean {
  return ZIP_MAGICS.some((magic) => startsWith(bytes, magic))
}

function isArchive(bytes: Uint8Array): boolean {
  return (
    isZip(bytes) ||
    startsWith(bytes, GZIP_MAGIC) ||
    startsWith(bytes, RAR_MAGIC) ||
    startsWith(bytes, SEVENZIP_MAGIC) ||
    (bytes.length > 262 &&
      String.fromCharCode(...bytes.subarray(257, 262)) === 'ustar')
  )
}

function isImage(bytes: Uint8Array): boolean {
  return startsWith(bytes, PNG_MAGIC) || startsWith(bytes, JPEG_MAGIC)
}

function isPdf(bytes: Uint8Array): boolean {
  // %PDF — the common prefix is enough to identify the container.
  return startsWith(bytes, [0x25, 0x50, 0x44, 0x46])
}

/** ASCII/Latin-1 view of the header, used only for format sniffing. */
function headerOf(bytes: Uint8Array, limit = 512): string {
  const slice = bytes.subarray(0, limit)
  let out = ''
  for (let i = 0; i < slice.length; i++) out += String.fromCharCode(slice[i])
  return out
}

function hasActiveMarkup(header: string): boolean {
  return (
    /<script\b/i.test(header) ||
    /<svg\b/i.test(header) ||
    /<!doctype\s+html\b/i.test(header) ||
    /<html\b/i.test(header) ||
    /\bon(load|error|click|mouseover)\s*=/i.test(header)
  )
}

function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  const m = /\.([a-z0-9]+)\s*$/i.exec(base)
  return m ? m[1].toLowerCase() : ''
}

function blocked(format: DocumentFormat, reason: string, ext: string): DocumentDetection {
  return { format, ext, safe: false, reason }
}

function allowed(format: DocumentFormat, ext: string): DocumentDetection {
  return { format, ext, safe: true }
}

/**
 * Identify a document format from its filename and (optionally) its first
 * bytes. Magic bytes win over the extension, except that a known active
 * extension is always blocked: a `.svg` containing a PNG must not be treated
 * as a harmless image.
 */
export function detectDocumentFormat(
  name: string,
  bytes?: Uint8Array | ArrayBuffer,
): DocumentDetection {
  const ext = extensionOf(typeof name === 'string' ? name : '')
  const data = bytesOf(bytes)

  // Active content never gets a safe verdict, whatever the bytes claim.
  if (ACTIVE_EXT.has(ext)) {
    const format: DocumentFormat = MACRO_EXT.has(ext)
      ? 'macro'
      : HTML_EXT.has(ext)
        ? 'html'
        : SCRIPT_EXT.has(ext)
          ? 'script'
          : 'svg'
    const what = format === 'macro' ? 'macro-enabled Office' : format.toUpperCase()
    return blocked(format, `${what} files can contain active content; preview disabled`, ext)
  }

  if (data && isPdf(data)) return allowed('pdf', ext)

  if (data && isImage(data)) return allowed('image', ext)

  if (data && isArchive(data)) {
    if (isZip(data) && OFFICE_EXT.has(ext)) return allowed('office', ext)
    if (isZip(data) && EBOOK_EXT.has(ext)) return allowed('ebook', ext)
    if (!ext || ARCHIVE_EXT.has(ext) || OFFICE_EXT.has(ext) || EBOOK_EXT.has(ext)) {
      return allowed(OFFICE_EXT.has(ext) ? 'office' : EBOOK_EXT.has(ext) ? 'ebook' : 'archive', ext)
    }
    return blocked('archive', 'File signature does not match its extension', ext)
  }

  const header = data ? headerOf(data) : ''
  if (header && hasActiveMarkup(header)) {
    return blocked('svg', 'Active markup detected in file content; preview disabled', ext)
  }

  if (PDF_EXT.has(ext)) {
    if (data && !isPdf(data)) {
      return blocked('pdf', 'File signature does not match its extension', ext)
    }
    return allowed('pdf', ext)
  }
  if (TEXT_EXT.has(ext)) return allowed('text', ext)
  if (OFFICE_EXT.has(ext)) {
    if (data && !isZip(data)) {
      return blocked('office', 'Office file is missing its ZIP container signature', ext)
    }
    return allowed('office', ext)
  }
  if (EBOOK_EXT.has(ext)) {
    if (data && !isZip(data)) {
      return blocked('ebook', 'E-book file is missing its ZIP container signature', ext)
    }
    return allowed('ebook', ext)
  }
  if (ARCHIVE_EXT.has(ext)) {
    if (data && !isArchive(data)) {
      return blocked('archive', 'File signature does not match its extension', ext)
    }
    return allowed('archive', ext)
  }
  if (IMAGE_EXT.has(ext)) {
    if (data && !isImage(data)) {
      return blocked('image', 'File signature does not match its extension', ext)
    }
    return allowed('image', ext)
  }
  return blocked('unknown', 'Unrecognized document format; preview disabled', ext)
}

export interface ExtractedText {
  text: string
  truncated: boolean
  ok: boolean
  reason?: string
}

function extractFailed(reason: string): ExtractedText {
  return { text: '', truncated: false, ok: false, reason }
}

/** Clean decoded text: no control/bidi characters, stable line breaks. */
function cleanText(raw: string): string {
  return raw
    .replace(/^\ufeff/, '')
    .replace(CONTROL_RE, '')
    .replace(BIDI_RE, '')
    .replace(/\r\n?/g, '\n')
}

/**
 * Decode plain-text attachments locally. PDFs and binaries are never faked:
 * callers need an opt-in parser or OCR for those.
 */
export function extractTextDocument(
  bytes: Uint8Array | ArrayBuffer,
  name: string,
  maxChars = 20000,
): ExtractedText {
  const detection = detectDocumentFormat(name, bytes)
  if (detection.format === 'pdf') return extractFailed(PDF_EXTRACTION_REASON)
  if (!detection.safe || detection.format !== 'text') {
    return extractFailed('Only plain-text document formats can be extracted locally')
  }
  const data = bytesOf(bytes)
  if (!data) return extractFailed('No file bytes were provided for text extraction')

  let decoded: string
  try {
    decoded = new TextDecoder('utf-8', { fatal: false }).decode(data)
  } catch {
    return extractFailed('Text decoding is not available in this environment')
  }
  const cleaned = cleanText(decoded)
  const limit = Number.isFinite(maxChars) ? Math.max(0, Math.floor(maxChars)) : 20000
  return {
    text: cleaned.slice(0, limit),
    truncated: cleaned.length > limit,
    ok: true,
  }
}

export interface DocumentPreviewInput {
  name: string
  bytes?: Uint8Array | ArrayBuffer
  size?: number
  chatId?: string
  sender?: string | null
  ts?: string
  messageId?: string
  body?: string
}

export interface DocumentPreviewModel {
  format: DocumentFormat
  safe: boolean
  /** Only text decoded from file bytes ever lands here. */
  previewText: string
  reason?: string
  needsOcr: boolean
  meta: {
    name: string
    ext: string
    size?: number
    sizeLabel: string
    chatId?: string
    sender?: string | null
    ts?: string
    date: string
    dateLabel: string
    messageId?: string
    /** Original message caption — never presented as extracted file text. */
    messageBody: string
    needsOcr: boolean
  }
}

function humanSize(size: number): string {
  if (!Number.isFinite(size) || size < 0) return 'Unknown size'
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`
  return `${(size / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

function dateLabel(ts?: string): string {
  if (!ts) return ''
  const date = new Date(ts)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString()
}

/**
 * Pure summary for a document row. Never reads files on its own; when bytes
 * are supplied it uses the same opt-in plain-text extractor as search.
 */
export function documentPreviewModel(input: DocumentPreviewInput): DocumentPreviewModel {
  const name = typeof input.name === 'string' ? input.name : ''
  const detection = detectDocumentFormat(name, input.bytes)
  const size = typeof input.size === 'number' && Number.isFinite(input.size) ? input.size : undefined

  let previewText = ''
  let extractionReason: string | undefined
  if (detection.safe && detection.format === 'text' && input.bytes) {
    const extracted = extractTextDocument(input.bytes, name)
    if (extracted.ok) previewText = extracted.text
    else extractionReason = extracted.reason
  } else if (!detection.safe) {
    extractionReason = detection.reason
  }

  const needsOcr =
    (detection.format === 'pdf' || detection.format === 'image') && previewText.length === 0

  return {
    format: detection.format,
    safe: detection.safe,
    previewText,
    reason: extractionReason,
    needsOcr,
    meta: {
      name,
      ext: detection.ext,
      size,
      sizeLabel: size === undefined ? 'Unknown size' : humanSize(size),
      chatId: input.chatId,
      sender: input.sender ?? null,
      ts: input.ts,
      date: dateLabel(input.ts),
      dateLabel: dateLabel(input.ts),
      messageId: input.messageId,
      messageBody: input.body ? cleanText(input.body).slice(0, 500) : '',
      needsOcr,
    },
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Build a `<pre>` fragment for `iframe[srcDoc]` with `sandbox=""`.
 * Only a validated BCP-47-ish language tag may become an attribute — all text
 * is escaped, so raw input HTML can never introduce an element or attribute.
 */
export function buildSafePreviewHtml(text: string, lang?: string): string {
  const safeLang =
    typeof lang === 'string' && /^[a-zA-Z]{2,3}(?:-[a-zA-Z]{2,8})*$/.test(lang)
      ? ` lang="${lang}"`
      : ''
  return `<pre dir="auto"${safeLang}>${escapeHtml(typeof text === 'string' ? text : '')}</pre>`
}

/**
 * Filesystem-safe display/download name: basename only, no path separators,
 * control or bidi characters, capped at 150 characters.
 */
export function sanitizeDownloadName(name: string): string {
  let value = typeof name === 'string' ? name : ''
  // Peel encoded traversal attempts (%2e%2e%2f, %252e... etc.) before splitting.
  for (let pass = 0; pass < 3; pass++) {
    try {
      const decoded = decodeURIComponent(value)
      if (decoded === value) break
      value = decoded
    } catch {
      break
    }
  }
  value = value.split(/[\\/]+/).pop() ?? ''
  value = value
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[\\/]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+/, '')
    .trim()

  if (value.length > 150) {
    const ext = /\.[a-z0-9]{1,10}$/i.exec(value)?.[0] ?? ''
    value = `${value.slice(0, 150 - ext.length).replace(/[\s.]+$/, '')}${ext}`
  }
  return value || 'download'
}
