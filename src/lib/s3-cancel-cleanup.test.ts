import { expect, test } from 'bun:test'
import { s3MultipartUploadStrings } from './s3-sign'

test('cancelling mock multipart upload sends only its bounded cleanup after cancellation', async () => {
  const originalFetch = globalThis.fetch
  const controller = new AbortController()
  const methods: string[] = []
  try {
    globalThis.fetch = (async (input, init) => {
      const method = init?.method ?? ''
      methods.push(method)
      const url = new URL(String(input))
      if (methods.length === 1) return new Response('<UploadId>dummy-upload</UploadId>')
      if (method === 'PUT') {
        controller.abort()
        throw new Error('mock cancellation')
      }
      expect(method).toBe('DELETE')
      expect(url.searchParams.get('uploadId')).toBe('dummy-upload')
      expect(init?.signal?.aborted).toBe(false)
      expect(init?.signal).not.toBe(controller.signal)
      return new Response(null, { status: 204 })
    }) as typeof fetch
    await expect(s3MultipartUploadStrings(
      { accessKeyId: 'dummy-id', secretAccessKey: 'dummy-key', bucket: 'dummy-bucket', region: 'dummy-region' },
      { key: 'dummy-file', payload: 'dummy', requestSignal: () => controller.signal }
    )).rejects.toThrow('mock cancellation')
    expect(methods).toEqual(['POST', 'PUT', 'DELETE'])
  } finally {
    globalThis.fetch = originalFetch
  }
})
