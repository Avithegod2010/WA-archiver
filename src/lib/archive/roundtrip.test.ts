/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import { buildWhatsAppText, type ExportMessage } from '../export-text'
import { parseWhatsAppText } from '../whatsapp-parser'

const at = (d: number, h = 12, m = 0) => new Date(2024, 2, d, h, m)

function roundTrip(messages: ExportMessage[]) {
  const text = buildWhatsAppText(messages)
  return parseWhatsAppText(text)
}

describe('export → re-import round-trip', () => {
  test('plain, multilingual and multiline text keeps body and sender', () => {
    const result = roundTrip([
      { ts: at(12, 9, 5), sender: 'Alice', body: 'नमस्ते 🙏', type: 'text', mediaName: null },
      { ts: at(12, 10), sender: 'آپ', body: 'سلام\nدوسری لائن', type: 'text', mediaName: null },
      { ts: at(13, 11), sender: 'Bob', body: 'line one\nline two\nline three', type: 'text', mediaName: null },
    ])
    expect(result.messages).toHaveLength(3)
    expect(result.messages[0].body).toBe('नमस्ते 🙏')
    expect(result.messages[1].body).toContain('دوسری لائن')
    expect(result.messages[2].body).toBe('line one\nline two\nline three')
    expect(result.participants).toContain('Alice')
  })

  test('special message types retain their classification', () => {
    const result = roundTrip([
      { ts: at(12), sender: 'Alice', body: 'This message was deleted', type: 'deleted', mediaName: null },
      { ts: at(12, 1), sender: 'Bob', body: 'Location: Home', type: 'location', mediaName: null },
      { ts: at(12, 2), sender: 'Alice', body: 'Contact: Dwight', type: 'contact', mediaName: null },
      { ts: at(12, 3), sender: 'Bob', body: 'POLL: Lunch?', type: 'poll', mediaName: null },
      { ts: at(12, 4), sender: null, body: 'created group', type: 'system', mediaName: null },
    ])
    const types = result.messages.map((m) => m.type)
    expect(types).toContain('deleted')
    expect(types).toContain('location')
    expect(types).toContain('contact')
    expect(types).toContain('poll')
    expect(types).toContain('system')
  })

  test('reactions fold back onto their target message', () => {
    const result = roundTrip([
      {
        ts: at(12, 9), sender: 'Alice', body: 'Lunch at 1?', type: 'text', mediaName: null,
        reactions: { '👍': ['Bob'] },
      },
    ])
    expect(result.messages).toHaveLength(1)
    expect(result.messages[0].reactions?.['👍']).toContain('Bob')
  })

  test('reply quotes are preserved as replyQuote', () => {
    const result = roundTrip([
      { ts: at(12, 9), sender: 'Alice', body: 'Original message', type: 'text', mediaName: null },
      {
        ts: at(12, 10), sender: 'Bob', body: 'Agreed', type: 'text', mediaName: null,
        replyTo: { sender: 'Alice', body: 'Original message' },
      },
    ])
    expect(result.messages.some((m) => m.replyQuote)).toBe(true)
  })

  test('explicit date-format overrides re-interpret ambiguous exports', () => {
    const text = '03/04/2024, 09:05 - Alice: hi\n04/05/2024, 09:05 - Alice: bye\n'
    const dmy = parseWhatsAppText(text)
    const mdy = parseWhatsAppText(text, { dateFormat: 'MM/DD/YYYY' })
    expect(dmy.messages[0].ts.getMonth()).toBe(3) // 3 April
    expect(mdy.messages[0].ts.getMonth()).toBe(2) // 3 March
  })

  test('missing years are inferred from an explicit defaultYear', () => {
    const text = '12/03, 14:23 - Alice: first\n13/03, 15:24 - Bob: second\n'
    const result = parseWhatsAppText(text, { defaultYear: 2021 })
    expect(result.messages).toHaveLength(2)
    expect(result.messages[0].ts.getFullYear()).toBe(2021)
    expect(result.warnings.some((w) => w.code === 'date.year-inferred')).toBe(true)
  })
})
