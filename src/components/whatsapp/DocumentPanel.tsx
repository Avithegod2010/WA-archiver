'use client'

/**
 * DocumentPanel — local document triage for v1.13.
 *
 * Lists attachments grouped by detected format with metadata-backed favorites
 * and tags. Previews are metadata-only: no file bytes are read or rendered by
 * this view, and active formats (HTML/SVG/scripts/macros) are never previewed.
 */

import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  FileText,
  Heart,
  MessageSquare,
  Search,
  ShieldAlert,
  ShieldCheck,
  Tag,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import {
  buildSafePreviewHtml,
  detectDocumentFormat,
  documentPreviewModel,
  type DocumentFormat,
} from '@/lib/media-intel/documents'
import {
  getMetadata,
  updateMetadata,
  type MediaMetadata,
} from '@/lib/media-intel/metadata'

export interface DocumentPanelItem {
  key: string
  name: string
  size?: number | null
  chatTitle?: string
  sender?: string | null
  ts?: string
  messageId?: string
}

export interface DocumentPanelProps {
  items: DocumentPanelItem[]
  onOpenMessage?: (chatId: string, messageId: string) => void
}

const EMPTY_META: Record<string, MediaMetadata> = {}
function serverMetaSnapshot(): Record<string, MediaMetadata> {
  return EMPTY_META
}

const FORMAT_LABEL: Record<DocumentFormat, string> = {
  pdf: 'PDF documents',
  text: 'Text files',
  office: 'Office documents',
  ebook: 'E-books',
  archive: 'Archives',
  image: 'Images',
  html: 'HTML (blocked)',
  svg: 'SVG (blocked)',
  script: 'Scripts (blocked)',
  macro: 'Macro-enabled files (blocked)',
  unknown: 'Other formats (blocked)',
}

const GROUP_ORDER: DocumentFormat[] = [
  'pdf', 'text', 'office', 'ebook', 'archive', 'image',
  'html', 'svg', 'script', 'macro', 'unknown',
]

function chatIdOf(item: DocumentPanelItem): string {
  const split = item.key.indexOf('::')
  return split > 0 ? item.key.slice(0, split) : item.key
}

function shortDate(ts?: string): string {
  if (!ts) return 'Unknown date'
  const date = new Date(ts)
  return Number.isNaN(date.getTime()) ? ts.slice(0, 10) : date.toISOString().slice(0, 10)
}

function sizeLabel(size?: number | null): string {
  if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) return 'Unknown size'
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

interface RowProps {
  item: DocumentPanelItem
  meta: MediaMetadata | undefined
  expanded: boolean
  onToggle: (key: string) => void
  onFavorite: (item: DocumentPanelItem) => void
  onAddTag: (item: DocumentPanelItem, tag: string) => void
  onRemoveTag: (item: DocumentPanelItem, tag: string) => void
  onOpenMessage?: (chatId: string, messageId: string) => void
}

function DocumentRow({
  item,
  meta,
  expanded,
  onToggle,
  onFavorite,
  onAddTag,
  onRemoveTag,
  onOpenMessage,
}: RowProps) {
  const [tagDraft, setTagDraft] = useState('')
  const detection = detectDocumentFormat(item.name)
  const chatId = chatIdOf(item)
  const model = documentPreviewModel({
    name: item.name,
    size: item.size ?? undefined,
    chatId,
    sender: item.sender,
    ts: item.ts,
    messageId: item.messageId,
  })

  const previewLines = [
    `Name: ${item.name}`,
    `Format: ${FORMAT_LABEL[detection.format]}`,
    `Size: ${sizeLabel(item.size)}`,
    `Source chat: ${item.chatTitle || chatId || 'Unknown'}`,
    `Sender: ${item.sender || 'Unknown'}`,
    `Date: ${shortDate(item.ts)}`,
    '',
    model.needsOcr
      ? 'No file content was read in this view. OCR is opt-in and handles PDFs and scanned images.'
      : 'No file content was read in this view. Text preview requires an opt-in local parser.',
  ]
  const previewHtml = buildSafePreviewHtml(previewLines.join('\n'), 'en')

  return (
    <li className="rounded-xl border border-black/8 bg-(--wa-panel-2) p-3 dark:border-white/8">
      <div className="flex flex-wrap items-start gap-2">
        <FileText className="mt-0.5 size-4 shrink-0 text-(--wa-text-2)" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="break-all text-[13px] font-medium text-(--wa-text)">{item.name}</span>
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold',
                detection.safe
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-red-500/15 text-red-700 dark:text-red-300',
              )}
            >
              {detection.safe ? (
                <ShieldCheck className="size-3" aria-hidden="true" />
              ) : (
                <ShieldAlert className="size-3" aria-hidden="true" />
              )}
              {detection.safe ? 'Safe format' : 'Blocked'}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-(--wa-text-2)">
            <span>{sizeLabel(item.size)}</span>
            <span>Source: {item.chatTitle || chatId || 'Unknown chat'}</span>
            <span>{item.sender || 'Unknown sender'}</span>
            <span>{shortDate(item.ts)}</span>
          </div>
          {!detection.safe && detection.reason && (
            <p className="mt-1 text-[11.5px] text-red-700 dark:text-red-300">
              {detection.reason}
            </p>
          )}
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8 shrink-0"
          aria-pressed={meta?.favorite === true}
          aria-label={meta?.favorite ? 'Remove from favorites' : 'Add to favorites'}
          title={meta?.favorite ? 'Remove from favorites' : 'Add to favorites'}
          onClick={() => onFavorite(item)}
        >
          <Heart
            className={cn(
              'size-4',
              meta?.favorite === true && 'fill-current text-rose-500',
            )}
            aria-hidden="true"
          />
        </Button>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 text-[11.5px]"
          onClick={() => onToggle(item.key)}
          aria-expanded={expanded}
        >
          {expanded ? 'Hide preview' : 'Preview'}
        </Button>
        {onOpenMessage && item.messageId && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 text-[11.5px]"
            onClick={() => onOpenMessage(chatId, item.messageId!)}
          >
            <MessageSquare className="size-3.5" aria-hidden="true" />
            Open message
          </Button>
        )}
        <form
          className="flex min-w-0 flex-1 items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            onAddTag(item, tagDraft)
            setTagDraft('')
          }}
        >
          <Input
            value={tagDraft}
            onChange={(event) => setTagDraft(event.target.value)}
            placeholder="Add tag"
            aria-label={`Add tag to ${item.name}`}
            className="h-7 min-w-24 text-[11.5px]"
          />
          <Button
            type="submit"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-[11.5px]"
            disabled={!tagDraft.trim()}
          >
            Add
          </Button>
        </form>
      </div>

      {(meta?.tags?.length ?? 0) > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {meta?.tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1 rounded-full bg-(--wa-accent)/12 px-2 py-0.5 text-[10.5px] text-(--wa-text)"
            >
              <Tag className="size-3" aria-hidden="true" />
              {tag}
              <button
                type="button"
                className="rounded-full p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                aria-label={`Remove tag ${tag}`}
                title={`Remove tag ${tag}`}
                onClick={() => onRemoveTag(item, tag)}
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}

      {expanded && (
        <div className="mt-3 border-t border-black/8 pt-3 dark:border-white/8">
          {detection.safe ? (
            <iframe
              title={`Safe preview of ${item.name}`}
              srcDoc={previewHtml}
              sandbox=""
              className="h-48 w-full rounded-lg border border-black/8 bg-(--wa-panel) text-(--wa-text) dark:border-white/8"
            />
          ) : (
            <p className="text-[12px] leading-relaxed text-(--wa-text-2)">
              Preview disabled: {detection.reason ?? 'this format may contain active content.'}{' '}
              Open the original file only in a trusted local app.
            </p>
          )}
        </div>
      )}
    </li>
  )
}

/** Searchable, format-grouped document list backed entirely by local metadata. */
export function DocumentPanel({ items, onOpenMessage }: DocumentPanelProps) {
  const [query, setQuery] = useState('')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)

  // Storage is local-only; useSyncExternalStore keeps hydration safe and reads
  // metadata lazily instead of mirroring it into component state in an effect.
  const signature = items.map((item) => item.key).join('\u0000')
  const listeners = useRef<Set<() => void>>(new Set())
  const cache = useRef<{ signature: string; value: Record<string, MediaMetadata> }>({
    signature: '',
    value: EMPTY_META,
  })

  const subscribe = useCallback((callback: () => void) => {
    listeners.current.add(callback)
    const onStorage = () => callback()
    window.addEventListener('storage', onStorage)
    return () => {
      listeners.current.delete(callback)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const getSnapshot = useCallback(() => {
    if (cache.current.signature !== signature) {
      const next: Record<string, MediaMetadata> = {}
      for (const key of signature ? signature.split('\u0000') : []) {
        next[key] = getMetadata(key)
      }
      cache.current = { signature, value: next }
    }
    return cache.current.value
  }, [signature])

  const metaMap = useSyncExternalStore(subscribe, getSnapshot, serverMetaSnapshot)

  const refresh = () => {
    cache.current = { signature: '', value: EMPTY_META }
    for (const listener of listeners.current) listener()
  }

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter((item) => {
      const meta = metaMap[item.key]
      const fields = [
        item.name,
        item.chatTitle,
        item.sender,
        item.ts,
        item.messageId,
        ...(meta?.tags ?? []),
      ]
      return fields.some((field) => field && field.toLowerCase().includes(q))
    })
  }, [items, query, metaMap])

  const groups = useMemo(() => {
    const byFormat = new Map<DocumentFormat, DocumentPanelItem[]>()
    for (const item of visible) {
      const format = detectDocumentFormat(item.name).format
      const bucket = byFormat.get(format)
      if (bucket) bucket.push(item)
      else byFormat.set(format, [item])
    }
    return GROUP_ORDER.filter((format) => byFormat.has(format)).map((format) => ({
      format,
      entries: byFormat.get(format) ?? [],
    }))
  }, [visible])

  const handleFavorite = (item: DocumentPanelItem) => {
    updateMetadata(item.key, { favorite: !(metaMap[item.key]?.favorite === true) })
    refresh()
  }

  const handleAddTag = (item: DocumentPanelItem, tag: string) => {
    const value = tag.trim().slice(0, 60)
    if (!value) return
    const tags = metaMap[item.key]?.tags ?? []
    if (tags.some((existing) => existing.toLowerCase() === value.toLowerCase())) return
    updateMetadata(item.key, { tags: [...tags, value] })
    refresh()
  }

  const handleRemoveTag = (item: DocumentPanelItem, tag: string) => {
    const tags = metaMap[item.key]?.tags ?? []
    updateMetadata(item.key, { tags: tags.filter((existing) => existing !== tag) })
    refresh()
  }

  return (
    <section className="flex h-full flex-col gap-3" aria-label="Documents">
      <header className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold text-(--wa-text)">Documents</h2>
          <p className="text-[11.5px] text-(--wa-text-2)">
            Local metadata and safe previews — no file content is read in this view.
          </p>
        </div>
        <div className="relative w-56 max-w-full">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-(--wa-text-2)"
            aria-hidden="true"
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search documents"
            aria-label="Search documents"
            className="h-8 pl-8 text-[12px]"
          />
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
        {groups.length === 0 && (
          <p className="rounded-xl border border-dashed border-black/15 p-6 text-center text-[12.5px] text-(--wa-text-2) dark:border-white/15">
            {items.length === 0
              ? 'No documents found in the selected chats.'
              : 'No documents match your search.'}
          </p>
        )}
        {groups.map((group) => (
          <div key={group.format}>
            <div className="mb-1.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-(--wa-text-2)">
              <span className="truncate">{FORMAT_LABEL[group.format]}</span>
              <span className="rounded-full bg-black/8 px-1.5 text-[10px] dark:bg-white/10">
                {group.entries.length}
              </span>
            </div>
            <ul className="space-y-2">
              {group.entries.map((item) => (
                <DocumentRow
                  key={item.key}
                  item={item}
                  meta={metaMap[item.key]}
                  expanded={selectedKey === item.key}
                  onToggle={(key) => setSelectedKey((prev) => (prev === key ? null : key))}
                  onFavorite={handleFavorite}
                  onAddTag={handleAddTag}
                  onRemoveTag={handleRemoveTag}
                  onOpenMessage={onOpenMessage}
                />
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}
