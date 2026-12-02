/**
 * Encrypted backup envelope tests (v1.9.2).
 *
 * Covers the promise made in the UI: a wrong passphrase or a modified file
 * fails cleanly instead of producing partial data.
 */

/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import {
  decryptBackupText,
  encryptBackupText,
  isEncryptedBackup,
} from './backup-crypto'

const PASS = 'a-long-enough-backup-passphrase'
const JSON_BACKUP = JSON.stringify({
  version: 2,
  chats: [{ title: 'Family', messages: [{ body: 'hello' }] }],
})

describe('encrypted backup envelope', () => {
  test('round-trips and hides the plaintext', async () => {
    const envelope = await encryptBackupText(JSON_BACKUP, PASS)
    expect(isEncryptedBackup(envelope)).toBe(true)
    expect(envelope).not.toContain('Family')
    expect(envelope).not.toContain('chats')
    expect(await decryptBackupText(envelope, PASS)).toBe(JSON_BACKUP)
  }, 60_000)

  test('a wrong passphrase is rejected', async () => {
    const envelope = await encryptBackupText(JSON_BACKUP, PASS)
    await expect(decryptBackupText(envelope, 'not-the-passphrase')).rejects.toThrow()
  }, 60_000)

  test('a modified ciphertext is rejected', async () => {
    const parsed = JSON.parse(await encryptBackupText(JSON_BACKUP, PASS)) as {
      ct: string
    }
    const bytes = Buffer.from(parsed.ct, 'base64')
    bytes[bytes.length - 1] = bytes[bytes.length - 1] ^ 0xff
    const tampered = JSON.stringify({ ...parsed, ct: bytes.toString('base64') })
    await expect(decryptBackupText(tampered, PASS)).rejects.toThrow()
  }, 60_000)

  test('plain JSON is not mistaken for an envelope', () => {
    expect(isEncryptedBackup(JSON_BACKUP)).toBe(false)
    expect(isEncryptedBackup('not json')).toBe(false)
  })
})
