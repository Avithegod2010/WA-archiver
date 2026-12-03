/**
 * v1.13 — local OCR adapter (browser-only, opt-in).
 *
 * Tesseract.js runs in a Web Worker on this device. Image bytes are handed
 * straight to that worker; they are never uploaded. The only network traffic is
 * the one-time, disclosed download of the WASM core and a language pack, both
 * of which Tesseract.js caches locally (IndexedDB via idb-keyval).
 *
 * Importing this module is cheap and safe on the server: tesseract.js is only
 * loaded when recognizeImage() actually runs in the browser.
 */

import {
  getPrivacySettings,
  isNetworkFeatureAllowed,
} from '@/lib/privacy-settings'
import {
  browserStorage,
  getMetadata,
  loadIndex,
  saveIndex,
  updateMetadata,
  type StorageLike,
} from './metadata'

/** Language-pack data from docs/v1.13.0-ocr-research.md (HEAD, 2026-12-03). */
export interface OcrModelInfo {
  code: string
  label: string
  /** Exact file fetched from the disclosed CDN path (gzip). */
  file: string
  /** Exact compressed size, measured from the CDN. */
  bytes: number
  /** Published approximate size from the research note. */
  displayedMB: number
  license: string
  source: string
  offlineAfterDownload: true
}

export const OCR_MODEL_SOURCE = 'https://tessdata.projectnaptha.com/4.0.0/'

export const OCR_MODELS: Record<
  'eng' | 'hin' | 'urd' | 'mar' | 'tam',
  OcrModelInfo
> = {
  eng: {
    code: 'eng', label: 'English', file: 'eng.traineddata.gz',
    bytes: 10_923_060, displayedMB: 10.9, license: 'Apache-2.0',
    source: OCR_MODEL_SOURCE, offlineAfterDownload: true,
  },
  hin: {
    code: 'hin', label: 'Hindi', file: 'hin.traineddata.gz',
    bytes: 1_401_691, displayedMB: 1.4, license: 'Apache-2.0',
    source: OCR_MODEL_SOURCE, offlineAfterDownload: true,
  },
  urd: {
    code: 'urd', label: 'Urdu', file: 'urd.traineddata.gz',
    bytes: 1_034_793, displayedMB: 1.0, license: 'Apache-2.0',
    source: OCR_MODEL_SOURCE, offlineAfterDownload: true,
  },
  mar: {
    code: 'mar', label: 'Marathi', file: 'mar.traineddata.gz',
    bytes: 1_978_165, displayedMB: 1.9, license: 'Apache-2.0',
    source: OCR_MODEL_SOURCE, offlineAfterDownload: true,
  },
  tam: {
    code: 'tam', label: 'Tamil', file: 'tam.traineddata.gz',
    bytes: 1_452_182, displayedMB: 1.4, license: 'Apache-2.0',
    source: OCR_MODEL_SOURCE, offlineAfterDownload: true,
  },
}

export type OcrLang = keyof typeof OCR_MODELS

export const OCR_ENGINE = {
  name: 'tesseract.js',
  version: '7.0.0',
  license: 'Apache-2.0',
  source: 'https://github.com/naptha/tesseract.js',
} as const

export const OCR_CORE = {
  name: 'tesseract.js-core',
  version: '7.0.0',
  license: 'Apache-2.0',
  /** ~45.3 MB unpacked (WASM + weights); measured from the npm tarball. */
  unpackedBytes: 45_300_000,
  source: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0',
} as const

/**
 * These are the documented CDN defaults of tesseract.js v7, passed explicitly
 * so the UI disclosure and the actual download paths cannot drift apart.
 * Both files are one-time downloads cached locally by the browser/Tesseract
 * (IndexedDB via idb-keyval); after that OCR is fully offline. No user data is
 * ever sent to either CDN — only these public engine/language files are read.
 */
export const OCR_LANG_PATH = OCR_MODEL_SOURCE
export const OCR_CORE_PATH = OCR_CORE.source

type TesseractWorker = Awaited<
  ReturnType<(typeof import('tesseract.js'))['createWorker']>
>

export interface OcrInput {
  bytes: Blob | Uint8Array
  /** One of the disclosed packs; defaults to English. */
  lang?: string
  signal?: AbortSignal
  /** Receives recognition progress in the range 0..1. */
  onProgress?: (pct: number) => void
  /** Attachment key (chatId::messageId) for the cached result. */
  key?: string
  storage?: StorageLike | null
}

export interface OcrResult {
  text: string
  /** True when the text came from locally cached metadata, not a new run. */
  cached: boolean
  /** Present when recognition could not complete (never for abort; that rejects). */
  error?: string
}

const DOWNLOADS_OFF =
  'OCR model downloads are turned off in Settings → Privacy & Security. Enable them once to fetch a language pack; OCR then works offline.'

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError'
}

/** DOMException-like error used for cancellation (Bun/Node have no DOMException in all shapes). */
export function makeAbortError(message = 'OCR cancelled'): Error {
  const err = new Error(message)
  err.name = 'AbortError'
  return err
}

/**
 * The single question every OCR call asks. `strictOffline` wins over the
 * per-feature switch; isNetworkFeatureAllowed already enforces that, the extra
 * explicit check documents and guards the strict-offline override.
 */
export function isOcrAllowed(): boolean {
  if (getPrivacySettings().strictOffline) return false
  return isNetworkFeatureAllowed('modelDownloads')
}

/** Disclosed download summary for the model-manager UI / diagnostics. */
export function ocrModelInfo(): string {
  const packs = Object.values(OCR_MODELS)
    .map((m) => `${m.label} ${m.displayedMB} MB (${m.bytes.toLocaleString('en-US')} B)`)
    .join(', ')
  return (
    `${OCR_ENGINE.name}@${OCR_ENGINE.version} (${OCR_ENGINE.license}) with ` +
    `${OCR_CORE.name}@${OCR_CORE.version} (${OCR_CORE.license}, ` +
    `~${(OCR_CORE.unpackedBytes / 1_000_000).toFixed(1)} MB unpacked). ` +
    `Language packs — one-time download from ${OCR_MODEL_SOURCE}: ${packs}. ` +
    'Cached on this device after download; OCR runs in a local Web Worker and images are never uploaded.'
  )
}

/**
 * Clear cached OCR text/status in the metadata index. Language packs and the
 * WASM core remain in the browser cache — re-running OCR works offline.
 * Returns the number of entries cleared.
 */
export function clearOcrCache(
  key?: string,
  storage?: StorageLike | null,
): number {
  const store = storage === undefined ? browserStorage() : storage
  const index = loadIndex(store)
  let cleared = 0
  for (const [itemKey, item] of Object.entries(index.items)) {
    if (key && itemKey !== key) continue
    if (!item.ocrText && item.ocrStatus === 'none') continue
    index.items[itemKey] = {
      ...item,
      ocrText: '',
      ocrStatus: 'none',
      updatedAt: new Date().toISOString(),
    }
    cleared++
  }
  if (cleared > 0) saveIndex(index, store)
  return cleared
}

function resolveLang(lang: string | undefined): OcrLang | null {
  const code = (lang ?? 'eng').trim().toLowerCase()
  return Object.prototype.hasOwnProperty.call(OCR_MODELS, code)
    ? (code as OcrLang)
    : null
}

function failure(message: string): OcrResult {
  return { text: '', cached: false, error: message }
}

/** Reject promptly on cancel instead of waiting for a model download to finish. */
function raceWithAbort<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  if (signal.aborted) return Promise.reject(makeAbortError())
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(makeAbortError())
    signal.addEventListener('abort', onAbort, { once: true })
    work.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (err) => {
        signal.removeEventListener('abort', onAbort)
        reject(err)
      },
    )
  })
}

/**
 * Recognize text in one image on this device. Unreadable images never throw:
 * they return an empty result with `error` and an 'error' metadata status.
 * Cancellation is the one rejection, with an AbortError named accordingly.
 */
export async function recognizeImage(input: OcrInput): Promise<OcrResult> {
  const { bytes, signal, onProgress, key } = input
  const store = input.storage === undefined ? browserStorage() : input.storage
  const lang = resolveLang(input.lang)
  if (!lang) {
    return failure(`OCR language "${input.lang ?? ''}" is not one of the disclosed packs (${Object.keys(OCR_MODELS).join(', ')}).`)
  }

  // A finished run is already local text — no worker, no download, no network.
  const cached = key ? getMetadata(key, store) : null
  if (cached && cached.ocrStatus === 'done' && cached.ocrText) {
    return { text: cached.ocrText, cached: true }
  }

  if (!isOcrAllowed()) {
    if (key) updateMetadata(key, { ocrStatus: 'error' }, store)
    return failure(DOWNLOADS_OFF)
  }
  if (signal?.aborted) {
    if (key) updateMetadata(key, { ocrStatus: 'error' }, store)
    throw makeAbortError()
  }
  if (key) updateMetadata(key, { ocrStatus: 'processing' }, store)

  let worker: TesseractWorker | null = null
  const onAbort = () => {
    // Worker creation may still be in flight; the .then below terminates it
    // as soon as it exists, so Cancel never leaves a worker running.
    if (worker) void worker.terminate().catch(() => undefined)
  }
  signal?.addEventListener('abort', onAbort, { once: true })

  try {
    // Dynamic import keeps tesseract.js (and its worker) out of the initial
    // bundle and out of server/test environments.
    const { createWorker } = await import('tesseract.js')
    const created = createWorker(lang, 1, {
      langPath: OCR_LANG_PATH,
      corePath: OCR_CORE_PATH,
      gzip: true,
      logger: (m) => {
        if (m.status === 'recognizing text' && Number.isFinite(m.progress)) {
          onProgress?.(Math.min(1, Math.max(0, m.progress)))
        }
      },
    })
    void created.then(
      (w) => {
        if (signal?.aborted) void w.terminate().catch(() => undefined)
      },
      () => undefined,
    )
    worker = await raceWithAbort(created, signal)
    if (signal?.aborted) throw makeAbortError()

    // Uint8Array is not an ImageLike in the v7 types; wrap it in a Blob that
    // goes straight to the local worker (no fetch, no upload).
    const image: Blob = bytes instanceof Uint8Array
      ? new Blob([bytes as BlobPart])
      : bytes
    const result = await raceWithAbort(worker.recognize(image), signal)
    const text = String(result.data?.text ?? '').trim()

    if (key) updateMetadata(key, { ocrText: text, ocrStatus: 'done' }, store)
    return { text, cached: false }
  } catch (err) {
    if (key) updateMetadata(key, { ocrStatus: 'error' }, store)
    if (isAbortError(err)) throw err
    return failure(
      err instanceof Error && err.message
        ? err.message
        : 'OCR failed — this image could not be read.',
    )
  } finally {
    signal?.removeEventListener('abort', onAbort)
    if (worker) {
      try {
        await worker.terminate()
      } catch {
        /* already terminated by Cancel */
      }
    }
  }
}
