/// <reference types="bun-types" />
import { afterEach, describe, expect, test } from 'bun:test'
import {
  OCR_CORE,
  OCR_CORE_PATH,
  OCR_ENGINE,
  OCR_LANG_PATH,
  OCR_MODEL_SOURCE,
  OCR_MODELS,
  clearOcrCache,
  isAbortError,
  isOcrAllowed,
  makeAbortError,
  ocrModelInfo,
  recognizeImage,
} from './ocr'
import { getMetadata, updateMetadata, type StorageLike } from './metadata'
import {
  DEFAULT_PRIVACY,
  PRIVACY_SETTINGS_KEY,
  type PrivacySettings,
} from '../privacy-settings'

function memory(): StorageLike {
  const map = new Map<string, string>()
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  }
}

/** Privacy settings live on window.localStorage; give the pure tests a stub. */
function setPrivacy(patch: Partial<PrivacySettings>): void {
  const raw = JSON.stringify({ ...DEFAULT_PRIVACY, ...patch })
  const store = memory()
  store.setItem(PRIVACY_SETTINGS_KEY, raw)
  ;(globalThis as unknown as { window: unknown }).window = {
    localStorage: store,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => true,
  }
}

const savedWindow = (globalThis as unknown as { window?: unknown }).window
afterEach(() => {
  if (savedWindow === undefined) {
    delete (globalThis as unknown as { window?: unknown }).window
  } else {
    ;(globalThis as unknown as { window: unknown }).window = savedWindow
  }
})

describe('OCR model disclosure', () => {
  test('publishes the exact measured pack sizes and sources', () => {
    const expected: Array<[keyof typeof OCR_MODELS, number]> = [
      ['eng', 10_923_060],
      ['hin', 1_401_691],
      ['urd', 1_034_793],
      ['mar', 1_978_165],
      ['tam', 1_452_182],
    ]
    expect(Object.keys(OCR_MODELS)).toEqual(expected.map(([code]) => code))
    for (const [code, bytes] of expected) {
      const model = OCR_MODELS[code]
      expect(model.code).toBe(code)
      expect(model.bytes).toBe(bytes)
      expect(model.file).toBe(`${code}.traineddata.gz`)
      expect(model.license).toBe('Apache-2.0')
      expect(model.source).toBe('https://tessdata.projectnaptha.com/4.0.0/')
      expect(model.offlineAfterDownload).toBe(true)
    }
  })

  test('discloses engine, core and CDN paths', () => {
    expect(OCR_ENGINE.name).toBe('tesseract.js')
    expect(OCR_ENGINE.version).toBe('7.0.0')
    expect(OCR_ENGINE.license).toBe('Apache-2.0')
    expect(OCR_CORE.name).toBe('tesseract.js-core')
    expect(OCR_CORE.version).toBe('7.0.0')
    expect(OCR_CORE.license).toBe('Apache-2.0')
    expect(OCR_CORE.unpackedBytes).toBe(45_300_000)
    expect(OCR_LANG_PATH).toBe(OCR_MODEL_SOURCE)
    expect(OCR_CORE_PATH).toBe('https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0')
  })

  test('summary string includes sizes, license, source and offline promise', () => {
    const info = ocrModelInfo()
    expect(info).toContain('tesseract.js@7.0.0')
    expect(info).toContain('tesseract.js-core@7.0.0')
    expect(info).toContain('Apache-2.0')
    expect(info).toContain('45.3 MB')
    expect(info).toContain(OCR_MODEL_SOURCE)
    expect(info).toContain('10,923,060 B')
    expect(info).toContain('1,034,793 B')
    expect(info).toContain('images are never uploaded')
  })
})

describe('privacy gate', () => {
  test('isOcrAllowed respects the feature switch and strict offline', () => {
    setPrivacy({})
    expect(isOcrAllowed()).toBe(true)
    setPrivacy({ modelDownloads: false })
    expect(isOcrAllowed()).toBe(false)
    setPrivacy({ strictOffline: true, modelDownloads: true })
    expect(isOcrAllowed()).toBe(false)
    setPrivacy({ strictOffline: false, modelDownloads: true })
    expect(typeof isOcrAllowed()).toBe('boolean')
  })

  test('blocked downloads return an error result and mark metadata', async () => {
    setPrivacy({ strictOffline: true })
    const store = memory()
    const key = 'chat-1::msg-1'
    const result = await recognizeImage({
      bytes: new Uint8Array([1, 2, 3]),
      lang: 'eng',
      key,
      storage: store,
    })
    expect(result.text).toBe('')
    expect(result.cached).toBe(false)
    expect(result.error).toContain('turned off in Settings')
    expect(getMetadata(key, store).ocrStatus).toBe('error')
  })
})

describe('cached text helpers', () => {
  test('clearOcrCache clears one key and then all keys', () => {
    const store = memory()
    updateMetadata('a::1', { ocrText: 'receipt', ocrStatus: 'done' }, store)
    updateMetadata('b::2', { ocrText: 'invoice', ocrStatus: 'done' }, store)
    expect(clearOcrCache('a::1', store)).toBe(1)
    expect(getMetadata('a::1', store).ocrText).toBe('')
    expect(getMetadata('a::1', store).ocrStatus).toBe('none')
    expect(getMetadata('b::2', store).ocrText).toBe('invoice')
    expect(clearOcrCache(undefined, store)).toBe(1)
    expect(getMetadata('b::2', store).ocrText).toBe('')
    expect(clearOcrCache(undefined, store)).toBe(0)
  })

  test('unsupported language and pre-aborted signal never start an OCR run', async () => {
    setPrivacy({})
    const badLang = await recognizeImage({
      bytes: new Uint8Array([1]),
      lang: 'xx',
      storage: memory(),
    })
    expect(badLang).toEqual({
      text: '',
      cached: false,
      error: expect.stringContaining('not one of the disclosed packs'),
    })

    const controller = new AbortController()
    controller.abort()
    await expect(
      recognizeImage({
        bytes: new Uint8Array([1]),
        signal: controller.signal,
        storage: memory(),
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })

  test('abort detection helper recognizes only AbortError', () => {
    const err = makeAbortError()
    expect(err.name).toBe('AbortError')
    expect(isAbortError(err)).toBe(true)
    expect(isAbortError(new Error('unreadable image'))).toBe(false)
    expect(isAbortError('AbortError')).toBe(false)
    expect(isAbortError(null)).toBe(false)
  })
})
