/**
 * v1.10 fingerprint + merge-preview regression suite.
 * Run: bun test src/lib/archive/fingerprint.test.ts
 */
/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import { makeMsgKey } from '../import-dedup'
import {
  attachmentFingerprint,
  buildMergePreview,
  messageFingerprint,
  normalizeBody,
  normalizeSender,
} from './fingerprint'
import type { FingerprintMessage } from './types'

const TS = '2026-01-02T03:04:05.000Z'

function msg(overrides: Partial<FingerprintMessage> = {}): FingerprintMessage {
  return { ts: TS, sender: 'Emma', body: 'hello world', type: 'text', ...overrides }
}

describe('messageFingerprint', () => {
  test('identical messages produce identical, version-prefixed keys', () => {
    const key = messageFingerprint(msg())
    expect(key).toMatch(/^v2:[0-9a-f]{16}$/)
    expect(messageFingerprint(msg())).toBe(key)
    expect(messageFingerprint(msg({ id: 'a' }))).toBe(key)
    expect(messageFingerprint(msg({ starred: true }))).toBe(key)
  })

  test('Date, ISO string and epoch-ms inputs converge to the same key', () => {
    const key = messageFingerprint(msg({ ts: TS }))
    expect(messageFingerprint(msg({ ts: new Date(TS) }))).toBe(key)
    expect(messageFingerprint(msg({ ts: Date.parse(TS) }))).toBe(key)
  })

  test('different ts, sender, body or type never collide', () => {
    const key = messageFingerprint(msg())
    expect(messageFingerprint(msg({ ts: '2026-01-02T03:04:06.000Z' }))).not.toBe(key)
    expect(messageFingerprint(msg({ sender: 'Someone else' }))).not.toBe(key)
    expect(messageFingerprint(msg({ body: 'hello there' }))).not.toBe(key)
    expect(messageFingerprint(msg({ type: 'image' }))).not.toBe(key)
  })

  test('body is case-sensitive: different bodies at the same timestamp stay distinct', () => {
    expect(messageFingerprint(msg({ body: 'Hello' }))).not.toBe(
      messageFingerprint(msg({ body: 'hello' }))
    )
  })

  test('body is capped at the stored 8000-character prefix', () => {
    expect(messageFingerprint(msg({ body: 'a'.repeat(9000) }))).toBe(
      messageFingerprint(msg({ body: 'a'.repeat(8000) }))
    )
  })
})

describe('normalizeBody / normalizeSender', () => {
  test('CRLF, tabs, NBSP, zero-width marks and NFC differences converge', () => {
    const a = 'café\r\nline\t two\u200B'
    const b = 'cafe\u0301\nline \u00A0two\u2060'
    expect(normalizeBody(a)).toBe('café line two')
    expect(normalizeBody(b)).toBe('café line two')
    expect(messageFingerprint(msg({ body: a }))).toBe(messageFingerprint(msg({ body: b })))
  })

  test('Unicode decimal digits fold to ASCII in bodies', () => {
    expect(normalizeBody('२०२६ ١٢٣ １２３')).toBe('2026 123 123')
    expect(messageFingerprint(msg({ body: 'page ١٢٣' }))).toBe(
      messageFingerprint(msg({ body: 'page 123' }))
    )
  })

  test('alias renames converge, longest alias wins, and prefixes do not match', () => {
    const aliases = [
      { alias: 'Emma', canonical: 'emily' },
      { alias: 'Emma Watson', canonical: 'emily' },
    ]
    expect(normalizeSender('Emma Watson', aliases)).toBe('emily')
    expect(normalizeSender('emma', aliases)).toBe('emily')
    expect(normalizeSender(' Emma (Work)', aliases)).toBe('emily')
    expect(messageFingerprint(msg({ sender: 'Emma' }), { aliases })).toBe(
      messageFingerprint(msg({ sender: 'emily' }), { aliases })
    )
    const scoped = [
      { alias: 'Jo', canonical: 'short' },
      { alias: 'Jo Smith', canonical: 'long' },
    ]
    expect(normalizeSender('Jo Smith', scoped)).toBe('long')
    expect(normalizeSender('John', scoped)).toBe('john')
  })

  test('trailing-segment aliases converge (regression)', () => {
    const aliases = [{ alias: 'Smith', canonical: 'smithfamily' }]
    expect(normalizeSender('John Smith', aliases)).toBe('smithfamily')
    expect(normalizeSender('Jo Smith', aliases)).toBe('smithfamily')
    expect(normalizeSender('Smith', aliases)).toBe('smithfamily')
    expect(messageFingerprint(msg({ sender: 'Jo Smith' }), { aliases })).toBe(
      messageFingerprint(msg({ sender: 'SmithFamily' }), { aliases })
    )
  })

  test('self labels normalize to one stable canonical sender', () => {
    const canonical = normalizeSender('You')
    expect(canonical).toBe('@self')
    for (const label of ['you', 'YOU', 'आप', 'آپ', 'நீங்கள்', 'तू']) {
      expect(normalizeSender(label)).toBe(canonical)
      expect(messageFingerprint(msg({ sender: label }))).toBe(
        messageFingerprint(msg({ sender: 'You' }))
      )
    }
  })

  test('null and mark-only senders normalize to an empty key', () => {
    expect(normalizeSender(null)).toBe('')
    expect(normalizeSender('\u200B\u200E')).toBe('')
    expect(messageFingerprint(msg({ sender: null }))).toBe(
      messageFingerprint(msg({ sender: '\u200B' }))
    )
  })

  test('media names normalize basenames and WhatsApp duplicate suffixes', () => {
    const a = messageFingerprint(msg({ type: 'image', mediaName: 'photo.jpg' }), { includeMedia: true })
    const b = messageFingerprint(
      msg({ type: 'image', mediaName: 'photos/photo (1).jpg' }),
      { includeMedia: true }
    )
    expect(a).toBe(b)
    expect(messageFingerprint(msg({ mediaName: 'other.jpg' }), { includeMedia: true })).not.toBe(a)
    // Without the option the media name is deliberately outside the key.
    expect(messageFingerprint(msg({ mediaName: 'other.jpg' }))).toBe(
      messageFingerprint(msg({ mediaName: 'photo.jpg' }))
    )
  })

  test('v1 falls back to the exact legacy makeMsgKey shape', () => {
    const legacy = msg({ body: 'a\r\n b' })
    const expected = makeMsgKey({
      ts: legacy.ts as string,
      sender: legacy.sender ?? '',
      body: legacy.body,
      type: legacy.type ?? '',
    })
    expect(messageFingerprint(legacy, { version: 1 })).toBe(expected)
    expect(expected).toMatch(/^[0-9a-f]{16}$/)
    expect(messageFingerprint(legacy, { version: 1 })).not.toBe(messageFingerprint(legacy))
  })
})

describe('attachmentFingerprint', () => {
  const HELLO_SHA = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'
  const EMPTY_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

  test('sha256 hex of a Uint8Array', async () => {
    expect(await attachmentFingerprint(new TextEncoder().encode('hello'))).toBe(HELLO_SHA)
  })

  test('sha256 hex of an ArrayBuffer', async () => {
    expect(await attachmentFingerprint(new TextEncoder().encode('hello').buffer)).toBe(HELLO_SHA)
  })

  test('respects a Uint8Array subarray view, not the whole backing buffer', async () => {
    const padded = new Uint8Array([0, ...new TextEncoder().encode('hello'), 0])
    expect(await attachmentFingerprint(padded.subarray(1, 6))).toBe(HELLO_SHA)
    expect(await attachmentFingerprint(new Uint8Array(0))).toBe(EMPTY_SHA)
  })
})

describe('buildMergePreview', () => {
  test('handles empty arrays', () => {
    const p = buildMergePreview([], [])
    expect(p.incomingCount).toBe(0)
    expect(p.duplicateCount).toBe(0)
    expect(p.newCount).toBe(0)
    expect(p.conflictCount).toBe(0)
    expect(p.conflicts).toEqual([])
    expect(p.exactMediaDuplicates).toBe(0)
    expect(p.overlapStart).toBeNull()
    expect(p.overlapEnd).toBeNull()
    expect(p.warnings).toEqual([])
  })

  test('counts duplicates against existing rows and new messages separately', () => {
    const old = [msg({ body: 'old one' }), msg({ ts: '2026-01-05T00:00:00.000Z', body: 'old two' })]
    const incoming = [
      msg({ body: 'old one' }), // exact duplicate
      msg({ ts: '2026-01-07T00:00:00.000Z', body: 'fresh' }),
    ]
    const p = buildMergePreview(old, incoming)
    expect(p.incomingCount).toBe(2)
    expect(p.duplicateCount).toBe(1)
    expect(p.newCount).toBe(1)
    expect(p.conflictCount).toBe(0)
  })

  test('de-dupes inside a single incoming batch', () => {
    const one = msg({ body: 'only once' })
    const p = buildMergePreview([], [one, { ...one }, msg({ body: 'different' })])
    expect(p.incomingCount).toBe(3)
    expect(p.duplicateCount).toBe(1)
    expect(p.newCount).toBe(2)
  })

  test('detects the overlapping date range of the two transcripts', () => {
    const old = [
      msg({ ts: '2026-01-01T00:00:00.000Z' }),
      msg({ ts: '2026-01-05T00:00:00.000Z' }),
    ]
    const incoming = [
      msg({ ts: '2026-01-03T00:00:00.000Z' }),
      msg({ ts: '2026-01-07T00:00:00.000Z' }),
    ]
    const p = buildMergePreview(old, incoming)
    expect(p.overlapStart).toBe('2026-01-03T00:00:00.000Z')
    expect(p.overlapEnd).toBe('2026-01-05T00:00:00.000Z')

    const disjoint = buildMergePreview(
      [msg({ ts: '2026-01-01T00:00:00.000Z' })],
      [msg({ ts: '2026-02-01T00:00:00.000Z' })]
    )
    expect(disjoint.overlapStart).toBeNull()
    expect(disjoint.overlapEnd).toBeNull()
  })

  test('flags the same timestamp and sender with a different body', () => {
    const existing = msg({ body: 'original text' })
    const incoming = msg({ body: 'edited text' })
    const p = buildMergePreview([existing], [incoming])
    expect(p.conflictCount).toBe(1)
    expect(p.conflicts[0].code).toBe('conflict.same-time-different-body')
    expect(p.conflicts[0].incoming).toBe(incoming)
    expect(p.conflicts[0].existing).toBe(existing)
  })

  test('flags the same body seen at a different time or sender', () => {
    const existing = msg({ ts: '2026-01-01T00:00:00.000Z', body: 'a distinctive sentence' })
    const incoming = msg({ ts: '2026-02-01T00:00:00.000Z', sender: 'Other', body: 'a distinctive sentence' })
    const p = buildMergePreview([existing], [incoming])
    expect(p.conflicts[0].code).toBe('conflict.cross-chat')
  })

  test('counts repeated attachment content hashes as exact media duplicates', () => {
    const a = 'a'.repeat(64)
    const b = 'b'.repeat(64)
    const p = buildMergePreview([], [], { mediaHashes: [a, a, b, a] })
    expect(p.exactMediaDuplicates).toBe(2)
    expect(buildMergePreview([], []).exactMediaDuplicates).toBe(0)
  })

  test('is safe with malformed rows, null senders and very large bodies', () => {
    const broken = {
      ts: 'not a date',
      sender: null,
      body: null,
      type: null,
    } as unknown as FingerprintMessage
    expect(() => messageFingerprint(broken)).not.toThrow()
    expect(messageFingerprint(broken)).toMatch(/^v2:[0-9a-f]{16}$/)
    expect(messageFingerprint(broken, { version: 1 })).toMatch(/^[0-9a-f]{16}$/)

    const huge = msg({
      ts: Number.MAX_VALUE,
      body: 'x'.repeat(50_000),
      sender: null,
    })
    const p = buildMergePreview([broken], [huge, broken])
    expect(p.incomingCount).toBe(2)
    expect(p.overlapStart).toBeNull()
    expect(p.overlapEnd).toBeNull()
    expect(p.warnings.some((w) => w.code === 'fingerprint.invalid-date')).toBe(true)
    expect(p.warnings.some((w) => w.code === 'fingerprint.body-truncated')).toBe(true)
  })

  test('does not mutate either transcript', () => {
    const old = [msg()]
    const incoming = [msg({ body: 'new text' })]
    const before = [JSON.stringify(old), JSON.stringify(incoming)]
    buildMergePreview(old, incoming)
    expect([JSON.stringify(old), JSON.stringify(incoming)]).toEqual(before)
  })
})
