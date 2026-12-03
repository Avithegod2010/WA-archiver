/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import {
  buildSafePreviewHtml,
  detectDocumentFormat,
  documentPreviewModel,
  extractTextDocument,
  PDF_EXTRACTION_REASON,
  sanitizeDownloadName,
} from './documents'

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s)
const zip = (): Uint8Array => bytes('PK\u0003\u0004fake zip payload')

describe('detectDocumentFormat', () => {
  test('recognizes PDFs by magic even when the name lies', () => {
    const byName = detectDocumentFormat('invoice.pdf')
    expect(byName.format).toBe('pdf')
    expect(byName.safe).toBe(true)

    const byMagic = detectDocumentFormat('invoice.txt', bytes('%PDF-1.7 fake'))
    expect(byMagic.format).toBe('pdf')
    expect(byMagic.safe).toBe(true)
    expect(detectDocumentFormat('invoice.pdf', bytes('not a pdf')).safe).toBe(false)
  })

  test('recognizes ZIP-based office files and ebooks', () => {
    expect(detectDocumentFormat('report.docx', zip()).format).toBe('office')
    expect(detectDocumentFormat('sheet.xlsx', zip()).safe).toBe(true)
    expect(detectDocumentFormat('book.epub', zip()).format).toBe('ebook')
    expect(detectDocumentFormat('bundle.zip', zip()).format).toBe('archive')
    expect(detectDocumentFormat('report.docx', bytes('plain text')).safe).toBe(false)
  })

  test('recognizes plain text formats', () => {
    expect(detectDocumentFormat('notes.txt', bytes('hello')).format).toBe('text')
    expect(detectDocumentFormat('README.md').safe).toBe(true)
    expect(detectDocumentFormat('data.csv').format).toBe('text')
    expect(detectDocumentFormat('config.json').format).toBe('text')
  })

  test('blocks active content by extension', () => {
    for (const name of ['evil.svg', 'page.html', 'page.htm', 'payload.js', 'macro.vbs',
      'invoice.docm', 'sheet.xlsm', 'deck.pptm']) {
      const result = detectDocumentFormat(name)
      expect(result.safe).toBe(false)
      expect(result.reason).toBeTruthy()
    }
    expect(detectDocumentFormat('evil.svg', zip()).safe).toBe(false)
    expect(detectDocumentFormat('invoice.docm', zip()).format).toBe('macro')
  })

  test('blocks active markup sniffed from file bytes', () => {
    expect(detectDocumentFormat('notes.txt', bytes('<svg onload="alert(1)">')).safe).toBe(false)
    expect(detectDocumentFormat('notes.txt', bytes('<!doctype html><script>x()</script>')).safe).toBe(false)
  })

  test('unknown formats are not previewable', () => {
    expect(detectDocumentFormat('mystery.xyz').format).toBe('unknown')
    expect(detectDocumentFormat('mystery.xyz').safe).toBe(false)
  })
})

describe('extractTextDocument', () => {
  test('decodes UTF-8, strips controls and preserves line breaks', () => {
    const input = bytes('H\u00e9llo\u0007 world\u202e\nsecond\u0000 line\rtail')
    const result = extractTextDocument(input, 'notes.txt')
    expect(result.ok).toBe(true)
    expect(result.truncated).toBe(false)
    expect(result.text).toBe('H\u00e9llo world\nsecond line\ntail')
  })

  test('caps output and reports truncation', () => {
    const result = extractTextDocument(bytes('abcdefghij'), 'notes.txt', 4)
    expect(result.ok).toBe(true)
    expect(result.text).toBe('abcd')
    expect(result.truncated).toBe(true)
  })

  test('does not pretend to parse PDFs or binaries', () => {
    const pdf = extractTextDocument(bytes('%PDF-1.7 not text'), 'invoice.pdf')
    expect(pdf.ok).toBe(false)
    expect(pdf.reason).toBe(PDF_EXTRACTION_REASON)
    expect(extractTextDocument(zip(), 'report.docx').ok).toBe(false)
    expect(extractTextDocument(bytes('<script>x</script>'), 'evil.html').ok).toBe(false)
  })
})

describe('documentPreviewModel', () => {
  test('summarizes metadata and original message reference', () => {
    const model = documentPreviewModel({
      name: 'notes.txt',
      bytes: bytes('meeting notes'),
      size: 13,
      chatId: 'chat-7',
      sender: 'Alice',
      ts: '2026-01-02T03:04:05.000Z',
      messageId: 'msg-9',
      body: 'caption',
    })
    expect(model.format).toBe('text')
    expect(model.safe).toBe(true)
    expect(model.previewText).toBe('meeting notes')
    expect(model.meta.size).toBe(13)
    expect(model.meta.sizeLabel).toBe('13 B')
    expect(model.meta.chatId).toBe('chat-7')
    expect(model.meta.sender).toBe('Alice')
    expect(model.meta.dateLabel).toBe('2026-01-02T03:04:05.000Z')
    expect(model.meta.messageId).toBe('msg-9')
    expect(model.meta.messageBody).toBe('caption')
    expect(model.needsOcr).toBe(false)
    expect(model.meta.needsOcr).toBe(false)
  })

  test('flags PDF/images without extracted text for OCR', () => {
    const pdf = documentPreviewModel({ name: 'scan.pdf', size: 900 })
    expect(pdf.needsOcr).toBe(true)
    expect(pdf.previewText).toBe('')
    expect(pdf.meta.needsOcr).toBe(true)

    const photo = documentPreviewModel({ name: 'page.png' })
    expect(photo.needsOcr).toBe(true)
    expect(documentPreviewModel({ name: 'notes.txt' }).needsOcr).toBe(false)
  })

  test('does not treat the message caption as extracted file text', () => {
    const model = documentPreviewModel({ name: 'scan.pdf', body: 'invoice from Alice' })
    expect(model.previewText).toBe('')
    expect(model.meta.messageBody).toBe('invoice from Alice')
  })

  test('carries the block reason for active content', () => {
    const model = documentPreviewModel({ name: 'bad.svg' })
    expect(model.safe).toBe(false)
    expect(model.reason).toBeTruthy()
    expect(model.previewText).toBe('')
  })
})

describe('buildSafePreviewHtml', () => {
  test('escapes all five HTML metacharacters', () => {
    const html = buildSafePreviewHtml('<b>&"\'</b>')
    expect(html).toContain('&lt;b&gt;&amp;&quot;&#39;&lt;/b&gt;')
    expect(html).toContain('dir="auto"')
    expect(html).not.toContain('<b>')
  })

  test('never produces script tags or attacker attributes', () => {
    const html = buildSafePreviewHtml('</pre><script>alert(1)</script><img src=x onerror=alert(2)>', 'en')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<img')
    expect(html).toContain('lang="en"')
    expect(buildSafePreviewHtml('x', 'en" onload="bad').includes('onload')).toBe(false)
  })
})

describe('sanitizeDownloadName', () => {
  test('strips path separators and traversal segments', () => {
    expect(sanitizeDownloadName('../../etc/passwd')).toBe('passwd')
    expect(sanitizeDownloadName('..\\..\\Windows\\evil.txt')).toBe('evil.txt')
    expect(sanitizeDownloadName('C:\\Users\\me\\report.pdf')).toBe('report.pdf')
    expect(sanitizeDownloadName('%2e%2e%2fsecret.txt')).toBe('secret.txt')
  })

  test('strips control and bidi characters and caps length', () => {
    expect(sanitizeDownloadName('a\u0000\u202eb.pdf')).toBe('ab.pdf')
    const long = sanitizeDownloadName(`${'a'.repeat(200)}.pdf`)
    expect(long.length).toBeLessThanOrEqual(150)
    expect(long.endsWith('.pdf')).toBe(true)
    expect(sanitizeDownloadName('')).toBe('download')
  })
})
