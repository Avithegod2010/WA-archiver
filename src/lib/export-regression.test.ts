/// <reference types="bun-types" />
import { expect, test } from 'bun:test'
import { buildWhatsAppText, safeFileTitle, type ExportMessage } from './export-text'
import { verifyRoundTrip } from './export-verify'

const base: ExportMessage = {
  ts: new Date(2024, 2, 13, 9, 5),
  type: 'text',
  mediaName: null,
  sender: 'Alice',
  body: 'Reply',
}

test('Unicode at each TXT and filename boundary survives UTF-8 encoding', async () => {
  const messages = [{
    ...base,
    body: 'a'.repeat(159) + '😀',
    reactions: { '👍': ['Bob'] },
    replyTo: { sender: 'b'.repeat(99) + '😀', body: 'c'.repeat(198) + '😀 rest' },
  }]
  const text = await new Blob([buildWhatsAppText(messages)]).text()
  expect(text).not.toContain('�')
  expect(text).toContain('😀')
  expect(verifyRoundTrip(messages, text)).toMatchObject({ reactionsMatched: 1, repliesMatched: 1 })
  expect(safeFileTitle('a'.repeat(79) + '𐐀')).toBe('a'.repeat(79))
})

test('verification rejects quotes that only match the first forty characters', () => {
  const quote = 'a'.repeat(40)
  const messages = [{ ...base, replyTo: { sender: 'Bob', body: quote + ' original' } }]
  const wrong = buildWhatsAppText([{ ...base, replyTo: { sender: 'Bob', body: quote + ' different' } }])
  expect(verifyRoundTrip(messages, wrong).repliesMatched).toBe(0)
})

test('verification does not double-count a recovered reaction', () => {
  const messages = [{ ...base, reactions: { '👍': ['Bob', 'Bob'] } }]
  expect(verifyRoundTrip(messages, buildWhatsAppText(messages))).toMatchObject({
    reactionsTotal: 2, reactionsMatched: 1,
  })
})

test('deleted reply preserves both deleted classification and reply quote', () => {
  const messages = [{ ...base, type: 'deleted', replyTo: { sender: 'Bob', body: 'Original' } }]
  expect(verifyRoundTrip(messages, buildWhatsAppText(messages))).toMatchObject({
    typeMatched: 1, repliesMatched: 1,
  })
})

test('a lossy document reply and its reactions get separate fidelity counts', () => {
  const messages = [{ ...base, type: 'document', body: 'Proposal',
    replyTo: { sender: 'Bob', body: 'Original' }, reactions: { '👍': ['Bob'] },
  }]
  expect(verifyRoundTrip(messages, buildWhatsAppText(messages))).toMatchObject({
    typeMatched: 0, repliesMatched: 1, reactionsMatched: 1,
  })
})
