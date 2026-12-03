/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import {
  duplicatePlan,
  groupDuplicates,
  POSSIBLE_SIMILAR,
  sha256Bytes,
  similarityBySize,
  SIZE_BUCKET_BYTES,
  type DuplicateGroup,
  type DuplicateInput,
} from './duplicates'

const bytes = (value: string): Uint8Array => new TextEncoder().encode(value)

describe('sha256Bytes', () => {
  test('matches a known SHA-256 value', async () => {
    expect(await sha256Bytes(bytes('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
    expect(await sha256Bytes(new Uint8Array(0).buffer as ArrayBuffer)).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    )
  })

  test('hashes subarray views without the parent buffer', async () => {
    const parent = new Uint8Array([9, 1, 2, 3, 8])
    const view = parent.subarray(1, 4)
    expect(await sha256Bytes(view)).toBe(await sha256Bytes(bytes('\u0001\u0002\u0003')))
    expect(await sha256Bytes(view)).not.toBe(await sha256Bytes(parent.buffer))
    expect(Array.from(parent)).toEqual([9, 1, 2, 3, 8])
  })

  test('accepts ArrayBuffer and rejects malformed input', async () => {
    const source = bytes('xyz')
    expect(await sha256Bytes(source.buffer as ArrayBuffer)).toBe(await sha256Bytes(bytes('xyz')))
    expect(await sha256Bytes(null as unknown as Uint8Array)).toBe('')
  })
})

describe('groupDuplicates', () => {
  test('groups identical bytes with different names and never groups by name', async () => {
    const inputs: DuplicateInput[] = [
      { key: 'a', name: 'one.jpg', bytes: bytes('same'), size: 100 },
      { key: 'b', name: 'two.jpg', bytes: bytes('same'), size: 250 },
      { key: 'c', name: 'three.jpg', bytes: bytes('other'), size: 300 },
      { key: 'd', name: 'same', size: 400 },
    ]
    const before = JSON.stringify(inputs)
    const result = await groupDuplicates(inputs)

    expect(result.groups).toHaveLength(1)
    expect(result.groups[0].items.map((i) => i.key)).toEqual(['b', 'a'])
    expect(result.groups[0].hash).toMatch(/^[0-9a-f]{64}$/)
    expect(result.duplicateCount).toBe(1)
    expect(result.reclaimableBytes).toBe(100)
    expect(result.totalBytes).toBe(1050)
    expect(JSON.stringify(inputs)).toBe(before)
  })

  test('does not group different bytes that share a filename', async () => {
    const result = await groupDuplicates([
      { key: 'a', name: 'photo.jpg', bytes: bytes('x'), size: 1 },
      { key: 'b', name: 'photo.jpg', bytes: bytes('y'), size: 1 },
    ])
    expect(result.groups).toEqual([])
    expect(result.duplicateCount).toBe(0)
    expect(result.reclaimableBytes).toBe(0)
  })

  test('computes reclaimable bytes from all but the largest item with stable order', async () => {
    const result = await groupDuplicates([
      { key: 'a', name: 'a.jpg', bytes: bytes('first'), size: 100 },
      { key: 'b', name: 'b.jpg', bytes: bytes('first'), size: 50 },
      { key: 'c', name: 'c.jpg', bytes: bytes('first'), size: 30 },
      { key: 'd', name: 'd.jpg', bytes: bytes('second'), size: 10 },
      { key: 'e', name: 'e.jpg', bytes: bytes('second'), size: 9 },
      { key: 'f', name: 'f.jpg', bytes: bytes('second'), size: 8 },
    ])

    expect(result.groups.map((g) => g.wastedBytes)).toEqual([80, 17])
    expect(result.groups[0].items.map((i) => i.key)).toEqual(['a', 'b', 'c'])
    expect(result.groups[1].items.map((i) => i.key)).toEqual(['d', 'e', 'f'])
    expect(result.duplicateCount).toBe(4)
    expect(result.reclaimableBytes).toBe(97)
    expect(result.totalBytes).toBe(207)
  })

  test('ignores empty, malformed and unhashable inputs', async () => {
    const result = await groupDuplicates(null as unknown as DuplicateInput[])
    expect(result).toEqual({ groups: [], duplicateCount: 0, reclaimableBytes: 0, totalBytes: 0 })
    const single = await groupDuplicates([
      { key: 'a', name: 'only.jpg', bytes: bytes('once'), size: 5 },
    ])
    expect(single.groups).toEqual([])
    expect(single.totalBytes).toBe(5)
  })
})

describe('duplicatePlan', () => {
  test('keeps exactly one per group and marks the rest as candidates', async () => {
    const groups = await groupDuplicates([
      { key: 'a', name: 'a.jpg', bytes: bytes('first'), size: 100 },
      { key: 'b', name: 'b.jpg', bytes: bytes('first'), size: 50 },
      { key: 'c', name: 'c.jpg', bytes: bytes('second'), size: 20 },
      { key: 'd', name: 'd.jpg', bytes: bytes('second'), size: 10 },
    ])
    const plan = duplicatePlan(groups.groups)

    expect(plan.keepKeys).toEqual(['a', 'c'])
    expect(plan.removeKeys).toEqual(['b', 'd'])
    expect(plan.reclaimableBytes).toBe(60)
    // The plan changes nothing: groups and their inputs are still intact.
    expect(groups.groups[0].items.map((i) => i.key)).toEqual(['a', 'b'])
  })

  test('handles malformed groups without inventing candidates', () => {
    expect(duplicatePlan(null as unknown as DuplicateGroup[])).toEqual({
      keepKeys: [], removeKeys: [], reclaimableBytes: 0,
    })
  })
})

describe('similarityBySize', () => {
  test('labels same-bucket same-extension items as possible similar, not duplicates', async () => {
    const inputs: DuplicateInput[] = [
      { key: 'a', name: 'IMG_001.JPG', size: SIZE_BUCKET_BYTES + 10 },
      { key: 'b', name: 'IMG_002.jpg', size: SIZE_BUCKET_BYTES + 50 },
      { key: 'c', name: 'clip.mp4', size: SIZE_BUCKET_BYTES + 20 },
      { key: 'd', name: 'tiny.jpg', size: 1 },
      { key: 'e', name: 'no-size.jpg' },
    ]
    const candidates = similarityBySize(inputs)

    expect(candidates).toHaveLength(1)
    expect(candidates[0].label).toBe(POSSIBLE_SIMILAR)
    expect(candidates[0].label).toBe('possible similar')
    expect(candidates[0].extension).toBe('jpg')
    expect(candidates[0].bucketBytes).toBe(SIZE_BUCKET_BYTES)
    expect(candidates[0].items.map((i) => i.key)).toEqual(['b', 'a'])

    // Candidate status is not proof: distinct bytes never form exact groups.
    const exact = await groupDuplicates([
      { key: 'a', name: 'IMG_001.JPG', bytes: bytes('one'), size: SIZE_BUCKET_BYTES + 10 },
      { key: 'b', name: 'IMG_002.jpg', bytes: bytes('two'), size: SIZE_BUCKET_BYTES + 50 },
    ])
    expect(exact.groups).toEqual([])
  })

  test('tolerates malformed input', () => {
    expect(similarityBySize(null as unknown as DuplicateInput[])).toEqual([])
  })
})
