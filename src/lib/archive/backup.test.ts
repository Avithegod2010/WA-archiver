/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import { planRestore, selectiveBackupJson, verifyBackupJson } from './backup'

function sampleChats() {
  return [
    {
      id: 'chat-a',
      title: 'Alpha',
      sourceFile: 'alpha.zip',
      messages: [
        {
          id: 'm1',
          ts: '2026-01-01T10:00:00.000Z',
          sender: 'Alice',
          body: 'hello',
          type: 'text',
        },
        {
          id: 'm2',
          ts: '2026-01-02T10:00:00.000Z',
          sender: 'Bob',
          body: 'photo',
          type: 'image',
          starred: true,
          mediaPath: 'images/photo.jpg',
        },
      ],
    },
  ]
}

function backupText(version: number, chats: unknown[] = sampleChats()): string {
  return JSON.stringify({
    version,
    exportedAt: '2026-01-03T00:00:00.000Z',
    appVersion: 'x',
    chats,
  })
}

describe('verifyBackupJson', () => {
  for (const version of [1, 2, 3]) {
    test(`accepts backup version ${version}`, () => {
      const result = verifyBackupJson(backupText(version))
      expect(result.ok).toBe(true)
      expect(result.version).toBe(version)
      expect(result.format).toBe('json')
      expect(result.chats).toBe(1)
      expect(result.messages).toBe(2)
      expect(result.issues).toEqual([])
      expect(result.checksum).toMatch(/^[0-9a-f]{64}$/)
    })
  }

  test('checksum is stable across whitespace and key order', () => {
    const a = backupText(2)
    const b = JSON.stringify(
      JSON.parse(a),
      null,
      2
    )
    expect(verifyBackupJson(a).checksum).toBe(verifyBackupJson(b).checksum)
  })

  test('detects encrypted envelope and warns that it needs decrypting', () => {
    const text = JSON.stringify({
      waArchiverEncrypted: true,
      v: 1,
      kdf: 'PBKDF2-SHA256',
      salt: 'c2FsdA==',
      iv: 'aXY=',
      ct: 'Y3Q=',
    })
    const result = verifyBackupJson(text)
    expect(result.format).toBe('encrypted')
    expect(result.warnings.some((w) => w.message === 'Encrypted backup — decrypt before verification')).toBe(true)
    expect(result.issues).toEqual([])
  })

  test('detects wa-sync envelope', () => {
    const text = JSON.stringify({
      magic: 'wa-sync',
      v: 1,
      salt: 'c2FsdA==',
      iv: 'aXY=',
      ct: 'Y3Q=',
    })
    const result = verifyBackupJson(text)
    expect(result.format).toBe('sync')
    expect(result.warnings.some((w) => w.code === 'backup.encrypted')).toBe(true)
  })

  test('never throws on malformed or truncated JSON', () => {
    for (const text of ['{', '{"chats": [', 'not json', '', 'null']) {
      expect(() => verifyBackupJson(text)).not.toThrow()
      expect(verifyBackupJson(text).ok).toBe(false)
    }
    const truncated = verifyBackupJson('{"version": 2, "chats": [')
    expect(truncated.issues.some((w) => w.code === 'json.invalid')).toBe(true)
    expect(truncated.issues.some((w) => w.code === 'json.truncated')).toBe(true)
  })

  test('flags traversal and absolute media paths', () => {
    const chats = sampleChats()
    ;(chats[0].messages[0] as Record<string, unknown>).mediaPath = '../private/secret.jpg'
    ;(chats[0].messages[1] as Record<string, unknown>).mediaPath = 'C:\\private\\secret.jpg'
    const result = verifyBackupJson(backupText(2, chats))
    expect(result.ok).toBe(false)
    expect(result.issues.filter((w) => w.code === 'message.unsafeMediaPath')).toHaveLength(2)
  })

  test('flags duplicate ids, bad timestamps, oversized bodies and bad structure', () => {
    const chats = sampleChats()
    const first = chats[0] as Record<string, unknown>
    first.id = 'chat-dup'
    const messages = first.messages as Array<Record<string, unknown>>
    messages[1].id = 'm1'
    messages[0].ts = 'not-a-date'
    messages[0].body = 'x'.repeat(8001)
    const result = verifyBackupJson(backupText(2, [chats[0], structuredClone(chats[0])]))
    const codes = result.issues.map((w) => w.code)
    expect(codes).toContain('message.duplicateId')
    expect(codes).toContain('chat.duplicateId')
    expect(codes).toContain('message.invalidTimestamp')
    expect(codes).toContain('message.bodyTooLong')
    expect(result.ok).toBe(false)

    const noChats = verifyBackupJson(JSON.stringify({ version: 2 }))
    expect(noChats.issues.some((w) => w.code === 'backup.chatsNotArray')).toBe(true)
  })

  test('unknown versions are warnings, not fatal issues', () => {
    const result = verifyBackupJson(backupText(9))
    expect(result.ok).toBe(true)
    expect(result.version).toBe(9)
    expect(result.issues).toEqual([])
    expect(result.warnings.some((w) => w.code === 'backup.versionUnknown')).toBe(true)
  })
})

describe('planRestore', () => {
  const chats = [
    {
      id: 'chat-a',
      title: 'Alpha',
      sourceFile: 'alpha.zip',
      messages: [
        { id: 'm1', ts: '2026-01-01T10:00:00.000Z', sender: 'Alice', body: 'a', type: 'text' },
        { id: 'm2', ts: '2026-01-02T10:00:00.000Z', sender: 'Bob', body: 'b', type: 'image', starred: true },
      ],
    },
    {
      id: 'chat-b',
      title: 'Beta',
      sourceFile: 'beta.zip',
      messages: [
        { id: 'm3', ts: '2026-01-03T10:00:00.000Z', sender: 'Alice', body: 'c', type: 'text' },
      ],
    },
  ]

  test('creates new chats and skips chats already present', () => {
    const plan = planRestore({ version: 2, chats }, [{ id: 'chat-a', title: 'Alpha' }])
    expect(plan.chatsToCreate).toEqual(['chat-b'])
    expect(plan.chatsToSkip).toEqual(['chat-a'])
    expect(plan.messagesToRestore).toBe(1)
    expect(plan.messagesToSkip).toBe(2)
    expect(plan.selectedMessages).toBe(3)
  })

  test('applies chat, date, sender, starred and media filters', () => {
    const plan = planRestore(
      { version: 2, chats },
      [{ id: 'chat-a', title: 'Alpha' }],
      {
        chatIds: ['chat-a', 'chat-b'],
        fromMs: Date.parse('2026-01-01T12:00:00.000Z'),
        senders: ['Bob'],
        includeStarredOnly: true,
        mediaTypes: ['image'],
      }
    )
    expect(plan.selectedMessages).toBe(1)
    expect(plan.messagesToRestore).toBe(0)
    expect(plan.messagesToSkip).toBe(3)
  })

  test('invalid backup produces a warning and no writes', () => {
    const plan = planRestore({ nope: true }, [])
    expect(plan.chatsToCreate).toEqual([])
    expect(plan.warnings.some((w) => w.code === 'restore.invalidBackup')).toBe(true)
  })
})

describe('selectiveBackupJson', () => {
  test('filters chats and messages while preserving other top-level fields', () => {
    const input = backupText(2, [
      {
        id: 'chat-a',
        title: 'Alpha',
        messages: [{ id: 'm1', ts: '2026-01-01T10:00:00.000Z', sender: 'Alice', body: 'a', type: 'text' }],
      },
      {
        id: 'chat-b',
        title: 'Beta',
        messages: [
          { id: 'm2', ts: '2026-01-02T10:00:00.000Z', sender: 'Bob', body: 'b', type: 'text' },
          { id: 'm3', ts: '2026-01-03T10:00:00.000Z', sender: 'Alice', body: 'c', type: 'image', starred: true },
        ],
      },
    ])
    const out = selectiveBackupJson(input, {
      chatIds: ['chat-b'],
      fromMs: Date.parse('2026-01-02T12:00:00.000Z'),
      senders: ['Alice'],
      includeStarredOnly: true,
      mediaTypes: ['image'],
    })
    const parsed = JSON.parse(out) as {
      version: number
      appVersion: string
      chats: Array<{ id: string; messages: Array<{ id: string }> }>
    }
    expect(parsed.version).toBe(2)
    expect(parsed.appVersion).toBe('x')
    expect(parsed.chats).toHaveLength(1)
    expect(parsed.chats[0].id).toBe('chat-b')
    expect(parsed.chats[0].messages.map((m) => m.id)).toEqual(['m3'])
    expect(out).not.toContain('\n')
  })

  test('returns invalid input unchanged', () => {
    expect(selectiveBackupJson('{oops', {})).toBe('{oops')
    expect(selectiveBackupJson('{"foo":1}', {})).toBe('{"foo":1}')
  })
})
