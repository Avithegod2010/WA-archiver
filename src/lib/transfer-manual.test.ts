/**
 * Regression tests for the v1.9.2 transfer rewrite.
 *
 * The important properties:
 *   • the retired `WAARCHIVER1.` format is DETECTED but never decoded;
 *   • the supported path is an encrypted envelope that contains no plaintext;
 *   • a wrong passphrase and a tampered ciphertext both fail closed;
 *   • the SHA-256 fingerprint is stable and correctly formatted.
 */

/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import {
  LEGACY_PAIRING_PREFIX,
  formatFingerprint,
  legacyPairingNotice,
  looksLikeLegacyPairingCode,
  sha256Hex,
  transferFileName,
} from './transfer-manual'
import {
  decryptFromSyncFile,
  encryptToSyncFile,
  isSyncEnvelope,
} from './sync-crypto'

const PASS = 'correct horse battery staple'

describe('legacy pairing codes', () => {
  test('detects the retired prefix anywhere in text', () => {
    expect(looksLikeLegacyPairingCode(`${LEGACY_PAIRING_PREFIX}eyJhIjoxfQ`)).toBe(true)
    expect(
      looksLikeLegacyPairingCode('scan this: WAARCHIVER1.abc.def\nthanks')
    ).toBe(true)
  })

  test('does not flag normal text or empty input', () => {
    expect(looksLikeLegacyPairingCode('')).toBe(false)
    expect(looksLikeLegacyPairingCode('WAARCHIVER2.abc')).toBe(false)
    expect(looksLikeLegacyPairingCode('{"magic":"wa-sync"}')).toBe(false)
  })

  test('the guidance names rotation and never offers to decode', () => {
    const notice = legacyPairingNotice()
    expect(notice.steps.length).toBeGreaterThanOrEqual(3)
    expect(notice.steps.join(' ')).toMatch(/rotate/i)
    expect(notice.summary).toMatch(/base64/i)
  })
})

describe('fingerprints', () => {
  test('SHA-256 matches the published test vector', async () => {
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    )
  })

  test('formats a hex digest in 8-character groups', () => {
    const hex = 'a'.repeat(64)
    expect(formatFingerprint(hex)).toBe(
      'aaaaaaaa aaaaaaaa aaaaaaaa aaaaaaaa aaaaaaaa aaaaaaaa aaaaaaaa aaaaaaaa'
    )
  })

  test('file names are dated and use .wasync', () => {
    expect(transferFileName(new Date('2026-12-03T10:00:00Z'))).toBe(
      'wa-archiver-transfer-2026-12-03.wasync'
    )
  })
})

describe('encrypted transfer envelope', () => {
  test('round-trips JSON, including non-ASCII message text', async () => {
    const json = JSON.stringify({
      version: 2,
      chats: [{ title: 'अनिश — परिवार', messages: [{ body: 'नमस्ते 🙏' }] }],
    })
    const envelope = await encryptToSyncFile(json, PASS)
    expect(isSyncEnvelope(JSON.parse(envelope))).toBe(true)
    // The ciphertext must not contain the plaintext anywhere.
    expect(envelope).not.toContain('अनिश')
    expect(envelope).not.toContain('chats')
    expect(await decryptFromSyncFile(envelope, PASS)).toBe(json)
  })

  test('a wrong passphrase fails closed', async () => {
    const envelope = await encryptToSyncFile('{"chats":[]}', PASS)
    await expect(decryptFromSyncFile(envelope, 'wrong passphrase')).rejects.toThrow(
      /wrong passphrase/i
    )
  })

  test('tampered ciphertext fails closed (AES-GCM authentication)', async () => {
    const envelope = JSON.parse(await encryptToSyncFile('{"chats":[]}', PASS)) as {
      ct: string
    }
    const bytes = Buffer.from(envelope.ct, 'base64')
    bytes[0] = bytes[0] ^ 0xff
    const tampered = JSON.stringify({ ...envelope, ct: bytes.toString('base64') })
    await expect(decryptFromSyncFile(tampered, PASS)).rejects.toThrow()
  })

  test('a non-envelope file is rejected', async () => {
    await expect(
      decryptFromSyncFile(JSON.stringify({ chats: [] }), PASS)
    ).rejects.toThrow(/not a sync file/i)
  })
})
