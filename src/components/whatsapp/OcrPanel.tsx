'use client'

/**
 * v1.13 — on-device OCR panel.
 *
 * Standalone, no props: drop it into a settings/media surface. The only network
 * action is the disclosed one-time language/core download, gated by the shared
 * privacy settings. Image bytes go straight to the local Web Worker.
 */

import { useEffect, useRef, useState } from 'react'
import { Copy, ExternalLink, Loader2, ScanText, WifiOff, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import {
  OCR_CORE,
  OCR_ENGINE,
  OCR_MODEL_SOURCE,
  OCR_MODELS,
  isAbortError,
  isOcrAllowed,
  ocrModelInfo,
  recognizeImage,
  type OcrLang,
} from '@/lib/media-intel/ocr'
import { subscribePrivacy } from '@/lib/privacy-settings'

export function OcrPanel() {
  const [allowed, setAllowed] = useState(() => isOcrAllowed())
  const [lang, setLang] = useState<OcrLang>('eng')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [pct, setPct] = useState(0)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const controllerRef = useRef<AbortController | null>(null)

  useEffect(() => subscribePrivacy(() => setAllowed(isOcrAllowed())), [])
  useEffect(() => () => controllerRef.current?.abort(), [])

  const recognize = async () => {
    if (!file || busy || !allowed) return
    const controller = new AbortController()
    controllerRef.current = controller
    setBusy(true)
    setPct(0)
    setText('')
    setError('')
    setNotice('')
    try {
      const result = await recognizeImage({
        bytes: file,
        lang,
        signal: controller.signal,
        onProgress: (progress) => setPct(Math.round(progress * 100)),
      })
      if (result.error) {
        setError(result.error)
        toast.error(result.error)
      } else if (!result.text) {
        setNotice('No text found in this image. Try a clearer photo.')
      } else {
        setText(result.text)
        toast.success('Text extracted on this device')
      }
    } catch (err) {
      if (isAbortError(err)) {
        setNotice('Recognition cancelled.')
      } else {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'OCR failed — this image could not be read.'
        setError(message)
        toast.error(message)
      }
    } finally {
      controllerRef.current = null
      setBusy(false)
      setPct(0)
    }
  }

  const copy = async () => {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      toast.success('Copied extracted text')
    } catch {
      toast.error('Copy failed — select the text and copy it manually')
    }
  }

  return (
    <section aria-label="On-device OCR" className="flex flex-col gap-3">
      {/* Disclosure: exact sizes, license, source and the privacy promise. */}
      <div className="rounded-lg bg-black/[0.03] p-3 dark:bg-white/[0.04]">
        <p className="flex items-center gap-1.5 text-[12.5px] font-medium text-(--wa-text)">
          <ScanText className="h-3.5 w-3.5 text-(--wa-accent)" aria-hidden />
          On-device OCR
          <span className="inline-flex items-center gap-1 rounded-full bg-(--wa-accent)/10 px-1.5 py-px text-[10px] font-semibold text-(--wa-accent-strong) dark:text-(--wa-accent)">
            <span className="h-1.5 w-1.5 rounded-full bg-(--wa-accent)" aria-hidden />
            Local
          </span>
        </p>
        <p className="mt-1 text-[11.5px] leading-snug text-(--wa-text-2)">
          {ocrModelInfo()}
        </p>
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-(--wa-text-2)">
          {Object.values(OCR_MODELS).map((model) => (
            <li key={model.code}>
              {model.label}: {model.bytes.toLocaleString('en-US')} B (~{model.displayedMB} MB)
            </li>
          ))}
        </ul>
        <p className="mt-1.5 text-[11.5px] leading-snug text-(--wa-text)">
          {OCR_ENGINE.name} and {OCR_CORE.name} are {OCR_ENGINE.license}; OCR runs on this
          device; images are never uploaded.
        </p>
        <a
          href={OCR_MODEL_SOURCE}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 inline-flex h-7 w-fit items-center gap-1 text-[11.5px] font-medium text-(--wa-accent-strong) transition-colors hover:text-(--wa-accent) hover:underline dark:text-(--wa-accent)"
        >
          Language-pack source
          <ExternalLink className="h-3.5 w-3.5" aria-hidden />
        </a>
      </div>

      {!allowed && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-(--wa-line) bg-black/[0.03] p-3 text-[12px] leading-snug text-(--wa-text-2) dark:bg-white/[0.04]"
        >
          <WifiOff className="mt-px h-4 w-4 shrink-0 text-(--wa-accent)" aria-hidden />
          <span>
            Model downloads are turned off in Settings → Privacy &amp; Security. Turn
            &ldquo;Voice-model downloads&rdquo; on once to fetch an OCR language pack;
            after that recognition works fully offline.
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] text-(--wa-text-2)">
          <span>Language</span>
          <select
            value={lang}
            onChange={(e) => setLang(e.target.value as OcrLang)}
            aria-label="OCR language"
            disabled={busy}
            className="h-9 min-w-0 rounded-md border border-(--wa-line) bg-(--wa-panel) px-2 text-[12px] text-(--wa-text)"
          >
            {Object.values(OCR_MODELS).map((model) => (
              <option key={model.code} value={model.code}>
                {model.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-[180px] flex-1 flex-col gap-1 text-[11px] text-(--wa-text-2)">
          <span>Image</span>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => {
              const picked = e.target.files?.[0] ?? null
              e.target.value = ''
              setFile(picked)
              setText('')
              setError('')
              setNotice('')
            }}
            aria-label="Image to recognize"
            disabled={busy}
            className="h-9 min-w-0 w-full rounded-md border border-(--wa-line) bg-(--wa-panel) px-2 py-1.5 text-[12px] text-(--wa-text) file:mr-2 file:rounded file:border-0 file:bg-(--wa-accent)/10 file:px-2 file:py-1 file:text-[11px] file:text-(--wa-accent-strong)"
          />
        </label>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={() => void recognize()}
          disabled={!allowed || !file || busy}
          className="gap-1.5"
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <ScanText className="h-4 w-4" aria-hidden />
          )}
          Recognize
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => controllerRef.current?.abort()}
          disabled={!busy}
          className="gap-1.5"
        >
          <X className="h-4 w-4" aria-hidden />
          Cancel
        </Button>
      </div>

      {busy && (
        <div className="flex flex-col gap-1">
          <Progress value={pct} aria-label="OCR progress" className="h-1.5" />
          <p className="text-[11px] text-(--wa-text-2)">
            {pct}% — recognizing text on this device…
          </p>
        </div>
      )}

      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-(--wa-text-2)">Extracted text</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void copy()}
            disabled={!text}
            className="h-7 gap-1.5 px-2 text-[11px]"
          >
            <Copy className="h-3.5 w-3.5" aria-hidden />
            Copy
          </Button>
        </div>
        <textarea
          value={text}
          readOnly
          aria-label="Extracted text"
          placeholder={
            busy
              ? 'Recognizing…'
              : 'No text yet — choose an image and press Recognize.'
          }
          className="min-h-[96px] w-full resize-y rounded-md border border-(--wa-line) bg-(--wa-panel) p-2 text-[12px] leading-relaxed text-(--wa-text) placeholder:text-(--wa-text-2)"
        />
      </div>

      {error ? (
        <p role="alert" className="text-[12px] text-destructive">
          {error}
        </p>
      ) : (
        !busy &&
        notice && (
          <p role="status" className="text-[12px] text-(--wa-text-2)">
            {notice}
          </p>
        )
      )}
    </section>
  )
}
