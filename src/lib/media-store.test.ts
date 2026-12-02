/**
 * Media path-traversal regression tests (v1.9.2).
 *
 * Malicious WhatsApp exports can reference `../../custom.db` or use a hostile
 * chat id. Both must be contained: the stored name is reduced to a basename
 * and the resolved path must stay inside the chat's own media directory.
 */

/// <reference types="bun-types" />
import { afterAll, describe, expect, test } from 'bun:test'
import {
  isValidChatId,
  removeChatMedia,
  resolveMediaPath,
  saveMediaFile,
} from './media-store'

const CHAT = 'wasecuritytest'

afterAll(async () => {
  await removeChatMedia(CHAT)
})

describe('chat id validation', () => {
  test('accepts plain ids and the reserved saved-messages id', () => {
    expect(isValidChatId(CHAT)).toBe(true)
    expect(isValidChatId('saved-messages')).toBe(true)
  })

  test('rejects traversal, encoded separators and absolute paths', () => {
    for (const bad of [
      '..',
      '../etc',
      '..%2fetc',
      'a/b',
      'a\\b',
      'C:evil',
      '',
      'x'.repeat(65),
    ]) {
      expect(isValidChatId(bad)).toBe(false)
    }
  })
})

describe('media path containment', () => {
  test('a traversal name is stored as a basename inside the chat folder', async () => {
    const stored = await saveMediaFile(CHAT, '../../evil.txt', Buffer.from('x'))
    expect(stored).not.toContain('..')
    expect(stored).not.toContain('/')
    expect(stored).not.toContain('\\')
    const resolved = await resolveMediaPath(CHAT, '../../evil.txt')
    expect(resolved).not.toBeNull()
    expect(resolved as string).toContain(CHAT)
    expect(resolved as string).not.toContain('..')
  })

  test('a hostile chat id never resolves', async () => {
    expect(await resolveMediaPath('../..', 'anything')).toBeNull()
    expect(await resolveMediaPath('..%2f..', 'anything')).toBeNull()
  })

  test('a non-existent media file resolves to null', async () => {
    expect(await resolveMediaPath(CHAT, 'missing-file.jpg')).toBeNull()
  })
})
