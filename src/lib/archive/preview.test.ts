/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import { buildAdvancedPreview, canonicalMediaName, formatPreviewBytes } from './preview'
import type { MergeCandidateChat } from '../import-dedup'

const parsed = {
  messages: [
    { ts: new Date('2024-03-12T08:00:00Z'), sender: 'Alice', body: 'नमस्ते 🙏', type: 'text', mediaName: null },
    { ts: new Date('2024-03-13T08:00:00Z'), sender: 'Bob', body: '', type: 'image', mediaName: 'IMG_20240313.jpg' },
    { ts: new Date('2024-03-14T08:00:00Z'), sender: null, body: 'created group', type: 'system', mediaName: null },
  ],
  participants: ['Alice', 'Bob'],
  isGroup: false,
  dateOrder: 'dmy' as const,
  warnings: [{ code: 'date.ambiguous', message: '2 ambiguous dates' }],
  unparsedLines: ['Chat header'],
  detectedFormat: {
    order: 'dmy' as const, separator: '/' as const, clock: '24h' as const,
    hasSeconds: false, yearFormat: 'yyyy' as const, timezone: null, locale: null,
    ambiguousDates: 2, confidence: 'high' as const, description: 'DD/MM/YYYY · 24h · device time',
  },
}

const chats: MergeCandidateChat[] = [{
  id: 'c1', title: 'Alice and Bob', sourceFile: 'WhatsApp Chat with Alice and Bob.txt',
  messageCount: 5, firstAt: '2024-03-01T00:00:00.000Z', lastAt: '2024-03-10T00:00:00.000Z',
}]

describe('advanced import preview', () => {
  test('summarizes counts, dates, format and warnings', () => {
    const p = buildAdvancedPreview({
      parsed, fileName: 'WhatsApp Chat with Alice and Bob.txt',
      availableAttachments: ['IMG_20240313.jpg'], sourceBytes: 5000,
      existingChats: chats,
    })
    expect(p.title).toBe('Alice and Bob')
    expect(p.participants).toEqual(['Alice', 'Bob'])
    expect(p.totalMessages).toBe(3)
    expect(p.attachments).toBe(1)
    expect(p.firstAt).toBe('2024-03-12T08:00:00.000Z')
    expect(p.lastAt).toBe('2024-03-14T08:00:00.000Z')
    expect(p.interpretation).toContain('DD/MM/YYYY')
    expect(p.warnings.some((w) => w.code === 'date.ambiguous')).toBe(true)
    expect(p.warnings.some((w) => w.code === 'line.unparsed')).toBe(true)
    expect(p.existingMatches.length).toBeGreaterThan(0)
    expect(p.estimatedBytes).toBeGreaterThan(5000)
    expect(p.headline).toContain('3 messages')
  })

  test('reports missing attachments with collision-suffix normalization', () => {
    const p = buildAdvancedPreview({
      parsed, fileName: 'chat.txt', availableAttachments: ['IMG_20240313 (1).JPG'],
    })
    // Lowercase matching means the differently-cased available file counts.
    expect(p.missingAttachments).toEqual([])
    expect(canonicalMediaName('Photos/IMG_20240313 (1).JPG')).toBe('img_20240313.jpg')
  })

  test('flags missing attachments when no archive entry exists', () => {
    const p = buildAdvancedPreview({ parsed, fileName: 'chat.txt', availableAttachments: [] })
    expect(p.missingAttachments).toEqual(['img_20240313.jpg'])
    expect(p.warnings.some((w) => w.code === 'attachment.missing')).toBe(true)
  })

  test('handles empty and malformed parsed input safely', () => {
    const p = buildAdvancedPreview({
      parsed: { messages: [], participants: [], isGroup: false },
      fileName: 'empty.txt',
    })
    expect(p.totalMessages).toBe(0)
    expect(p.firstAt).toBeNull()
    expect(p.lastAt).toBeNull()
    expect(p.headline).toContain('0 messages')
  })

  test('formats byte sizes', () => {
    expect(formatPreviewBytes(0)).toBe('unknown')
    expect(formatPreviewBytes(512)).toBe('512 B')
    expect(formatPreviewBytes(2048)).toBe('2.0 KB')
    expect(formatPreviewBytes(3 * 1024 * 1024)).toBe('3.0 MB')
  })
})
