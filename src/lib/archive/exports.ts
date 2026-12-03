/**
 * Selective export helpers + standalone HTML hardening (v1.10 archive engine).
 *
 * Pure and isomorphic: no DOM, no fs, no React. The HTML helper only touches
 * the `<html>` opening tag and the document head — message markup is left
 * byte-for-byte intact.
 */

import type { SelectiveExportOptions } from './types'

/** Minimal message shape needed for selective export decisions. */
export interface SelectiveExportMessage {
  ts: Date | string
  sender?: string | null
  body?: string
  type?: string
  starred?: boolean
  mediaName?: string | null
  mediaPath?: string | null
}

const CSP_META =
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'">`

function tsToMs(value: Date | string): number {
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'number') return value
  if (typeof value === 'string') return Date.parse(value)
  return NaN
}

function stringSet(values: string[] | null | undefined): Set<string> | null {
  if (!Array.isArray(values)) return null
  return new Set(values.filter((v): v is string => typeof v === 'string'))
}

const NON_MEDIA_TYPES = new Set([
  'text',
  'system',
  'call',
  'deleted',
  'poll',
])

/**
 * A message matches when its type is explicitly requested, or when the
 * catch-all `media` type is requested and the message is non-text/non-system.
 */
function matchesMediaTypes(type: string, mediaTypes: string[] | null): boolean {
  if (!mediaTypes || mediaTypes.length === 0) return true
  const wanted = new Set(mediaTypes.map((t) => String(t).toLowerCase()))
  const actual = type.toLowerCase()
  if (wanted.has(actual)) return true
  return !NON_MEDIA_TYPES.has(actual) && wanted.has('media')
}

function isSystem(type: string): boolean {
  const t = type.toLowerCase()
  return t === 'system' || t === 'call'
}

/**
 * Filter messages by date range (inclusive), sender, starred flag, media type
 * and system-notice inclusion, then sort oldest → newest. Never mutates the
 * input array; the returned rows are the same object references.
 */
export function selectExportMessages<T extends SelectiveExportMessage>(
  messages: T[],
  options: SelectiveExportOptions
): T[] {
  const source = Array.isArray(messages) ? messages : []
  const opts = options ?? {}
  const fromMs =
    typeof opts.fromMs === 'number' && Number.isFinite(opts.fromMs)
      ? opts.fromMs
      : null
  const toMs =
    typeof opts.toMs === 'number' && Number.isFinite(opts.toMs)
      ? opts.toMs
      : null
  const senders = stringSet(opts.senders)
  const mediaTypes = Array.isArray(opts.mediaTypes)
    ? opts.mediaTypes.filter((t): t is string => typeof t === 'string')
    : null

  return source
    .filter((msg) => {
      if (!msg || typeof msg !== 'object') return false
      const at = tsToMs(msg.ts)
      if (fromMs !== null && !(at >= fromMs)) return false
      if (toMs !== null && !(at <= toMs)) return false
      const type = String(msg.type ?? 'text')
      if (isSystem(type) && opts.includeSystem !== true) return false
      const sender = msg.sender == null ? '' : String(msg.sender)
      if (senders !== null && sender && !senders.has(sender)) return false
      if (opts.starredOnly === true && msg.starred !== true) return false
      return matchesMediaTypes(type, mediaTypes)
    })
    .map((msg, index) => ({ msg, index, at: tsToMs(msg.ts) }))
    .sort((a, b) => {
      const av = Number.isNaN(a.at) ? Number.POSITIVE_INFINITY : a.at
      const bv = Number.isNaN(b.at) ? Number.POSITIVE_INFINITY : b.at
      return av - bv || a.index - b.index
    })
    .map((entry) => entry.msg)
}

function basename(path: string): string {
  const clean = path.replace(/\\/g, '/').split('/').pop() ?? ''
  return clean.trim()
}

function messageTs(value: Date | string): string {
  const at = tsToMs(value)
  if (!Number.isNaN(at) && new Date(at).toString() !== 'Invalid Date') {
    return new Date(at).toISOString()
  }
  return String(value)
}

/** Pretty JSON manifest of messages that actually reference an attachment. */
export function buildAttachmentManifest(
  messages: SelectiveExportMessage[]
): string {
  const attachments = (Array.isArray(messages) ? messages : [])
    .filter((msg) => {
      if (!msg || typeof msg !== 'object') return false
      return (
        String(msg.mediaPath ?? '').length > 0 ||
        String(msg.mediaName ?? '').length > 0
      )
    })
    .map((msg) => ({
      name: String(msg.mediaName ?? '') || basename(String(msg.mediaPath ?? '')),
      path: String(msg.mediaPath ?? ''),
      type: String(msg.type ?? 'text'),
      messageTs: messageTs(msg.ts),
      sender: msg.sender == null ? '' : String(msg.sender),
    }))

  return JSON.stringify(
    {
      version: 1,
      generatedAt: new Date().toISOString(),
      count: attachments.length,
      attachments,
    },
    null,
    2
  )
}

/* ------------------------------------------------------------------ */
/* HTML hardening                                                      */
/* ------------------------------------------------------------------ */

function escapeAttr(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function setHtmlAttr(tag: string, name: string, value: string): string {
  const attr = new RegExp(
    `(\\s)${name}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)`,
    'i'
  )
  if (attr.test(tag)) {
    return tag.replace(attr, (_match, space: string) =>
      `${space}${name}="${escapeAttr(value)}"`
    )
  }
  return tag.replace(/^<html\b/i, (open) => `${open} ${name}="${escapeAttr(value)}"`)
}

function hasCspMeta(html: string): boolean {
  return [...html.matchAll(/<meta\b[^>]*>/gi)].some((match) =>
    /http-equiv\s*=\s*["']?content-security-policy/i.test(match[0])
  )
}

/**
 * Add a restrictive CSP, `dir="auto"` (or the supplied direction) and an
 * optional escaped `lang` to a standalone exported HTML document. Idempotent:
 * applying it twice with the same arguments produces identical output.
 */
export function hardenExportHtml(
  html: string,
  lang?: string,
  dir?: 'ltr' | 'rtl' | 'auto'
): string {
  if (typeof html !== 'string' || html.length === 0) return html
  const direction = dir ?? 'auto'
  let out = html

  out = out.replace(/<html\b[^>]*>/i, (tag) => {
    let updated = setHtmlAttr(tag, 'dir', direction)
    if (typeof lang === 'string' && lang.length > 0) {
      updated = setHtmlAttr(updated, 'lang', lang)
    }
    return updated
  })

  if (!hasCspMeta(out)) {
    const head = /<head\b[^>]*>/i.exec(out)
    let at: number
    if (head) {
      at = head.index + head[0].length
      const after = out.slice(at)
      const charset = /<meta\b[^>]*\bcharset\b[^>]*>/i.exec(after)
      if (charset) at += charset.index + charset[0].length
    } else {
      const htmlTag = /<html\b[^>]*>/i.exec(out)
      at = htmlTag ? htmlTag.index + htmlTag[0].length : 0
    }
    out = `${out.slice(0, at)}\n${CSP_META}${out.slice(at)}`
  }

  return out
}
