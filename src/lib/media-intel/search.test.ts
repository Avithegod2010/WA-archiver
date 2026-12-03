/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import {
  buildLocalIndex,
  groupSearchHits,
  searchLocalIndex,
  type BuildLocalIndexInput,
  type IndexEntry,
} from './search'

function sample(): BuildLocalIndexInput {
  return {
    media: [
      {
        id: 'm1',
        chatId: 'c1',
        chatTitle: 'Alice',
        mediaName: 'IMG_1.jpg',
        mediaPath: '/media/IMG_1.jpg',
        body: 'See https://example.com/docs for details',
        ts: '2024-01-02T00:00:00.000Z',
        sender: 'Alice',
        starred: true,
      },
      {
        id: 'm2',
        chatId: 'c2',
        body: 'plain message',
        ts: '2024-02-02T00:00:00.000Z',
      },
    ],
    metadata: {
      'c1::m1': {
        tags: ['receipt', 'invoice'],
        note: 'TOTAL 42',
        ocrText: 'TOTAL 42 OCR',
        documentText: 'invoice body',
      },
    },
    transcripts: { 'c1::m1': 'meeting transcript' },
  }
}

const entry = (key: string, source: IndexEntry['source'], text: string, ts = ''): IndexEntry => ({
  key,
  chatId: 'c1',
  source,
  text,
  ...(ts ? { ts } : {}),
})

describe('buildLocalIndex', () => {
  test('indexes every source with message metadata attached', () => {
    const entries = buildLocalIndex(sample())
    expect(entries.map((e) => e.source)).toEqual([
      'message', 'filename', 'ocr', 'document', 'tag', 'tag', 'note', 'transcript', 'link',
      'message',
    ])
    expect(entries[0]).toMatchObject({
      key: 'c1::m1',
      messageId: 'm1',
      chatId: 'c1',
      text: 'See https://example.com/docs for details',
      ts: '2024-01-02T00:00:00.000Z',
      sender: 'Alice',
    })
    expect(entries[4].text).toBe('receipt')
    expect(entries[5].text).toBe('invoice')
    expect(entries[8]).toMatchObject({ source: 'link', text: 'https://example.com/docs' })
    expect(entries.every((e) => e.key && e.text.trim())).toBe(true)
  })

  test('accepts metadata and transcripts keyed by bare message id', () => {
    const entries = buildLocalIndex({
      media: [{ id: 'm3', chatId: 'c1', mediaPath: 'C:\\media\\scan.pdf' }],
      metadata: { m3: { ocrText: 'bare ocr', note: 'bare note' } },
      transcripts: { m3: 'bare transcript' },
    })
    expect(entries.map((e) => e.source)).toEqual(['filename', 'ocr', 'note', 'transcript'])
    expect(entries[0].text).toBe('scan.pdf')
  })

  test('bounds every text to 5000 chars and skips empty values', () => {
    const entries = buildLocalIndex({
      media: [{ id: 'm4', chatId: 'c1', mediaName: 'long.txt' }],
      metadata: {
        'c1::m4': {
          ocrText: 'x'.repeat(6000),
          documentText: '',
          note: '   ',
          tags: ['', '  ', 'valid'],
        },
      },
      transcripts: { 'c1::m4': '' },
    })
    expect(entries.map((e) => e.source)).toEqual(['filename', 'ocr', 'tag'])
    expect(entries[1].text).toHaveLength(5000)
  })

  test('does not mutate its input and tolerates malformed data', () => {
    const input = sample()
    const before = JSON.stringify(input)
    buildLocalIndex(input)
    expect(JSON.stringify(input)).toBe(before)

    expect(buildLocalIndex(null as unknown as BuildLocalIndexInput)).toEqual([])
    expect(buildLocalIndex({ media: [null, {}, { id: 'x' }] } as unknown as BuildLocalIndexInput)).toEqual([])
    const odd = sample()
    odd.metadata = null as unknown as BuildLocalIndexInput['metadata']
    odd.transcripts = 'bad' as unknown as BuildLocalIndexInput['transcripts']
    expect(() => buildLocalIndex(odd)).not.toThrow()
  })
})

describe('searchLocalIndex', () => {
  test('matches case-insensitively across sources and preserves the entry', () => {
    const entries = buildLocalIndex(sample())
    const hits = searchLocalIndex(entries, 'tOtAl')
    expect(hits.map((h) => h.entry.source).sort()).toEqual(['note', 'ocr'])
    expect(hits[0].entry).toBe(entries.find((e) => e.source === 'note')!)
  })

  test('filters by chat, source and timestamp window', () => {
    const entries = buildLocalIndex(sample())
    expect(searchLocalIndex(entries, 'message', { chatIds: ['c1'] })).toEqual([])
    expect(searchLocalIndex(entries, 'message', { chatIds: ['c2'] }).map((h) => h.entry.chatId)).toEqual(['c2'])
    expect(searchLocalIndex(entries, 'TOTAL', { sources: ['ocr'] }).map((h) => h.entry.source)).toEqual(['ocr'])
    expect(searchLocalIndex(entries, 'TOTAL', {
      fromMs: Date.parse('2024-01-01T00:00:00.000Z'),
      toMs: Date.parse('2024-01-31T00:00:00.000Z'),
    })).toHaveLength(2)
    expect(searchLocalIndex(entries, 'TOTAL', { fromMs: Date.parse('2024-02-01T00:00:00.000Z') })).toEqual([])
  })

  test('scores earlier matches and source priority, deterministically', () => {
    const entries = [
      entry('a', 'message', 'later needle here'),
      entry('b', 'message', 'needle at the start'),
      entry('c', 'document', 'needle at the start'),
    ]
    const hits = searchLocalIndex(entries, 'needle')
    expect(hits.map((h) => h.entry.key)).toEqual(['b', 'a', 'c'])
    expect(hits[0].score).toBeGreaterThan(hits[1].score)
    expect(hits[1].score).toBeGreaterThan(hits[2].score)
    expect(searchLocalIndex(entries, 'needle')).toEqual(hits)

    // Equal match position: message outranks document.
    const tie = [
      entry('d', 'document', 'needle here'),
      entry('e', 'message', 'needle here'),
    ]
    expect(searchLocalIndex(tie, 'needle').map((h) => h.entry.key)).toEqual(['e', 'd'])
  })

  test('respects limit and caps results at 100 by default', () => {
    const entries = buildLocalIndex(sample())
    expect(searchLocalIndex(entries, 'TOTAL', { limit: 1 })).toHaveLength(1)
    expect(searchLocalIndex(entries, 'TOTAL', { limit: 0 })).toEqual([])

    const many = Array.from({ length: 150 }, (_, i) => entry(`k${i}`, 'message', 'findme', '2024-01-01'))
    expect(searchLocalIndex(many, 'findme')).toHaveLength(100)
    expect(searchLocalIndex(many, 'findme', { limit: 120 })).toHaveLength(120)
  })

  test('handles empty, long and pathological input', () => {
    const entries = [entry('x', 'message', 'y'.repeat(250))]
    expect(searchLocalIndex(entries, '')).toEqual([])
    expect(searchLocalIndex(entries, 'z'.repeat(250))).toEqual([])
    expect(searchLocalIndex(entries, 'y'.repeat(250))).toHaveLength(1)
    expect(searchLocalIndex(null as unknown as IndexEntry[], 'y')).toEqual([])
    expect(searchLocalIndex([null as unknown as IndexEntry], 'y')).toEqual([])

    const huge = new Array<IndexEntry>(200_001)
    huge[200_000] = entry('tail', 'message', 'tail-match')
    expect(searchLocalIndex(huge, 'tail-match')).toEqual([])
    huge[199_999] = entry('edge', 'message', 'tail-match')
    expect(searchLocalIndex(huge, 'tail-match')).toHaveLength(1)
  })
})

describe('groupSearchHits', () => {
  test('returns compact per-source counts in canonical order', () => {
    const hits = [
      { entry: entry('a', 'ocr', 'x'), score: 1 },
      { entry: entry('b', 'message', 'x'), score: 1 },
      { entry: entry('c', 'ocr', 'x'), score: 1 },
    ]
    const summary = groupSearchHits(hits)
    expect(summary.total).toBe(3)
    expect(summary.bySource).toEqual({ message: 1, ocr: 2 })
    expect(Object.keys(summary.bySource)).toEqual(['message', 'ocr'])
    expect(groupSearchHits([])).toEqual({ total: 0, bySource: {} })
  })
})
