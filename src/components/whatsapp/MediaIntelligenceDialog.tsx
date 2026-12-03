'use client'

/**
 * Media Intelligence Center (v1.13). Local-only organization, OCR, document
 * safety, transcript correction, duplicate review and unified search.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import {
  Archive,
  Copy,
  FileText,
  Layers3,
  Mic2,
  ScanText,
  Search,
  Sparkles,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useData } from './data-provider'
import { OcrPanel } from './OcrPanel'
import { DocumentPanel } from './DocumentPanel'
import {
  createCollection,
  getMetadata,
  loadIndex,
  mediaKey,
  toggleCollectionItem,
  toggleFavorite,
  updateMetadata,
  type SmartItem,
} from '@/lib/media-intel/metadata'
import { classifyAttachment, CATEGORY_LABEL, type MediaCategory } from '@/lib/media-intel/classify'
import { buildLocalIndex, searchLocalIndex } from '@/lib/media-intel/search'
import { groupDuplicates } from '@/lib/media-intel/duplicates'
import { cachedTranscript, setTranscript as saveTranscript } from '@/lib/whisper-asr'

type Tab = 'overview' | 'ocr' | 'documents' | 'duplicates' | 'collections' | 'search' | 'transcripts'

interface MediaRow {
  key: string
  id: string
  chatId: string
  chatTitle: string
  name: string
  size: number | null
  sender: string | null
  ts: string
  type: string
  body: string
}

const TABS: { key: Tab; label: string; icon: React.ReactNode }[] = [
  { key: 'overview', label: 'Overview', icon: <Sparkles /> },
  { key: 'ocr', label: 'OCR', icon: <ScanText /> },
  { key: 'documents', label: 'Documents', icon: <FileText /> },
  { key: 'duplicates', label: 'Duplicates', icon: <Copy /> },
  { key: 'collections', label: 'Collections', icon: <Layers3 /> },
  { key: 'search', label: 'Search', icon: <Search /> },
  { key: 'transcripts', label: 'Transcripts', icon: <Mic2 /> },
]

export function MediaIntelligenceDialog({
  open,
  onOpenChange,
  onOpenMessage,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onOpenMessage?: (chatId: string, messageId: string) => void
}) {
  const { data } = useData()
  const [tab, setTab] = useState<Tab>('overview')
  const [rows, setRows] = useState<MediaRow[]>([])
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState('')
  const [smartCategory, setSmartCategory] = useState<MediaCategory | ''>('')
  const [scanProgress, setScanProgress] = useState(0)
  const [dupInfo, setDupInfo] = useState<{ groups: number; reclaimable: number; scanned: number } | null>(null)
  const [tick, setTick] = useState(0)

  const refresh = useCallback(async () => {
    if (!data) return
    setLoading(true)
    try {
      const media = await data.listAllMedia()
      const mapped = (media.items ?? []).map((item) => ({
        key: mediaKey(item.chatId, item.id),
        id: item.id,
        chatId: item.chatId,
        chatTitle: item.chatTitle,
        name: item.mediaName ?? item.mediaPath ?? '',
        size: item.bytes,
        sender: item.sender,
        ts: item.ts,
        type: item.type,
        body: item.body,
      }))
      setRows(mapped.slice(0, 2000))
    } catch {
      setRows([])
    } finally {
      setLoading(false)
    }
  }, [data])

  useEffect(() => {
    if (open) void refresh()
  }, [open, refresh])

  const categories = useMemo(() => {
    const counts = new Map<string, number>()
    for (const row of rows) {
      const c = classifyAttachment({ type: row.type, mediaName: row.name, body: row.body })
      counts.set(c, (counts.get(c) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }, [rows])

  const metadata = useMemo(() => loadIndex().items, [tick, open])

  const indexEntries = useMemo(
    () =>
      buildLocalIndex({
        media: rows,
        metadata,
        transcripts: Object.fromEntries(
          rows.filter((r) => r.type === 'audio').map((r) => [r.id, cachedTranscript(r.id) ?? '']),
        ),
      }),
    [rows, metadata],
  )

  const results = useMemo(
    () => (query.trim() ? searchLocalIndex(indexEntries, query.trim(), { limit: 50 }) : []),
    [indexEntries, query],
  )

  const smartItems: SmartItem[] = useMemo(
    () =>
      rows.map((r) => ({
        key: r.key,
        category: classifyAttachment({ type: r.type, mediaName: r.name, body: r.body }),
        chatId: r.chatId,
        sender: r.sender,
        ts: r.ts,
        favorite: getMetadata(r.key).favorite,
      })),
    [rows, tick],
  )

  const documents = useMemo(
    () =>
      rows
        .filter((r) => classifyAttachment({ type: r.type, mediaName: r.name }) === 'documents')
        .map((r) => ({
          key: r.key,
          name: r.name,
          size: r.size,
          chatTitle: r.chatTitle,
          sender: r.sender,
          ts: r.ts,
          messageId: r.id,
        }))
        .slice(0, 500),
    [rows],
  )

  const scanDuplicates = async () => {
    setDupInfo(null)
    setScanProgress(0)
    const candidates = rows.filter((r) => r.size && r.size < 20 * 1024 * 1024).slice(0, 60)
    const inputs: Array<{ key: string; name: string; bytes?: Uint8Array; size?: number | null }> = []
    for (let i = 0; i < candidates.length; i += 1) {
      const row = candidates[i]
      try {
        const url = await data.mediaUrl(row.chatId, row.name)
        if (!url) continue
        const res = await fetch(url, { cache: 'force-cache' })
        const bytes = new Uint8Array(await res.arrayBuffer())
        inputs.push({ key: row.key, name: row.name, bytes, size: row.size })
      } catch {
        // Missing/unreadable media is skipped, never invented.
      }
      setScanProgress(Math.round(((i + 1) / candidates.length) * 100))
    }
    const grouped = await groupDuplicates(inputs)
    setDupInfo({
      groups: grouped.groups.length,
      reclaimable: grouped.reclaimableBytes,
      scanned: inputs.length,
    })
  }

  const transcripts = useMemo(
    () => rows.filter((r) => r.type === 'audio').slice(0, 300),
    [rows],
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] max-w-3xl flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Sparkles className="h-4 w-4 text-(--wa-accent)" aria-hidden />
            Media Intelligence Center
          </DialogTitle>
          <DialogDescription>
            Everything below is local. OCR models are optional downloads; no
            media is uploaded.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Media intelligence sections">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={`flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors ${
                tab === t.key
                  ? 'bg-(--wa-accent) text-white'
                  : 'bg-black/[0.04] text-(--wa-text-2) hover:bg-black/[0.08] dark:bg-white/[0.06]'
              }`}
            >
              <span className="[&>svg]:h-3.5 [&>svg]:w-3.5">{t.icon}</span>
              {t.label}
            </button>
          ))}
        </div>

        <ScrollArea className="min-h-0 flex-1 pe-2 pb-8">
          {loading && <p className="p-4 text-center text-[12.5px]">Loading media index…</p>}

          {!loading && tab === 'overview' && (
            <div className="flex flex-col gap-3">
              <p className="text-[12.5px] text-(--wa-text-2)">
                {rows.length.toLocaleString()} indexed attachments across{' '}
                {new Set(rows.map((r) => r.chatId)).size} conversations.
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {categories.map(([category, count]) => (
                  <div key={category} className="rounded-lg bg-black/[0.03] p-2.5 dark:bg-white/[0.05]">
                    <p className="text-[11px] text-(--wa-text-2)">{CATEGORY_LABEL[category as keyof typeof CATEGORY_LABEL] ?? category}</p>
                    <p className="text-[15px] font-semibold">{count}</p>
                  </div>
                ))}
              </div>
              <p className="text-[11.5px] leading-snug text-(--wa-text-2)">
                Favorites come from message stars. Tags, notes, collections,
                OCR results and document text stay on this device and can be
                exported without private text via the sanitized metadata export.
              </p>
            </div>
          )}

          {!loading && tab === 'ocr' && <OcrPanel />}

          {!loading && tab === 'documents' && (
            <DocumentPanel items={documents} onOpenMessage={onOpenMessage} />
          )}

          {!loading && tab === 'duplicates' && (
            <div className="flex flex-col gap-3">
              <p className="text-[12px] leading-snug text-(--wa-text-2)">
                Compares file contents with SHA-256, not filenames. Only exact
                duplicates are grouped. Nothing is deleted here.
              </p>
              <Button onClick={() => void scanDuplicates()} disabled={scanProgress > 0 && scanProgress < 100} className="w-fit">
                Scan up to 60 files
              </Button>
              {scanProgress > 0 && scanProgress < 100 && <Progress value={scanProgress} aria-label="Duplicate scan progress" />}
              {dupInfo && (
                <div className="rounded-lg border border-(--wa-accent)/25 bg-(--wa-accent)/5 p-3 text-[12.5px]">
                  <p>Scanned {dupInfo.scanned} files · {dupInfo.groups} duplicate groups</p>
                  <p className="text-(--wa-text-2)">Potentially reclaimable: {(dupInfo.reclaimable / 1024 / 1024).toFixed(1)} MB</p>
                </div>
              )}
            </div>
          )}

          {!loading && tab === 'collections' && (
            <div className="flex flex-col gap-3">
              <Button
                variant="outline"
                className="w-fit"
                onClick={() => {
                  const c = createCollection(`Collection ${new Date().toLocaleDateString()}`, '', {
                    category: smartCategory || undefined,
                  })
                  if (c) {
                    setTick((v) => v + 1)
                    toast.success('Smart collection created')
                  } else toast.error('Could not save the collection')
                }}
              >
                New smart collection
              </Button>
              <label className="flex items-center gap-2 text-[12px]">
                Category
                <select
                  value={smartCategory}
                  onChange={(e) => setSmartCategory(e.target.value as MediaCategory | '')}
                  className="h-8 rounded border border-(--wa-line) bg-(--wa-panel) px-2 text-[12px]"
                >
                  <option value="">Any</option>
                  {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </label>
              {loadIndex().collections.length === 0 && (
                <p className="text-[12px] text-(--wa-text-2)">No collections yet.</p>
              )}
              {loadIndex().collections.map((c) => (
                <div key={c.id} className="rounded-lg border border-black/[0.06] p-2.5 dark:border-white/10">
                  <p className="text-[13px] font-semibold">{c.name}</p>
                  <p className="text-[11.5px] text-(--wa-text-2)">
                    {c.smart ? 'Smart collection' : `${c.itemKeys.length} items`} · {c.description || 'No description'}
                  </p>
                  {!c.smart && rows.slice(0, 12).map((r) => {
                    const favorite = getMetadata(r.key).favorite
                    return (
                      <div key={r.key} className="mt-1 flex items-center gap-2 text-[11.5px]">
                        <button
                          type="button"
                          onClick={() => { toggleCollectionItem(c.id, r.key); setTick((v) => v + 1) }}
                          className="text-(--wa-accent)"
                        >
                          {c.itemKeys.includes(r.key) ? 'Remove' : 'Add'}
                        </button>
                        <button
                          type="button"
                          onClick={() => { toggleFavorite(r.key); setTick((v) => v + 1) }}
                          aria-label="Toggle favorite"
                        >
                          {favorite ? '★' : '☆'}
                        </button>
                        <span className="truncate">{r.name || r.type}</span>
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          )}

          {!loading && tab === 'search' && (
            <div className="flex flex-col gap-3">
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search messages, filenames, OCR, transcripts, tags…"
                aria-label="Search all local media text"
              />
              {results.length === 0 && query.trim() && (
                <p className="text-[12px] text-(--wa-text-2)">No local matches.</p>
              )}
              {results.map((hit, i) => (
                <div key={`${hit.entry.key}-${i}`} className="rounded-md border border-black/[0.06] p-2.5 dark:border-white/10">
                  <p className="text-[11px] font-semibold uppercase text-(--wa-accent)">{hit.entry.source}</p>
                  <p className="truncate text-[12.5px]">{hit.entry.text}</p>
                  <p className="text-[11px] text-(--wa-text-2)">{hit.entry.chatId}</p>
                </div>
              ))}
            </div>
          )}

          {!loading && tab === 'transcripts' && (
            <div className="flex flex-col gap-2">
              {transcripts.length === 0 && <p className="text-[12px] text-(--wa-text-2)">No voice notes in the indexed media.</p>}
              {transcripts.map((r) => {
                const text = cachedTranscript(r.id)
                return (
                  <div key={r.key} className="rounded-md border border-black/[0.06] p-2.5 dark:border-white/10">
                    <p className="truncate text-[12.5px] font-medium">{r.name || 'Voice note'} · {r.chatTitle}</p>
                    <textarea
                      value={text ?? ''}
                      onChange={(e) => updateMetadata(r.key, { note: e.target.value.slice(0, 2000) })}
                      placeholder="Transcript not available on this device — transcribe it from the voice note first."
                      aria-label={`Transcript for ${r.name || 'voice note'}`}
                      className="mt-1 min-h-14 w-full resize-y rounded bg-black/[0.03] p-2 text-[11.5px] dark:bg-white/[0.05]"
                    />
                    <div className="mt-1 flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-7"
                        onClick={() => {
                          if (text && saveTranscript(r.id, text)) toast.success('Transcript saved locally')
                          else toast.error('Nothing to save')
                        }}
                      >
                        Save transcript
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="min-h-7"
                        onClick={() => text && void navigator.clipboard?.writeText(text)}
                      >
                        Copy
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </ScrollArea>

        <div className="flex items-center justify-between border-t border-black/10 pt-2 text-[11px] text-(--wa-text-2) dark:border-white/10">
          <span><Archive className="me-1 inline h-3.5 w-3.5" aria-hidden />Local metadata only — no uploads</span>
          <Button variant="ghost" size="sm" className="min-h-7" onClick={() => setTick((v) => v + 1)}>
            Refresh
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
