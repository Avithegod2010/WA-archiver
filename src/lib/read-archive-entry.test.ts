/// <reference types="bun-types" />

import { expect, test } from 'bun:test'
import JSZip from 'jszip'
import { ArchiveEntryTooLarge, readArchiveEntry } from './read-archive-entry'

test('checks real inflated bytes and preserves the exact file', async () => {
  const zip = new JSZip()
  const bytes = Buffer.alloc(32768, 121)
  zip.file('fixture.txt', bytes)
  const archive = await JSZip.loadAsync(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
  const entry = archive.file('fixture.txt')!
  expect(await readArchiveEntry(entry, bytes.length, () => {})).toEqual(bytes)
  await expect(readArchiveEntry(entry, bytes.length - 1, () => {})).rejects.toBeInstanceOf(ArchiveEntryTooLarge)
})

test('stops within extraction when the import is cancelled', async () => {
  const zip = new JSZip()
  zip.file('fixture.bin', Buffer.alloc(65536))
  let checks = 0
  await expect(readArchiveEntry(zip.file('fixture.bin')!, 65536, () => {
    if (++checks > 1) throw new Error('Cancelled')
  })).rejects.toThrow('Cancelled')
})
