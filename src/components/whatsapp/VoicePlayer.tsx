'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AudioLines, Check, Copy, Mic, Pause, Pencil, Play, X } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import {
  isNetworkFeatureAllowed,
  networkBlockedMessage,
} from '@/lib/privacy-settings'
import {
  RATES,
  cycleRate as engineCycleRate,
  fmtTime,
  getCachedPeaks,
  getState as getEngineState,
  load as engineLoad,
  requestPeaks,
  seekBy as engineSeekBy,
  seekRatio as engineSeekRatio,
  subscribe as subscribeEngine,
  toggle as engineToggle,
  type WavePeaks,
} from './audio-engine'
import {
  getEmptyPlayedSnapshot,
  getPlayedSnapshot,
  markPlayed,
  subscribePlayed,
} from './unplayed-voice'
import { useData } from './data-provider'
import {
  cachedTranscript,
  setTranscript as saveCachedTranscript,
  transcribeAudio,
  type AsrProgress,
} from '@/lib/whisper-asr'

const BAR_COUNT = 26

/** Voice notes already markPlayed() this session (avoids event spam). */
const playedOnce = new Set<string>()

function hashSeed(seed: string): number {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** Deterministic pseudo-random bar heights so each voice note looks unique. */
function barHeights(seed: string): number[] {
  const n = hashSeed(seed) || 1
  const out: number[] = []
  for (let i = 0; i < BAR_COUNT; i++) {
    const v = Math.sin(n * (i + 1) * 12.9898) * 43758.5453
    const frac = v - Math.floor(v)
    out.push(Math.round(5 + frac * 11)) // 5..16px
  }
  return out
}

/**
 * Map decoded peaks (WAVE_PEAK_COUNT buckets) onto the rendered bar count:
 * each bar takes the MAX of its slice of buckets so transients survive the
 * downsample. Heights reuse the exact 5..16px envelope of the pseudo-random
 * fallback, so swapping in real peaks never shifts the bubble layout.
 */
function peaksToBars(peaks: readonly number[], count: number): number[] {
  const out: number[] = []
  const per = peaks.length / count
  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * per)
    const end = Math.min(peaks.length, Math.max(Math.ceil((i + 1) * per), start + 1))
    let m = 0
    for (let j = start; j < end; j++) {
      if (peaks[j] > m) m = peaks[j]
    }
    out.push(Math.round(5 + m * 11)) // 5..16px — same envelope as barHeights()
  }
  return out
}

/**
 * WhatsApp-style voice message player: play/pause, seekable waveform,
 * elapsed/total time and a 0.5×/1×/1.5×/2× speed toggle (persisted across
 * sessions). Playbacks of tracks >3s resume where you left off (idea #7).
 *
 * Playback runs through the shared audio-engine (ONE app-wide element), so
 * a voice note keeps playing when the user switches chats — the floating
 * AudioDock then controls it. This component keeps a hidden metadata-only
 * <audio> to show the duration before the track is ever played; it never
 * plays through the local element.
 *
 * The waveform shows REAL decoded peaks (48-bucket amplitude decode cached
 * module-side in audio-engine.ts) once available; until then — while
 * decoding, or on failure (e.g. codecs Safari can't decode) — the
 * deterministic pseudo-random bars keep rendering, so nothing regresses.
 * Peaks are purely visual: seek still maps clientX → time via duration.
 *
 * Public props are { src, seed }; chatId/chatTitle/sender are optional
 * context used by the engine/dock and default to '' when unavailable.
 */
export function VoicePlayer({
  src,
  seed,
  chatId = '',
  chatTitle = '',
  sender = '',
}: {
  src: string
  seed: string
  chatId?: string
  chatTitle?: string
  sender?: string
}) {
  const waveRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)
  /** Seek requested before the engine knows the duration (load-then-seek). */
  const pendingSeekRef = useRef<number | null>(null)

  // Active transport (Phase 2): server mode transcribes via the server
  // route; device mode (Phase 4) runs Whisper fully on this device.
  const { mode: transportMode } = useData()

  // Shared engine state — every VoicePlayer re-renders on engine changes.
  const engine = useSyncExternalStore(subscribeEngine, getEngineState, getEngineState)
  const active = engine.currentId === seed
  const playing = active && engine.playing

  // Played/unplayed map (flips the play button from unplayed blue to accent).
  const playedMap = useSyncExternalStore(
    subscribePlayed,
    getPlayedSnapshot,
    getEmptyPlayedSnapshot
  )
  const unplayed = playedMap[seed] !== 1

  // Duration preview from a metadata-only element while NOT the active track.
  const [localDuration, setLocalDuration] = useState(0)
  const [localFailed, setLocalFailed] = useState(false)

  // Real waveform (Task A2): decoded peak buckets for this track; null while
  // decoding or when decoding failed — the pseudo-random bars stay until
  // real peaks arrive.
  const [peaks, setPeaks] = useState<WavePeaks | null>(null)
  /** Generation guard: bumped on src change/unmount so a decode that was
   * in flight for a previous track is never applied (stale-drop). */
  const peaksGenRef = useRef(0)

  // AI speech-to-text (additive): idle → loading → done/error per voice note.
  const [transcript, setTranscript] = useState<string | null>(null)
  const [editingTranscript, setEditingTranscript] = useState(false)
  const [transcriptDraft, setTranscriptDraft] = useState('')
  const [transcribing, setTranscribing] = useState(false)
  // Device transport (Phase 4): Whisper runs locally — 'download' covers the
  // one-time model fetch (~45 MB) with a byte-accurate percentage.
  const [asrPhase, setAsrPhase] = useState<'idle' | 'download' | 'transcribing'>('idle')
  const [asrPct, setAsrPct] = useState(0)
  const asrBusy = asrPhase !== 'idle'

  const duration = active ? engine.duration : localDuration
  const current = active ? engine.current : 0
  const failed = localFailed || (active && engine.failed)
  const rate = RATES[engine.rateIdx]
  const progress = duration > 0 ? Math.min(current / duration, 1) : 0
  // Real peaks when decoded, deterministic pseudo-random bars before that.
  const bars = useMemo(
    () => (peaks ? peaksToBars(peaks, BAR_COUNT) : barHeights(seed)),
    [peaks, seed]
  )

  // Mark a voice note as played on its first successful play this session.
  useEffect(() => {
    if (active && engine.playing && !playedOnce.has(seed)) {
      playedOnce.add(seed)
      markPlayed(seed)
    }
  }, [active, engine.playing, seed])

  /**
   * Kick the lazy amplitude decode for this track. Idempotent by design:
   * the engine caches results (module-level LRU) and dedupes in-flight
   * decodes, so calling this on mount-idle AND on play costs nothing extra.
   * A result from a superseded generation (src changed / unmounted) is
   * dropped here — the stale-decode guard from Task A2.
   */
  const loadPeaks = useCallback(() => {
    const gen = peaksGenRef.current
    void requestPeaks(src).then((p) => {
      if (p && gen === peaksGenRef.current) setPeaks(p)
    })
  }, [src])

  // First play also triggers the decode directly (it may still be queued
  // for idle time) — requestPeaks dedupes, so this is free once running.
  useEffect(() => {
    if (active && playing) loadPeaks()
  }, [active, playing, loadPeaks])

  // Real waveform decode (Task A2): starts once the player has mounted AND
  // the main thread is idle — requestIdleCallback, forced after 800ms
  // (setTimeout(…, 800) on engines without idle callbacks, e.g. older
  // Safari). Cached tracks swap to their real peaks without touching the
  // network. Unmounting (or a src change) cancels the pending kick and
  // bumps the generation so a late result is ignored.
  useEffect(() => {
    peaksGenRef.current += 1
    const cached = getCachedPeaks(src)
    if (cached) {
      setPeaks(cached)
      return
    }
    setPeaks(null)
    let kicked = false
    const kick = () => {
      if (kicked) return
      kicked = true
      const gen = peaksGenRef.current
      void requestPeaks(src).then((p) => {
        if (p && gen === peaksGenRef.current) setPeaks(p)
      })
    }
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(kick, { timeout: 800 })
      return () => {
        kicked = true
        window.cancelIdleCallback(id)
      }
    }
    const t = window.setTimeout(kick, 800)
    return () => {
      kicked = true
      window.clearTimeout(t)
    }
  }, [src])

  // A seek issued while the track was still loading (duration unknown) is
  // applied as soon as the engine reports a duration.
  useEffect(() => {
    if (active && pendingSeekRef.current !== null && engine.duration > 0) {
      const r = pendingSeekRef.current
      pendingSeekRef.current = null
      engineSeekRatio(r)
    }
  }, [active, engine.duration])

  const meta = useMemo(
    () => ({ id: seed, chatId, chatTitle, sender, src }),
    [seed, chatId, chatTitle, sender, src]
  )

  const togglePlay = useCallback(() => {
    if (failed) return
    if (getEngineState().currentId !== seed) engineLoad(meta)
    engineToggle()
  }, [failed, seed, meta])

  const seekFromClientX = useCallback(
    (clientX: number) => {
      const el = waveRef.current
      if (!el || failed) return
      const rect = el.getBoundingClientRect()
      const ratio = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1)
      if (getEngineState().currentId === seed) {
        engineSeekRatio(ratio)
      } else if (localDuration > 0) {
        // Not active yet: load it into the engine (paused) and seek there.
        engineLoad(meta)
        pendingSeekRef.current = ratio
      }
    },
    [failed, seed, localDuration, meta]
  )

  function onWavePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (failed) return
    draggingRef.current = true
    // Untrusted/synthetic events can throw here — seeking must still work
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* pointer capture unavailable */
    }
    seekFromClientX(e.clientX)
  }
  function onWavePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return
    seekFromClientX(e.clientX)
  }
  function onWavePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    draggingRef.current = false
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* pointer capture unavailable */
    }
  }

  function onWaveKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (failed) return
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      const delta = e.key === 'ArrowLeft' ? -5 : 5
      if (getEngineState().currentId === seed) {
        engineSeekBy(delta)
      } else if (delta > 0 && localDuration > 0) {
        // Nothing to rewind on an unstarted track — forward jumps load it.
        engineLoad(meta)
        pendingSeekRef.current = Math.min(delta / localDuration, 1)
      }
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      togglePlay()
    }
  }

  function cycleRate() {
    // Session-wide: every VoicePlayer (and the dock) follows the new speed.
    engineCycleRate()
  }

  const transcribe = useCallback(async () => {
    if (transcribing || asrBusy) return
    // Device transport: decode + Whisper entirely on this device. Cached
    // transcripts return instantly; the model downloads once (~45 MB).
    if (transportMode === 'device') {
      const cached = cachedTranscript(seed)
      if (cached !== null) {
        setTranscript(cached)
        return
      }
      setAsrPct(0)
      setAsrPhase('download')
      try {
        const res = await fetch(src)
        const blob = await res.blob()
        const text = await transcribeAudio(blob, {
          messageId: seed,
          onProgress: (p: AsrProgress) => {
            if (p.phase === 'download') {
              setAsrPhase('download')
              if (typeof p.pct === 'number') setAsrPct(p.pct)
            } else {
              setAsrPhase('transcribing')
            }
          },
        })
        setTranscript(text)
      } catch (err) {
        toast.error(
          err instanceof Error && err.message
            ? err.message
            : 'Transcription failed. Please try again.'
        )
      } finally {
        setAsrPhase('idle')
      }
      return
    }
    // Server transport: proxied route (ffmpeg + ASR provider, cached server-side).
    // Privacy Center: this is a network feature (the audio leaves the device).
    if (!isNetworkFeatureAllowed('serverTranscription')) {
      toast.error(networkBlockedMessage('serverTranscription'))
      setAsrPhase('idle')
      return
    }
    setTranscribing(true)
    try {
      const res = await fetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId: seed }),
      })
      const data = (await res.json().catch(() => null)) as
        | { text?: string; error?: string }
        | null
      if (!res.ok || !data?.text) {
        throw new Error(data?.error ?? 'Transcription failed')
      }
      setTranscript(data.text)
    } catch (err) {
      toast.error(
        err instanceof Error && err.message
          ? err.message
          : 'Transcription failed. Please try again.'
      )
    } finally {
      setTranscribing(false)
    }
  }, [seed, transcribing, asrBusy, transportMode, src])

  const copyTranscript = useCallback(async () => {
    if (!transcript) return
    try {
      await navigator.clipboard.writeText(transcript)
      toast.success('Transcript copied')
    } catch {
      toast.error('Could not copy')
    }
  }, [transcript])

  if (failed) {
    return (
      <div className="flex min-w-[200px] items-center gap-2">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/10 text-(--wa-text-2) dark:bg-white/10">
          <Play className="h-3.5 w-3.5" />
        </span>
        <span className="text-[13px] text-(--wa-text-2)">
          Voice message — media unavailable
        </span>
      </div>
    )
  }

  return (
    <div className="flex min-w-[248px] flex-col gap-1.5">
      <div className="flex items-center gap-2.5">
      <button
        type="button"
        onClick={togglePlay}
        aria-label={
          playing
            ? 'Pause voice message'
            : unplayed
              ? 'Play voice message (unplayed)'
              : 'Play voice message'
        }
        className={cn(
          'relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white shadow-[0_1px_2px_rgba(11,20,26,0.2)] motion-safe:transition-transform motion-safe:hover:scale-105 motion-safe:active:scale-95',
          unplayed ? 'bg-sky-500' : 'bg-(--wa-accent)'
        )}
      >
        {playing ? (
          <Pause className="h-4 w-4 fill-current" />
        ) : (
          <Play className="h-4 w-4 translate-x-[1px] fill-current" />
        )}
        {unplayed && !playing && (
          <Mic
            aria-hidden="true"
            className="absolute -right-1 -top-1 h-3 w-3 rounded-full bg-sky-500 p-px text-white [filter:drop-shadow(0_1px_1px_rgba(11,20,26,0.45))]"
          />
        )}
      </button>

      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
        <div
          ref={waveRef}
          role="slider"
          tabIndex={0}
          aria-label="Voice message position"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration) || 0}
          aria-valuenow={Math.round(current)}
          aria-valuetext={`${fmtTime(current)} of ${fmtTime(duration)}`}
          onPointerDown={onWavePointerDown}
          onPointerMove={onWavePointerMove}
          onPointerUp={onWavePointerUp}
          onPointerCancel={() => (draggingRef.current = false)}
          onKeyDown={onWaveKeyDown}
          className="flex h-7 cursor-pointer touch-none items-center gap-[2px] rounded outline-none focus-visible:ring-2 focus-visible:ring-(--wa-accent)/60"
        >
          {/* Heights come from the decoded peaks pipeline once available;
              pseudo-random fallback until then. Purely visual. */}
          {bars.map((h, i) => {
            const played = (i + 0.5) / BAR_COUNT <= progress
            return (
              <span
                key={i}
                style={{ height: `${h}px` }}
                className={cn(
                  'w-[3px] shrink-0 rounded-full transition-colors duration-100',
                  played
                    ? 'bg-(--wa-accent)'
                    : 'bg-(--wa-text-2)/45 dark:bg-white/30'
                )}
              />
            )
          })}
        </div>
        <div className="flex items-center justify-between text-[10.5px] font-medium tabular-nums text-(--wa-text-2)">
          <span>{fmtTime(current)}</span>
          <span>{duration > 0 ? fmtTime(duration) : 'voice message'}</span>
        </div>
      </div>

      <button
        type="button"
        onClick={cycleRate}
        aria-label={`Playback speed ${rate}× — tap to change`}
        title="Playback speed (applies to all voice messages)"
        className="flex h-8 shrink-0 items-center rounded-full bg-black/5 px-2.5 text-[11px] font-bold tabular-nums text-(--wa-text-2) transition-colors hover:bg-black/10 dark:bg-white/10 dark:text-(--wa-text-2) dark:hover:bg-white/15"
      >
        {rate}×
      </button>

      <button
        type="button"
        onClick={transcribe}
        disabled={transcribing || asrBusy}
        aria-busy={transcribing || asrBusy}
        aria-label={
          asrPhase === 'download'
            ? `Downloading voice model ${asrPct}%`
            : transcribing || asrPhase === 'transcribing'
              ? 'Transcribing voice message'
              : 'Transcribe voice message'
        }
        title={
          transportMode === 'device'
            ? 'Transcribe on this device (private, works offline)'
            : 'Transcribe voice message'
        }
        className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-black/5 px-2.5 text-[11px] font-semibold text-(--wa-text-2) transition-colors hover:bg-black/10 disabled:cursor-default disabled:opacity-70 dark:bg-white/10 dark:text-(--wa-text-2) dark:hover:bg-white/15"
      >
        {transcribing || asrBusy ? (
          asrPhase === 'download' ? (
            <span className="tabular-nums">{asrPct}%</span>
          ) : (
            <span aria-hidden="true" className="flex items-center gap-[3px] py-2">
              {[0, 150, 300].map((delay) => (
                <span
                  key={delay}
                  style={{ animationDelay: `${delay}ms` }}
                  className="h-1 w-1 animate-pulse rounded-full bg-current motion-reduce:animate-none"
                />
              ))}
            </span>
          )
        ) : (
          <AudioLines aria-hidden="true" className="h-3.5 w-3.5" />
        )}
        <span className="hidden min-[420px]:inline">
          {asrPhase === 'download' ? 'Model' : 'Transcribe'}
        </span>
      </button>

      {/* Metadata-only element: duration preview for tracks not yet played
          through the shared engine (this element never plays). */}
      {!active && (
        <audio
          src={src}
          preload="metadata"
          className="hidden"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration
            if (isFinite(d)) setLocalDuration(d)
          }}
          onError={() => setLocalFailed(true)}
        />
      )}
      </div>

      {transcript !== null && (
        <div
          aria-live="polite"
          className="rounded-lg bg-black/[0.04] px-3 py-2 dark:bg-white/[0.06]"
        >
          {editingTranscript ? (
            <textarea
              value={transcriptDraft}
              onChange={(e) => setTranscriptDraft(e.target.value)}
              aria-label="Edit transcript"
              className="max-h-40 w-full resize-y rounded bg-white/70 p-2 text-[12.5px] text-(--wa-text) outline-none dark:bg-black/20"
            />
          ) : (
            <p className="max-h-40 overflow-y-auto whitespace-pre-wrap text-[13px] italic leading-snug text-(--wa-text)/80">
              {transcript}
            </p>
          )}
          <div className="mt-1.5 flex items-center gap-1">
            <button
              type="button"
              onClick={copyTranscript}
              className="flex h-6 items-center gap-1 rounded-full px-2 text-[11px] font-semibold text-(--wa-text-2) transition-colors hover:bg-black/10 dark:hover:bg-white/10"
            >
              <Copy aria-hidden="true" className="h-3 w-3" />
              Copy
            </button>
            {editingTranscript ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (saveCachedTranscript(seed, transcriptDraft)) {
                      setTranscript(transcriptDraft.trim())
                      setEditingTranscript(false)
                      toast.success('Transcript saved locally')
                    } else {
                      toast.error('Could not save the transcript')
                    }
                  }}
                  className="flex h-6 items-center gap-1 rounded-full px-2 text-[11px] font-semibold text-(--wa-accent)"
                >
                  <Check aria-hidden="true" className="h-3 w-3" />
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditingTranscript(false)}
                  className="flex h-6 items-center px-2 text-[11px] text-(--wa-text-2)"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setTranscriptDraft(transcript ?? '')
                  setEditingTranscript(true)
                }}
                className="flex h-6 items-center gap-1 rounded-full px-2 text-[11px] font-semibold text-(--wa-text-2) transition-colors hover:bg-black/10 dark:hover:bg-white/10"
              >
                <Pencil aria-hidden="true" className="h-3 w-3" />
                Correct
              </button>
            )}
            <button
              type="button"
              onClick={() => setTranscript(null)}
              aria-label="Dismiss transcript"
              title="Dismiss transcript"
              className="flex h-6 w-6 items-center justify-center rounded-full text-(--wa-text-2) transition-colors hover:bg-black/10 dark:hover:bg-white/10"
            >
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}