/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import {
  buildAttachmentManifest,
  hardenExportHtml,
  selectExportMessages,
  type SelectiveExportMessage,
} from './exports'

const messages: SelectiveExportMessage[] = [
  { ts: '2026-01-03T10:00:00.000Z', sender: 'Bob', body: 'late', type: 'text', starred: true },
  { ts: '2026-01-01T10:00:00.000Z', sender: 'Alice', body: 'early', type: 'text' },
  { ts: '2026-01-02T10:00:00.000Z', sender: 'Alice', body: 'photo', type: 'image', mediaPath: 'pics/a.jpg', mediaName: 'a.jpg' },
  { ts: '2026-01-02T11:00:00.000Z', sender: 'Bob', body: 'system', type: 'system' },
]

describe('selectExportMessages', () => {
  test('sorts chronologically without mutating the input', () => {
    const copy = [...messages]
    const out = selectExportMessages(messages, { includeSystem: true })
    expect(out.map((m) => m.body)).toEqual(['early', 'photo', 'system', 'late'])
    expect(messages).toEqual(copy)
  })

  test('excludes system notices by default', () => {
    const out = selectExportMessages(messages, {})
    expect(out.some((m) => m.type === 'system')).toBe(false)
  })

  test('applies date, sender, starred and media type filters', () => {
    const fromMs = Date.parse('2026-01-01T12:00:00.000Z')
    const toMs = Date.parse('2026-01-03T09:00:00.000Z')
    expect(
      selectExportMessages(messages, { fromMs, toMs }).map((m) => m.body)
    ).toEqual(['photo'])
    expect(
      selectExportMessages(messages, { senders: ['Bob'], includeSystem: true }).map((m) => m.body)
    ).toEqual(['system', 'late'])
    expect(selectExportMessages(messages, { starredOnly: true }).map((m) => m.body)).toEqual(['late'])
    expect(selectExportMessages(messages, { mediaTypes: ['image'] }).map((m) => m.body)).toEqual(['photo'])
    expect(selectExportMessages(messages, { mediaTypes: ['media'] }).map((m) => m.body)).toEqual(['photo'])
  })
})

describe('buildAttachmentManifest', () => {
  test('returns a pretty JSON manifest and skips rows without media', () => {
    const manifest = JSON.parse(buildAttachmentManifest(messages)) as {
      version: number
      generatedAt: string
      count: number
      attachments: Array<{ name: string; path: string; type: string; messageTs: string; sender: string }>
    }
    expect(manifest.version).toBe(1)
    expect(Number.isNaN(Date.parse(manifest.generatedAt))).toBe(false)
    expect(manifest.count).toBe(1)
    expect(manifest.attachments[0]).toEqual({
      name: 'a.jpg',
      path: 'pics/a.jpg',
      type: 'image',
      messageTs: '2026-01-02T10:00:00.000Z',
      sender: 'Alice',
    })
  })
})

describe('hardenExportHtml', () => {
  const doc = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Chat</title>
</head>
<body><div class="txt">hello &lt;b&gt;world&lt;/b&gt;</div></body>
</html>`

  test('inserts the CSP exactly once and sets dir=auto', () => {
    const once = hardenExportHtml(doc)
    expect(once).toContain(
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'">`
    )
    expect(once.match(/<html[^>]*dir="auto"/)).not.toBeNull()
    expect(once.indexOf('<meta charset')).toBeLessThan(
      once.indexOf('Content-Security-Policy')
    )
    expect(hardenExportHtml(once)).toBe(once)
    expect(once).toContain('hello &lt;b&gt;world&lt;/b&gt;')
  })

  test('respects a supplied direction and escapes attribute values', () => {
    const custom = hardenExportHtml(doc, 'he" onload="evil', 'rtl')
    expect(custom.match(/<html[^>]*dir="rtl"/)).not.toBeNull()
    expect(custom).toContain('lang="he&quot; onload=&quot;evil"')
    expect(custom).not.toContain('onload="evil')
    expect(hardenExportHtml(custom, 'he" onload="evil', 'rtl')).toBe(custom)
  })

  test('injects CSP into a document without a head element', () => {
    const bare = '<html><body>hi</body></html>'
    const out = hardenExportHtml(bare)
    expect(out).toContain('Content-Security-Policy')
    expect(hardenExportHtml(out)).toBe(out)
  })
})
