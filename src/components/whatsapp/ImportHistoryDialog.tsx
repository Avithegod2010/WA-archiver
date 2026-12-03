'use client'

/**
 * Import History Center (v1.10).
 *
 * A read-first timeline of imports, merges, preserved original exports and
 * backup verifications. Undo and reparse are explicit, confirmed actions —
 * nothing here modifies a preserved original automatically.
 */

import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArchiveRestore,
  CheckCircle2,
  Clock3,
  Database,
  FileArchive,
  History,
  RotateCcw,
  Trash2,
} from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useData } from './data-provider'
import { formatRelativeTime } from './backup-reminder'
import { parseWhatsAppText } from '@/lib/whatsapp-parser'
import {
  clearArchiveHistory,
  getOriginal,
  loadArchiveHistory,
  reparseOriginal,
  undoMerge,
} from '@/lib/archive/records'
import type {
  ArchiveHistory,
  ImportRecord,
  MergeRecord,
  OriginalExportRecord,
} from '@/lib/archive/types'

type Filter = 'all' | 'imports' | 'merges' | 'originals' | 'backups'

interface TimelineEntry {
  id: string
  at: string
  kind: Filter
  title: string
  subtitle: string
  detail: string
  warnings: number
}

function shorten(value: string, max = 12): string {
  if (!value) return '—'
  return value.length <= max ? value : `${value.slice(0, max)}…`
}

function checksumLabel(value: string | null): string {
  if (!value) return ''
  return `${value.startsWith('fnv:') ? 'fnv1a' : 'sha256'} ${shorten(value, 12)}`
}

function relTime(iso: string): string {
  const ms = new Date(iso).getTime()
  return Number.isFinite(ms) ? formatRelativeTime(ms) : 'unknown'
}

export function ImportHistoryDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const { data } = useData()
  const [history, setHistory] = useState<ArchiveHistory>(() => loadArchiveHistory())
  const [filter, setFilter] = useState<Filter>('all')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<{
    kind: 'undo' | 'clear'
    id?: string
  } | null>(null)
  const [reparseId, setReparseId] = useState<string | null>(null)
  const [reparseReport, setReparseReport] = useState<string | null>(null)

  const reload = () => setHistory(loadArchiveHistory())

  useEffect(() => {
    if (open) {
      reload()
      setReparseId(null)
      setReparseReport(null)
    }
  }, [open])

  const entries = useMemo<TimelineEntry[]>(() => {
    const out: TimelineEntry[] = []
    for (const r of history.imports) {
      out.push({
        id: r.id,
        at: r.at,
        kind: 'imports',
        title: r.title || r.fileName || 'Imported conversation',
        subtitle: `${r.kind} · ${r.messagesAdded} added · ${r.duplicatesSkipped} duplicates skipped`,
        detail:
          `${r.attachmentsAdded} attachments · ${r.missingAttachments} missing · ` +
          `parser ${r.parserVersion} · ${r.status}` +
          (r.checksum ? ` · ${checksumLabel(r.checksum)}` : ''),
        warnings: r.warnings.length,
      })
    }
    for (const m of history.merges) {
      out.push({
        id: m.id,
        at: m.at,
        kind: 'merges',
        title: `Merge into ${m.targetTitle || m.targetChatId}`,
        subtitle: `${m.added} added · ${m.duplicatesSkipped} duplicates skipped · ${m.conflicts} conflicts`,
        detail: `${m.source || 'Unknown source'}${m.undoneAt ? ` · undone ${relTime(m.undoneAt)}` : ''}`,
        warnings: m.conflicts,
      })
    }
    for (const o of history.originals) {
      out.push({
        id: o.id,
        at: o.at,
        kind: 'originals',
        title: o.fileName || 'Preserved original',
        subtitle: `${o.bytes.toLocaleString()} bytes · parser ${o.parserVersion}`,
        detail: `${checksumLabel(o.checksum)} · reparsed ${o.reparseCount}× · ${o.unparsedLines.length} unparsed lines`,
        warnings: o.unparsedLines.length,
      })
    }
    for (const v of history.backupVerifications) {
      out.push({
        id: `${v.checksum ?? 'backup'}-${v.messages}-${out.length}`,
        at: v.issues.length ? new Date().toISOString() : (history.lastVerifiedBackup ?? new Date().toISOString()),
        kind: 'backups',
        title: v.ok ? 'Backup verified' : 'Backup verification issue',
        subtitle: `${v.chats} chats · ${v.messages} messages · ${formatPreviewSize(v.bytes)}`,
        detail: `${v.issues.length} issues · ${v.warnings.length} warnings · ${v.format}`,
        warnings: v.issues.length + v.warnings.length,
      })
    }
    return out.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
  }, [history])

  const shown = filter === 'all' ? entries : entries.filter((e) => e.kind === filter)
  const selectedOriginal = reparseId ? getOriginal(reparseId) : null

  const runUndo = async (mergeId: string) => {
    if (!data) return
    setBusyId(mergeId)
    try {
      const result = await undoMerge(mergeId, (id) => data.deleteMessage(id))
      setReparseReport(
        result.ok
          ? `Merge undone — ${result.deleted} message${result.deleted === 1 ? '' : 's'} removed.`
          : result.reason === 'already-undone'
            ? 'This merge was already undone.'
            : `Undo incomplete — ${result.failed} message${result.failed === 1 ? '' : 's'} could not be removed.`,
      )
      reload()
    } catch {
      setReparseReport('Undo failed. Check the app log and try again.')
    } finally {
      setBusyId(null)
      setConfirm(null)
    }
  }

  const runReparse = (id: string) => {
    const result = reparseOriginal(id)
    if (!result) {
      setReparseReport('The preserved original is no longer available.')
      return
    }
    try {
      const parsed = parseWhatsAppText(result.sourceText)
      setReparseReport(
        `Reparsed with the current parser: ${parsed.messages.length} messages, ` +
          `${parsed.participants.length} participants, ${parsed.warnings.length} warnings. ` +
          'Nothing was written to the archive — review before re-importing.',
      )
    } catch {
      setReparseReport('Reparse failed — the preserved source could not be read.')
    }
    reload()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[86vh] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <History className="h-4 w-4 text-(--wa-accent)" aria-hidden />
            Import History Center
          </DialogTitle>
          <DialogDescription>
            Every import, merge, preserved original and backup verification in
            one timeline. Undo asks for confirmation; reparse is read-only and
            never changes the archive.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="History filter">
          {([
            ['all', 'All'],
            ['imports', 'Imports'],
            ['merges', 'Merges'],
            ['originals', 'Originals'],
            ['backups', 'Backups'],
          ] as [Filter, string][]).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              aria-pressed={filter === key}
              className={`min-h-8 rounded-md px-2.5 text-[12px] font-medium transition-colors ${
                filter === key
                  ? 'bg-(--wa-accent) text-white'
                  : 'bg-black/[0.04] text-(--wa-text-2) hover:bg-black/[0.08] dark:bg-white/[0.06] dark:hover:bg-white/[0.1]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {reparseReport && (
          <p
            role="status"
            className="rounded-md border border-(--wa-accent)/30 bg-(--wa-accent)/5 p-2.5 text-[12px] leading-snug text-(--wa-text)"
          >
            {reparseReport}
          </p>
        )}

        {shown.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg bg-black/[0.03] p-8 text-center dark:bg-white/[0.05]">
            <Clock3 className="h-7 w-7 text-(--wa-text-2)" aria-hidden />
            <p className="text-[13px] font-medium">Nothing recorded yet</p>
            <p className="max-w-sm text-[12px] leading-snug text-(--wa-text-2)">
              Import an export to start a timeline. Originals are preserved only
              when you choose “Keep original export” in the import dialog.
            </p>
          </div>
        ) : (
          <ScrollArea className="min-h-0 flex-1 pe-2">
            <ol className="flex flex-col gap-2">
              {shown.map((e) => (
                <li
                  key={`${e.kind}-${e.id}`}
                  className="rounded-lg border border-black/[0.07] p-3 dark:border-white/10"
                >
                  <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
                    <KindIcon kind={e.kind} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold text-(--wa-text)">
                        {e.title}
                      </p>
                      <p className="text-[11.5px] text-(--wa-text-2)">{e.subtitle}</p>
                    </div>
                    <time
                      dateTime={e.at}
                      className="shrink-0 text-[11px] text-(--wa-text-2)"
                    >
                      {relTime(e.at)}
                    </time>
                  </div>
                  <p className="mt-1.5 break-words text-[11.5px] leading-snug text-(--wa-text-2)">
                    {e.detail}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {e.warnings > 0 && (
                      <span className="inline-flex min-h-6 items-center gap-1 rounded bg-amber-500/10 px-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="h-3 w-3" aria-hidden />
                        {e.warnings} warning{e.warnings === 1 ? '' : 's'}
                      </span>
                    )}
                    {e.kind === 'merges' && !history.merges.find((m) => m.id === e.id)?.undoneAt && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-8"
                        disabled={
                          busyId === e.id ||
                          (history.merges.find((m) => m.id === e.id)?.addedMessageIds.length ?? 0) === 0
                        }
                        onClick={() => setConfirm({ kind: 'undo', id: e.id })}
                        title={
                          (history.merges.find((m) => m.id === e.id)?.addedMessageIds.length ?? 0) === 0
                            ? 'Undo is unavailable because the exact message ids were not captured for this merge.'
                            : 'Remove only the messages added by this merge'
                        }
                      >
                        <RotateCcw className="me-1 h-3.5 w-3.5" aria-hidden />
                        Undo merge
                      </Button>
                    )}
                    {e.kind === 'originals' && (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          className="min-h-8"
                          onClick={() => {
                            setReparseId(e.id)
                            setReparseReport(null)
                          }}
                        >
                          Review original
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="min-h-8"
                          onClick={() => runReparse(e.id)}
                        >
                          <ArchiveRestore className="me-1 h-3.5 w-3.5" aria-hidden />
                          Reparse
                        </Button>
                      </>
                    )}
                  </div>
                  {reparseId === e.id && selectedOriginal && (
                    <div className="mt-2 rounded bg-black/[0.03] p-2 dark:bg-white/[0.05]">
                      <p className="mb-1 text-[11px] font-semibold">
                        Unparsed source lines ({selectedOriginal.unparsedLines.length})
                      </p>
                      <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words text-[11px] leading-snug text-(--wa-text-2)">
                        {selectedOriginal.unparsedLines.slice(0, 20).join('\n') || '(none)'}
                      </pre>
                      <p className="mt-1 text-[11px] text-(--wa-text-2)">
                        The original file is stored unmodified. Reparsing never
                        overwrites it.
                      </p>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </ScrollArea>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/10 pt-3 dark:border-white/10">
          <p className="text-[11.5px] text-(--wa-text-2)">
            Kept on this device · {history.imports.length} imports ·{' '}
            {history.merges.length} merges · {history.originals.length} originals
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="min-h-8 text-destructive"
            onClick={() => setConfirm({ kind: 'clear' })}
          >
            <Trash2 className="me-1 h-3.5 w-3.5" aria-hidden />
            Clear history metadata
          </Button>
        </div>
      </DialogContent>

      <AlertDialog open={confirm !== null} onOpenChange={(v) => !v && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.kind === 'undo' ? 'Undo this merge?' : 'Clear history metadata?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === 'undo'
                ? 'Only the messages added by this merge are removed. Existing messages and preserved originals are untouched.'
                : 'This clears the timeline metadata only. It does not delete chats, messages or preserved original files.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirm?.kind === 'undo' && confirm.id) void runUndo(confirm.id)
                else if (confirm?.kind === 'clear') {
                  clearArchiveHistory()
                  reload()
                  setConfirm(null)
                }
              }}
            >
              {confirm?.kind === 'undo' ? 'Undo merge' : 'Clear metadata'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  )
}

function KindIcon({ kind }: { kind: Filter }) {
  const cls = 'h-4 w-4 shrink-0 text-(--wa-accent)'
  if (kind === 'merges') return <Database className={cls} aria-hidden />
  if (kind === 'originals') return <FileArchive className={cls} aria-hidden />
  if (kind === 'backups') return <CheckCircle2 className={cls} aria-hidden />
  return <ArchiveRestore className={cls} aria-hidden />
}

function formatPreviewSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'unknown size'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

// Keep the import record type referenced for future detail views.
export type { ImportRecord, MergeRecord, OriginalExportRecord }
