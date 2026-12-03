'use client'

/**
 * In-app updater (v1.12).
 *
 * Builds on the existing daily checker: a user-initiated check, release notes,
 * cancellable APK download with byte progress, and SHA-256 verification against
 * the checksum file published with tagged releases. Nothing is installed
 * silently; Android installation always needs the user's confirmation.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
  ShieldX,
  TriangleAlert,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  checkForUpdate,
  fetchApkDownloadUrl,
  fetchReleaseChecksums,
  type ApkDownload,
  type UpdateInfo,
} from '@/lib/update-check'
import { APP_VERSION, RELEASES_URL } from '@/lib/version'
import { isNetworkFeatureAllowed } from '@/lib/privacy-settings'

type Status = 'idle' | 'checking' | 'available' | 'uptodate' | 'offline' | 'insecureContext' | 'downloading' | 'verifying' | 'ready' | 'error'

/** WebCrypto is only exposed in secure contexts (HTTPS / localhost). */
function webCryptoAvailable(): boolean {
  return !!globalThis.crypto?.subtle
}

const INSECURE_MESSAGE =
  'Downloads cannot be verified here: SHA-256 verification needs WebCrypto, which is available only on HTTPS or localhost. Open the Releases page instead.'

async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  if (!globalThis.crypto?.subtle) return ''
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer as ArrayBuffer)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function UpdateDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const [status, setStatus] = useState<Status>('idle')
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [apk, setApk] = useState<ApkDownload | null>(null)
  const [progress, setProgress] = useState(0)
  const [progressKnown, setProgressKnown] = useState(false)
  const [message, setMessage] = useState('')
  const [verified, setVerified] = useState<boolean | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const checkSeqRef = useRef(0)

  const cancel = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
  }, [])

  // Reset on mount and on every reopen so a stale status/notes never linger.
  // Invalidating the sequence also ignores results from a check started before
  // the dialog was reopened.
  useEffect(() => {
    checkSeqRef.current += 1
    if (!open) {
      cancel()
      return
    }
    setStatus('idle')
    setInfo(null)
    setApk(null)
    setProgress(0)
    setProgressKnown(false)
    setMessage('')
    setVerified(null)
    return cancel
  }, [open, cancel])

  const check = useCallback(async () => {
    if (!isNetworkFeatureAllowed('updateChecks')) {
      checkSeqRef.current += 1
      setStatus('offline')
      setMessage('Update checks are switched off in Settings → Privacy & Security.')
      return
    }
    const seq = ++checkSeqRef.current
    setStatus('checking')
    setMessage('Checking GitHub Releases…')
    setVerified(null)
    try {
      const [latest, download] = await Promise.all([
        // The seen-tag key only suppresses the one-time toast; an explicit
        // re-check must be able to find the same release again.
        checkForUpdate(true, { ignoreSeen: true }),
        fetchApkDownloadUrl(),
      ])
      if (seq !== checkSeqRef.current) return
      setInfo(latest)
      setApk(download)
      if (!latest) {
        setStatus('uptodate')
        setMessage(`You are up to date — v${APP_VERSION}.`)
        return
      }
      if (!webCryptoAvailable()) {
        setStatus('insecureContext')
        setMessage(INSECURE_MESSAGE)
        return
      }
      // Reading the toast does not mark the release here — WhatsAppApp owns
      // the one-time toast/dismiss behaviour.
      setStatus('available')
      setMessage(
        download
          ? `v${latest.version} is available. APK: ${download.size ? `${(download.size / 1024 / 1024).toFixed(1)} MB` : 'size unknown'}.`
          : `v${latest.version} is available. No universal APK asset was found for this release.`,
      )
    } catch {
      if (seq !== checkSeqRef.current) return
      setStatus('error')
      setMessage('The update check failed. Check your connection and try again.')
    }
  }, [])

  useEffect(() => {
    if (open && status === 'idle') void check()
  }, [open, status, check])

  const download = useCallback(async () => {
    if (!apk || !webCryptoAvailable()) return
    setStatus('downloading')
    setProgress(0)
    setProgressKnown(false)
    setVerified(null)
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const res = await fetch(apk.url, { signal: controller.signal, cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const total = Number(res.headers.get('content-length') ?? 0)
      const hasTotal = Number.isFinite(total) && total > 0
      setProgressKnown(hasTotal)
      const reader = res.body?.getReader()
      if (!reader) throw new Error('Streaming is not supported in this browser')
      const chunks: Uint8Array[] = []
      let received = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(value)
        received += value.byteLength
        if (hasTotal) setProgress(Math.min(99, Math.round((received / total) * 100)))
      }
      const bytes = new Uint8Array(received)
      let offset = 0
      for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
      }
      setStatus('verifying')
      setMessage('Verifying the download against the published checksum…')
      const fileName = decodeURIComponent(apk.url.split('/').pop() ?? 'release.apk')
      const checksums = await fetchReleaseChecksums(info?.tag ?? '')
      const actual = await sha256Bytes(bytes)
      if (!actual) {
        setVerified(false)
        setStatus('insecureContext')
        setMessage(INSECURE_MESSAGE)
        return
      }
      const expected = checksums[fileName.toLowerCase()]
      if (!expected) {
        setVerified(false)
        setStatus('error')
        setMessage(
          'No published checksum was found for this file. For your safety, download it from the Releases page instead.',
        )
        return
      }
      if (actual.toLowerCase() !== expected) {
        setVerified(false)
        setStatus('error')
        setMessage('Checksum mismatch — the file was not saved. Download from the Releases page instead.')
        return
      }
      setVerified(true)
      setProgress(100)
      const blob = new Blob([bytes as BlobPart], { type: 'application/vnd.android.package-archive' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      setStatus('ready')
      setMessage('Download verified. Open the downloaded file to install — Android will ask you to confirm.')
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        setStatus('available')
        setMessage('Download cancelled. No file was saved.')
      } else {
        setStatus('error')
        setMessage('The download failed. Try again or use the Releases page.')
      }
    } finally {
      abortRef.current = null
    }
  }, [apk, info])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Download className="h-4 w-4 text-(--wa-accent)" aria-hidden />
            In-app updater
          </DialogTitle>
          <DialogDescription>
            Checks GitHub Releases without tracking you. Updates are never
            installed automatically.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between rounded-lg bg-black/[0.03] px-3 py-2 text-[12.5px] dark:bg-white/[0.05]">
            <span className="text-(--wa-text-2)">Installed version</span>
            <strong className="text-(--wa-text)">v{APP_VERSION}</strong>
          </div>

          {message && (
            <p
              role="status"
              className={`text-[12.5px] leading-snug ${
                status === 'error'
                  ? 'text-red-600 dark:text-red-300'
                  : status === 'insecureContext'
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-(--wa-text-2)'
              }`}
            >
              {message}
            </p>
          )}

          {info && status !== 'uptodate' && (
            <div className="rounded-lg border border-(--wa-accent)/25 bg-(--wa-accent)/5 p-3">
              <p className="text-[13px] font-semibold text-(--wa-text)">
                What&apos;s new in v{info.version}
              </p>
              <p className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap text-[11.5px] leading-snug text-(--wa-text-2)">
                {info.notes || 'See the release page for full notes.'}
              </p>
              <a
                href={info.url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex min-h-8 items-center gap-1 text-[12px] font-medium text-(--wa-accent-strong) hover:underline dark:text-(--wa-accent)"
              >
                Read full release notes
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </a>
            </div>
          )}

          {(status === 'downloading' || status === 'verifying') && (
            <div className="flex flex-col gap-2">
              <Progress
                value={status === 'verifying' || !progressKnown ? 100 : progress}
                aria-label="Download progress"
                aria-valuetext={
                  status !== 'verifying' && !progressKnown
                    ? 'Downloading — total size unknown'
                    : undefined
                }
                className={
                  status !== 'verifying' && !progressKnown
                    ? '[&_[data-slot=progress-indicator]]:animate-pulse'
                    : ''
                }
              />
              <p className="text-[11.5px] text-(--wa-text-2)">
                {status === 'verifying'
                  ? 'Verifying…'
                  : progressKnown
                    ? `${progress}% downloaded`
                    : 'Downloading… (size unknown)'}
              </p>
              <Button variant="outline" size="sm" onClick={cancel} className="min-h-9">
                Cancel download
              </Button>
            </div>
          )}

          {status === 'ready' && (
            <p className="flex items-center gap-2 rounded-md bg-emerald-500/10 p-2.5 text-[12px] text-emerald-700 dark:text-emerald-300">
              {verified ? <ShieldCheck className="h-4 w-4" aria-hidden /> : <TriangleAlert className="h-4 w-4" aria-hidden />}
              Verified with the published SHA-256 checksum.
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            {(status === 'insecureContext' || (status === 'error' && verified === false)) && (
              <Button variant="outline" size="sm" className="min-h-9" onClick={() => window.open(RELEASES_URL, '_blank', 'noopener,noreferrer')}>
                Open Releases page
              </Button>
            )}
            {status === 'available' && apk && webCryptoAvailable() && (
              <Button size="sm" className="min-h-9" onClick={() => void download()}>
                <Download className="me-1.5 h-4 w-4" aria-hidden />
                Download &amp; verify APK
              </Button>
            )}
            {status !== 'downloading' && status !== 'verifying' && (
              <Button variant="outline" size="sm" className="min-h-9" onClick={() => void check()}>
                {status === 'checking' ? <Loader2 className="me-1.5 h-4 w-4 animate-spin" aria-hidden /> : <RefreshCw className="me-1.5 h-4 w-4" aria-hidden />}
                Check again
              </Button>
            )}
            {status === 'uptodate' && (
              <span className="flex items-center gap-1.5 self-center text-[12px] text-emerald-600 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4" aria-hidden />
                Up to date
              </span>
            )}
          </div>

          {(status === 'insecureContext' || (status === 'error' && verified === false)) && (
            <p className="flex items-center gap-1.5 text-[11.5px] text-(--wa-text-2)">
              <ShieldX className="h-3.5 w-3.5" aria-hidden />
              We never install an unverified file.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
