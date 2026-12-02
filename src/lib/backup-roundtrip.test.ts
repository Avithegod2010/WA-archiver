/**
 * Encrypted-backup restore integration (v1.9.2).
 *
 * Proves the whole path the UI promises: encrypt → wrong passphrase rejected →
 * decrypt → POST /api/backup imports the chats → a second import skips the
 * duplicate instead of duplicating messages.
 */

/// <reference types="bun-types" />
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { NextRequest } from 'next/server'
import { POST } from '@/app/api/backup/route'
import { db } from '@/lib/db'
import { decryptBackupText, encryptBackupText } from '@/lib/backup-crypto'
import { delSetting } from '@/lib/server-lock'

const PASS = 'a-long-enough-backup-passphrase'
const CHAT_ID = 'wav192restoretest'
const TITLE = 'v1.9.2 restore fixture'

function backupJson(): string {
  return JSON.stringify({
    version: 2,
    exportedAt: new Date().toISOString(),
    chats: [
      {
        id: CHAT_ID,
        title: TITLE,
        isGroup: false,
        sourceFile: 'fixture.zip',
        messages: [
          {
            id: `${CHAT_ID}-m1`,
            idx: 0,
            ts: '2026-01-02T03:04:05.000Z',
            sender: 'Fixture',
            body: 'round-trip message',
            type: 'text',
          },
        ],
      },
    ],
  })
}

function restoreRequest(body: string): NextRequest {
  return new NextRequest('http://localhost:3000/api/backup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  })
}

beforeAll(async () => {
  // The restore route must be reachable: disable any test lock left behind.
  await delSetting('lock:enabled')
  await db.chat.deleteMany({ where: { OR: [{ id: CHAT_ID }, { title: TITLE }] } })
})

afterAll(async () => {
  await db.chat.deleteMany({ where: { OR: [{ id: CHAT_ID }, { title: TITLE }] } })
  await delSetting('lock:enabled')
})

describe('encrypted backup → restore', () => {
  test('wrong passphrase is rejected before any import', async () => {
    const envelope = await encryptBackupText(backupJson(), PASS)
    await expect(decryptBackupText(envelope, 'wrong passphrase')).rejects.toThrow()
    const count = await db.chat.count({ where: { id: CHAT_ID } })
    expect(count).toBe(0)
  }, 60_000)

  test('correct passphrase restores chats and messages', async () => {
    const envelope = await encryptBackupText(backupJson(), PASS)
    const plain = await decryptBackupText(envelope, PASS)
    const res = await POST(restoreRequest(plain))
    expect(res.status).toBe(200)
    const out = (await res.json()) as {
      chatsCreated: number
      messagesImported: number
    }
    expect(out.chatsCreated).toBe(1)
    expect(out.messagesImported).toBe(1)

    const chat = await db.chat.findUnique({ where: { id: CHAT_ID } })
    expect(chat?.title).toBe(TITLE)
    const messages = await db.message.count({ where: { chatId: CHAT_ID } })
    expect(messages).toBe(1)
  }, 60_000)

  test('a second restore skips the duplicate chat', async () => {
    const envelope = await encryptBackupText(backupJson(), PASS)
    const plain = await decryptBackupText(envelope, PASS)
    const res = await POST(restoreRequest(plain))
    expect(res.status).toBe(200)
    const out = (await res.json()) as { chatsCreated: number; chatsSkipped: number }
    expect(out.chatsCreated).toBe(0)
    expect(out.chatsSkipped).toBe(1)
    expect(await db.message.count({ where: { chatId: CHAT_ID } })).toBe(1)
  }, 60_000)
})
