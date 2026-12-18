/** Persistence-only envelope. Backup downloads remain raw SQLite images. */
const MAGIC = new TextEncoder().encode('WASQLDB1')
const SQLITE = new TextEncoder().encode('SQLite format 3\0')
const HEADER_LEN = MAGIC.length + 8

const startsWith = (bytes: Uint8Array, prefix: Uint8Array) =>
  bytes.length >= prefix.length && prefix.every((b, i) => bytes[i] === b)

export function packBrowserSnapshot(bytes: Uint8Array, generation: number): Uint8Array {
  if (!Number.isSafeInteger(generation) || generation < 1) throw new Error('Invalid snapshot generation')
  const result = new Uint8Array(HEADER_LEN + bytes.length)
  result.set(MAGIC)
  new DataView(result.buffer).setFloat64(MAGIC.length, generation)
  result.set(bytes, HEADER_LEN)
  return result
}

export function unpackBrowserSnapshot(bytes: Uint8Array): { bytes: Uint8Array; generation: number } | null {
  let generation = 0
  if (startsWith(bytes, MAGIC)) {
    if (bytes.length < HEADER_LEN) return null
    generation = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getFloat64(MAGIC.length)
    if (!Number.isSafeInteger(generation) || generation < 1) return null
    bytes = bytes.subarray(HEADER_LEN)
  }
  if (bytes.length < 100 || !startsWith(bytes, SQLITE)) return null
  return { bytes, generation }
}

/** Encapsulates dirty tracking and serializes write-through while saving asynchronously. */
export class SnapshotFlush {
  private changed = 0
  private persisted = 0
  private active: Promise<void> | null = null
  private discarded = false

  markChanged(): void { this.changed++ }
  isDirty(): boolean { return this.changed !== this.persisted }

  flush(write: () => Promise<void>): Promise<void> {
    if (this.active) return this.active
    if (this.discarded || !this.isDirty()) return Promise.resolve()
    // Defer the start so active is installed before user code can re-enter.
    this.active = Promise.resolve().then(async () => {
      try {
        while (!this.discarded && this.isDirty()) {
          const now = this.changed
          await write()
          this.persisted = now
        }
      } finally {
        // Release atomically with the last dirty check, before settling the promise.
        this.active = null
      }
    })
    return this.active
  }

  async discard(): Promise<void> {
    this.discarded = true
    await this.active?.catch(() => undefined)
    this.persisted = this.changed
  }
}
