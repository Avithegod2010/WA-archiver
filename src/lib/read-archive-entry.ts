import type JSZip from 'jszip'
import type { Readable } from 'node:stream'

export class ArchiveEntryTooLarge extends Error {}

/** Enforce the actual inflated byte count rather than trusting ZIP metadata. */
export async function readArchiveEntry(
  entry: JSZip.JSZipObject,
  maxBytes: number,
  checkActive: () => void
): Promise<Buffer> {
  checkActive()
  return new Promise((resolve, reject) => {
    // JSZip's readable-stream v2 does not implement async iteration.
    const stream = entry.nodeStream('nodebuffer') as Readable
    const chunks: Buffer[] = []
    let bytes = 0
    let done = false
    stream.on('error', (error: unknown) => {
      if (!done) {
        done = true
        reject(error)
      }
    })
    stream.on('end', () => {
      if (done) return
      done = true
      try {
        checkActive()
        resolve(chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, bytes))
      } catch (error) {
        reject(error)
      }
    })
    stream.on('data', (chunk: Buffer) => {
      if (done) return
      try {
        checkActive()
        bytes += chunk.length
        if (bytes > maxBytes) throw new ArchiveEntryTooLarge()
        chunks.push(chunk)
      } catch (error) {
        done = true
        stream.pause()
        stream.destroy()
        reject(error)
      }
    })
  })
}
