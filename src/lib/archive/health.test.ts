/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import { analyzeHealth, type HealthInput } from './health'

function input(overrides: Partial<HealthInput> = {}): HealthInput {
  return {
    chats: [{ id: 'c1', title: 'Chat' }],
    messages: [
      {
        id: 'm1',
        chatId: 'c1',
        ts: '2026-01-01T10:00:00.000Z',
        sender: 'Alice',
        body: 'hello',
        type: 'text',
      },
    ],
    ...overrides,
  }
}

describe('analyzeHealth', () => {
  test('reports clean archives as ok with an info issue', () => {
    const report = analyzeHealth(input({ mediaFiles: [] }))
    expect(report.integrityStatus).toBe('ok')
    expect(report.chats).toBe(1)
    expect(report.messages).toBe(1)
    expect(report.issues.every((i) => i.severity === 'info')).toBe(true)
  })

  test('counts fingerprint duplicates from normalized stored fields', () => {
    const report = analyzeHealth(
      input({
        messages: [
          {
            id: 'm1',
            chatId: 'c1',
            ts: '2026-01-01T10:00:00.000Z',
            sender: 'Alice',
            body: '  hello   world ',
            type: 'text',
          },
          {
            id: 'm2',
            chatId: 'c1',
            ts: '2026-01-01T10:00:00.000Z',
            sender: 'alice',
            body: 'hello world',
            type: 'text',
          },
          {
            id: 'm3',
            chatId: 'c1',
            ts: '2026-01-02T10:00:00.000Z',
            sender: 'Alice',
            body: 'different',
            type: 'text',
          },
        ],
      })
    )
    expect(report.duplicateMessages).toBe(1)
    expect(report.integrityStatus).toBe('warning')
    expect(report.issues.some((i) => i.code === 'messages.duplicate' && i.severity === 'warning')).toBe(true)
  })

  test('detects missing media basenames and raises an error issue', () => {
    const report = analyzeHealth(
      input({
        messages: [
          {
            id: 'm1',
            chatId: 'c1',
            ts: '2026-01-01T10:00:00.000Z',
            mediaPath: 'media/photo.jpg',
            mediaName: 'photo.jpg',
            type: 'image',
          },
        ],
        mediaFiles: ['media/other.jpg'],
      })
    )
    expect(report.mediaReferences).toBe(1)
    expect(report.missingMedia).toBe(1)
    expect(report.integrityStatus).toBe('error')
    expect(report.issues.some((i) => i.code === 'media.missing' && i.severity === 'error')).toBe(true)
  })

  test('collapses numeric suffixes when counting duplicate media files', () => {
    const report = analyzeHealth(
      input({ mediaFiles: ['IMG.jpg', 'IMG_1.jpg', 'IMG_2.jpg', 'other.png'] })
    )
    expect(report.duplicateMediaFiles).toBe(2)
    expect(report.issues.some((i) => i.code === 'media.duplicate')).toBe(true)
  })

  test('counts parse warnings and carries timestamps / storage through', () => {
    const report = analyzeHealth(
      input({
        parseWarnings: [{ code: 'date.ambiguous', message: 'Ambiguous date' }],
        lastImportAt: '2026-01-01T00:00:00.000Z',
        lastVerifiedBackup: '2025-12-31T00:00:00.000Z',
        storageBytes: 4096,
      })
    )
    expect(report.parseWarnings).toBe(1)
    expect(report.lastSuccessfulImport).toBe('2026-01-01T00:00:00.000Z')
    expect(report.lastVerifiedBackup).toBe('2025-12-31T00:00:00.000Z')
    expect(report.storageBytes).toBe(4096)
    expect(report.integrityStatus).toBe('warning')
  })

  test('describes repairs without executing them and never mutates input', () => {
    const original = input({
      messages: [
        {
          id: 'm1',
          chatId: 'c1',
          ts: '2026-01-01T10:00:00.000Z',
          sender: 'Alice',
          body: 'hello',
        },
      ],
      mediaFiles: ['x.jpg'],
    })
    const snapshot = JSON.stringify(original)
    const report = analyzeHealth(original)
    expect(JSON.stringify(original)).toBe(snapshot)

    expect(report.repairs.map((r) => r.id)).toEqual([
      'vacuum',
      'relink-missing-media',
      'remove-duplicate-messages',
      'reparse-originals',
    ])
    expect(report.repairs.every((r) => r.requiresConfirmation)).toBe(true)
    expect(report.repairs.find((r) => r.id === 'remove-duplicate-messages')?.destructive).toBe(true)
    expect(report.repairs.find((r) => r.id === 'relink-missing-media')?.destructive).toBe(true)
    expect(report.repairs.find((r) => r.id === 'reparse-originals')?.destructive).toBe(true)
  })
})
