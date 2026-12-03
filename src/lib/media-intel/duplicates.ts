/**
 * v1.13 — local, content-hash duplicate detection for attachments.
 *
 * Pure and dependency-free (WebCrypto is the only platform API) so it runs in
 * the browser, in a worker, on the server and in Bun tests. Nothing here
 * writes, moves or deletes a file: every result is a read-only plan that a
 * caller must confirm before acting on.
 *
 * Exact duplicates are determined ONLY by SHA-256 of the supplied bytes.
 * Names are never used as an identity signal. `similarityBySize` is a separate,
 * deliberately cheap *candidate* signal and must never be treated as proof.
 */

export interface DuplicateInput {
  /** Stable identifier of the attachment (message id / media key). */
  key: string
  /** Display name — informational only, never used to decide equality. */
  name: string
  /** Raw bytes to hash. Without bytes an item is never grouped. */
  bytes?: Uint8Array | ArrayBuffer
  /** Reported size in bytes; falls back to `bytes.byteLength` when absent. */
  size?: number | null
}

export interface DuplicateGroup {
  hash: string
  /** Keeper first (largest, then earliest input); no input is mutated. */
  items: DuplicateInput[]
  /** Sum of the sizes of all items except the keeper. */
  wastedBytes: number
}

export interface DuplicateResult {
  /** Exact groups only, each with two or more items. */
  groups: DuplicateGroup[]
  /** Number of redundant items (sum of `group.items.length - 1`). */
  duplicateCount: number
  reclaimableBytes: number
  /** Sum of the sizes of all valid inputs, including non-duplicates. */
  totalBytes: number
}

export interface DuplicatePlan {
  keepKeys: string[]
  removeKeys: string[]
  reclaimableBytes: number
}

export interface SimilarityCandidate {
  key: string
  name: string
  size: number
}

export interface SimilarityGroup {
  /** Literal marker: these are *possible similar* items, NOT duplicates. */
  label: 'possible similar'
  bucketBytes: number
  extension: string
  items: SimilarityCandidate[]
}

/** Coarse bucket width used only by `similarityBySize`. */
export const SIZE_BUCKET_BYTES = 4096
export const POSSIBLE_SIMILAR = 'possible similar' as const

const MAX_NAME_CHARS = 5000

/** SHA-256 of the exact bytes supplied, lowercase hex ('' when unavailable). */
export async function sha256Bytes(bytes: Uint8Array | ArrayBuffer): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) return ''
  try {
    let view: Uint8Array
    if (bytes instanceof Uint8Array) {
      // Copy only this view's slice: a subarray must not hash its parent buffer.
      view = new Uint8Array(bytes.byteLength)
      view.set(bytes)
    } else if (bytes instanceof ArrayBuffer) {
      view = new Uint8Array(bytes)
    } else {
      return ''
    }
    const digest = await subtle.digest('SHA-256', view.buffer as ArrayBuffer)
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return ''
  }
}

function sizeOf(input: DuplicateInput): number {
  if (typeof input?.size === 'number' && Number.isFinite(input.size) && input.size >= 0) {
    return input.size
  }
  if (input?.bytes instanceof Uint8Array || input?.bytes instanceof ArrayBuffer) {
    return input.bytes.byteLength
  }
  return 0
}

/**
 * Group exact duplicates by SHA-256. Items without readable bytes are ignored
 * (two same-named files are never grouped). Result order is deterministic:
 * groups by descending wasted bytes then hash; items by descending size then
 * input order. Input arrays and objects are never mutated.
 */
export async function groupDuplicates(inputs: DuplicateInput[]): Promise<DuplicateResult> {
  const list = Array.isArray(inputs) ? inputs : []
  const hashed: Array<{ input: DuplicateInput; index: number; hash: string; size: number }> = []
  let totalBytes = 0

  for (let index = 0; index < list.length; index++) {
    const input = list[index]
    if (!input || typeof input !== 'object') continue
    const size = sizeOf(input)
    totalBytes += size
    if (!input.bytes) continue
    const hash = await sha256Bytes(input.bytes)
    if (!hash) continue
    hashed.push({ input, index, hash, size })
  }

  const byHash = new Map<string, typeof hashed>()
  for (const entry of hashed) {
    const bucket = byHash.get(entry.hash)
    if (bucket) bucket.push(entry)
    else byHash.set(entry.hash, [entry])
  }

  const groups: DuplicateGroup[] = []
  for (const [hash, entries] of byHash) {
    if (entries.length < 2) continue
    entries.sort((a, b) => b.size - a.size || a.index - b.index)
    groups.push({
      hash,
      items: entries.map((e) => e.input),
      wastedBytes: entries.slice(1).reduce((sum, e) => sum + e.size, 0),
    })
  }
  groups.sort((a, b) => b.wastedBytes - a.wastedBytes || a.hash.localeCompare(b.hash))

  const duplicateCount = groups.reduce((sum, g) => sum + g.items.length - 1, 0)
  const reclaimableBytes = groups.reduce((sum, g) => sum + g.wastedBytes, 0)
  return { groups, duplicateCount, reclaimableBytes, totalBytes }
}

/**
 * Build a reviewable cleanup plan: exactly one keeper per group (largest item,
 * ties broken by input order) and every other item as a removal CANDIDATE.
 *
 * WARNING FOR CALLERS: this is a plan only — it never deletes anything and
 * performs no I/O. Before acting on `removeKeys` you MUST ask the user for
 * explicit confirmation and preserve every message reference (the message row,
 * chat link, caption and transcript must survive even when media bytes go).
 */
export function duplicatePlan(groups: DuplicateGroup[]): DuplicatePlan {
  const keepKeys: string[] = []
  const removeKeys: string[] = []
  const seen = new Set<string>()
  let reclaimableBytes = 0

  for (const group of Array.isArray(groups) ? groups : []) {
    const items = Array.isArray(group?.items) ? group.items : []
    if (items.length < 2) continue
    let keeper: DuplicateInput | null = null
    let keeperSize = -1
    for (const item of items) {
      if (!item || typeof item.key !== 'string' || !item.key) continue
      const size = sizeOf(item)
      if (!keeper || size > keeperSize) {
        keeper = item
        keeperSize = size
      }
    }
    if (!keeper) continue
    if (!seen.has(keeper.key)) {
      keepKeys.push(keeper.key)
      seen.add(keeper.key)
    }
    for (const item of items) {
      if (item === keeper || !item || typeof item.key !== 'string' || !item.key) continue
      if (seen.has(item.key)) continue
      removeKeys.push(item.key)
      seen.add(item.key)
    }
    const wasted = group.wastedBytes
    if (typeof wasted === 'number' && Number.isFinite(wasted) && wasted > 0) {
      reclaimableBytes += wasted
    }
  }
  return { keepKeys, removeKeys, reclaimableBytes }
}

function extensionOf(name: string): string {
  const base = String(name ?? '').slice(0, MAX_NAME_CHARS).replace(/\\/g, '/').split('/').pop() ?? ''
  const dot = base.lastIndexOf('.')
  if (dot < 0 || dot === base.length - 1) return ''
  return base.slice(dot + 1).toLowerCase().slice(0, 12)
}

/**
 * Cheap *candidate* signal only: group similarly sized files with the same
 * extension. Items here are labelled 'possible similar' — they are NOT exact
 * duplicates, may be entirely unrelated, and must never be auto-deleted or
 * fed to `duplicatePlan`. Exact identity comes only from `groupDuplicates`.
 */
export function similarityBySize(inputs: DuplicateInput[]): SimilarityGroup[] {
  const byBucket = new Map<string, { bucket: number; extension: string; items: SimilarityCandidate[] }>()
  for (const input of Array.isArray(inputs) ? inputs : []) {
    if (!input || typeof input !== 'object') continue
    const size = sizeOf(input)
    if (!Number.isFinite(size) || size <= 0) continue
    const bucket = Math.floor(size / SIZE_BUCKET_BYTES)
    const extension = extensionOf(input.name)
    const id = `${bucket}\u0000${extension}`
    let group = byBucket.get(id)
    if (!group) {
      group = { bucket, extension, items: [] }
      byBucket.set(id, group)
    }
    group.items.push({
      key: String(input.key ?? ''),
      name: String(input.name ?? '').slice(0, MAX_NAME_CHARS),
      size,
    })
  }

  const groups: SimilarityGroup[] = []
  for (const group of byBucket.values()) {
    if (group.items.length < 2) continue
    group.items.sort((a, b) => b.size - a.size || a.key.localeCompare(b.key))
    groups.push({
      label: POSSIBLE_SIMILAR,
      bucketBytes: group.bucket * SIZE_BUCKET_BYTES,
      extension: group.extension,
      items: group.items,
    })
  }
  groups.sort(
    (a, b) => a.bucketBytes - b.bucketBytes || a.extension.localeCompare(b.extension),
  )
  return groups
}
