'use client'

/**
 * Archive Health Center (initial edition, v1.10).
 *
 * Read-only diagnostics over the current archive plus explicit, confirmed
 * repair descriptors. This dialog never deletes or rewrites source data.
 */

import { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CircleAlert,
  Database,
  HardDrive,
  Paperclip,
  ShieldCheck,
} from 'lucide-react'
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
import { analyzeHealth } from '@/lib/archive/health'
import { loadArchiveHistory } from '@/lib/archive/records'
import type { HealthReport, RepairAction } from '@/lib/archive/types'

const MAX_CHATS_SCANNED = 60

export function ArchiveHealthDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const { data } = useData()
  const [report, setReport] = useState<HealthReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmedRepair, setConfirmedRepair] = useState<RepairAction | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [truncated, setTruncated] = useState(false)
  const [mediaIncomplete, setMediaIncomplete] = useState(false)

  const scan = useCallback(async () => {
    if (!data) return
    setLoading(true)
    setError(null)
    setNote(null)
    try {
      const chats = await data.listChats()
      setTruncated(chats.length > MAX_CHATS_SCANNED)
      const scoped = chats.slice(0, MAX_CHATS_SCANNED)
      const details = await Promise.all(
        scoped.map(async (chat) => {
          try {
            return await data.getChatDetail(chat.id)
          } catch {
            return null
          }
        }),
      )
      const messages = details.flatMap((detail) =>
        (detail?.messages ?? []).map((m) => ({ ...m, chatId: m.chatId ?? detail?.chat.id ?? '' })),
      )
      let mediaFiles: string[] | undefined
      let mediaBytes = 0
      let incomplete = false
      try {
        const media = await data.listAllMedia()
        if (media.truncated) {
          incomplete = true
        } else {
          mediaFiles = (media.items ?? [])
            .map((item) => item.mediaPath ?? item.mediaName ?? '')
            .filter(Boolean)
          mediaBytes = (media.items ?? []).reduce((n, item) => n + (item.bytes ?? 0), 0)
        }
      } catch {
        // No complete media baseline → missing-media checks are skipped rather
        // than falsely reporting every reference as missing.
        incomplete = true
      }
      setMediaIncomplete(incomplete)
      const history = loadArchiveHistory()
      const next = analyzeHealth({
        chats: scoped.map((c) => ({
          id: c.id,
          title: c.title,
          messageCount: c.messageCount,
          mediaCount: c.mediaCount,
          sourceFile: c.sourceFile,
          firstAt: c.firstAt,
          lastAt: c.lastAt,
        })),
        messages: messages.map((m) => ({
          id: m.id,
          chatId: m.chatId ?? '',
          ts: m.ts,
          sender: m.sender,
          body: m.body,
          type: m.type,
          mediaPath: m.mediaPath,
          mediaName: m.mediaName,
        })),
        mediaFiles,
        parseWarnings: history.imports.flatMap((r) => r.warnings),
        lastImportAt: history.imports[history.imports.length - 1]?.at ?? null,
        lastVerifiedBackup: history.lastVerifiedBackup,
        storageBytes:
          mediaBytes + messages.reduce((n, m) => n + ((m.body ?? '').length + (m.mediaName ?? '').length) * 2, 0),
      })
      setReport(next)
    } catch {
      setError('The archive could not be scanned. Close and reopen the dialog to retry.')
    } finally {
      setLoading(false)
    }
  }, [data])

  useEffect(() => {
    if (open) void scan()
  }, [open, scan])

  const status = report?.integrityStatus ?? 'ok'
  const statusIcon =
    status === 'error' ? (
      <CircleAlert className="h-5 w-5 text-red-500" aria-hidden />
    ) : status === 'warning' ? (
      <AlertTriangle className="h-5 w-5 text-amber-500" aria-hidden />
    ) : (
      <ShieldCheck className="h-5 w-5 text-emerald-500" aria-hidden />
    )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[86vh] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Activity className="h-4 w-4 text-(--wa-accent)" aria-hidden />
            Archive Health Center
          </DialogTitle>
          <DialogDescription>
            Read-only checks over your conversations, media and import records.
            Repairs require your explicit confirmation and never remove source
            data automatically.
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <p role="status" className="p-6 text-center text-[13px] text-(--wa-text-2)">
            Scanning the archive…
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-md bg-red-500/10 p-3 text-[12.5px] text-red-600 dark:text-red-300">
            {error}
          </p>
        )}

        {report && !loading && (
          <>
            {mediaIncomplete && (
              <p role="status" className="rounded-md bg-amber-500/10 p-2.5 text-[12px] leading-snug text-amber-700 dark:text-amber-300">
                The media index was incomplete, so missing-media checks were skipped. Storage figures are estimates.
              </p>
            )}
            <div className="flex items-center gap-3 rounded-lg border border-black/[0.07] p-3 dark:border-white/10">
              {statusIcon}
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold capitalize">
                  {status === 'ok' ? 'Archive looks healthy' : `${status} — review the details`}
                </p>
                <p className="text-[11.5px] text-(--wa-text-2)">
                  Scanned {report.chats} conversations · {report.messages.toLocaleString()} messages
                  {truncated ? ` (first ${MAX_CHATS_SCANNED} only)` : ''}
                </p>
              </div>
              <Button variant="outline" size="sm" className="min-h-8" onClick={() => void scan()}>
                Rescan
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat icon={<Database className="h-3.5 w-3.5" aria-hidden />} label="Messages" value={report.messages.toLocaleString()} />
              <Stat icon={<Paperclip className="h-3.5 w-3.5" aria-hidden />} label="Missing media" value={String(report.missingMedia)} warn={report.missingMedia > 0} />
              <Stat icon={<AlertTriangle className="h-3.5 w-3.5" aria-hidden />} label="Duplicates" value={String(report.duplicateMessages)} warn={report.duplicateMessages > 0} />
              <Stat icon={<HardDrive className="h-3.5 w-3.5" aria-hidden />} label="Storage" value={formatSize(report.storageBytes)} />
            </div>

            <ScrollArea className="min-h-0 flex-1 pe-2">
              {report.issues.length === 0 ? (
                <p className="flex items-center gap-2 rounded-md bg-emerald-500/10 p-3 text-[12px] text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" aria-hidden />
                  No integrity issues detected.
                </p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {report.issues.map((issue, i) => (
                    <li
                      key={`${issue.code}-${i}`}
                      className="flex items-start gap-2 rounded-md border border-black/[0.06] p-2.5 dark:border-white/10"
                    >
                      <span
                        className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                          issue.severity === 'error'
                            ? 'bg-red-500'
                            : issue.severity === 'warning'
                              ? 'bg-amber-500'
                              : 'bg-(--wa-accent)'
                        }`}
                        aria-hidden
                      />
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-medium">{issue.message}</p>
                        {issue.detail && (
                          <p className="text-[11.5px] leading-snug text-(--wa-text-2)">{issue.detail}</p>
                        )}
                      </div>
                      {typeof issue.count === 'number' && (
                        <span className="ms-auto shrink-0 text-[11.5px] text-(--wa-text-2)">
                          {issue.count}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              <div className="mt-4">
                <p className="mb-2 text-[12px] font-semibold">Last activity</p>
                <dl className="grid grid-cols-1 gap-1 text-[12px] text-(--wa-text-2) sm:grid-cols-2">
                  <div className="flex justify-between gap-2 rounded bg-black/[0.03] px-2.5 py-1.5 dark:bg-white/[0.05]">
                    <dt>Successful import</dt>
                    <dd className="text-(--wa-text)">
                      {report.lastSuccessfulImport ? relTime(report.lastSuccessfulImport) : 'Never'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 rounded bg-black/[0.03] px-2.5 py-1.5 dark:bg-white/[0.05]">
                    <dt>Verified backup</dt>
                    <dd className="text-(--wa-text)">
                      {report.lastVerifiedBackup ? relTime(report.lastVerifiedBackup) : 'Never'}
                    </dd>
                  </div>
                </dl>
              </div>

              {report.repairs.length > 0 && (
                <div className="mt-4">
                  <p className="mb-2 text-[12px] font-semibold">Available repair actions</p>
                  <div className="flex flex-wrap gap-1.5">
                    {report.repairs.map((action) => (
                      <Button
                        key={action.id}
                        variant="outline"
                        size="sm"
                        className="min-h-8"
                        onClick={() => setConfirmedRepair(action)}
                      >
                        {action.label}
                      </Button>
                    ))}
                  </div>
                  {note && <p role="status" className="mt-2 text-[11.5px] text-(--wa-text-2)">{note}</p>}
                </div>
              )}
            </ScrollArea>
          </>
        )}
      </DialogContent>

      {/* Confirmation gate — repairs are described, never executed silently. */}
      <ConfirmRepair
        action={confirmedRepair}
        onCancel={() => setConfirmedRepair(null)}
        onConfirm={() => {
          setNote(
            confirmedRepair
              ? `"${confirmedRepair.label}" is a guided action. Open the relevant center to review the exact items before anything is changed. Nothing was modified by this dialog.`
              : null,
          )
          setConfirmedRepair(null)
        }}
      />
    </Dialog>
  )
}

function ConfirmRepair({
  action,
  onCancel,
  onConfirm,
}: {
  action: RepairAction | null
  onCancel: () => void
  onConfirm: () => void
}) {
  const [acceptedId, setAcceptedId] = useState<string | null>(null)
  if (!action) return null
  const accepted = acceptedId === action.id
  return (
    <div
      role="alertdialog"
      aria-label={`Confirm ${action.label}`}
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 p-4"
    >
      <div className="w-full max-w-sm rounded-xl border border-black/10 bg-(--wa-panel) p-4 shadow-xl dark:border-white/10">
        <h3 className="text-[14px] font-semibold">{action.label}</h3>
        <p className="mt-1 text-[12.5px] leading-snug text-(--wa-text-2)">{action.description}</p>
        {action.destructive && (
          <label className="mt-3 flex items-start gap-2 text-[12px] leading-snug">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAcceptedId(e.target.checked ? action.id : null)}
              className="mt-0.5"
            />
            I understand this action can remove or rewrite data and I have a backup.
          </label>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" size="sm" className="min-h-8" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            size="sm"
            className="min-h-8"
            disabled={action.requiresConfirmation && !accepted}
            onClick={onConfirm}
          >
            Continue
          </Button>
        </div>
      </div>
    </div>
  )
}

function Stat({
  icon,
  label,
  value,
  warn,
}: {
  icon: React.ReactNode
  label: string
  value: string
  warn?: boolean
}) {
  return (
    <div className="rounded-lg bg-black/[0.03] p-2.5 dark:bg-white/[0.05]">
      <p className="flex items-center gap-1 text-[11px] text-(--wa-text-2)">
        {icon}
        {label}
      </p>
      <p className={`mt-0.5 text-[15px] font-semibold ${warn ? 'text-amber-600 dark:text-amber-300' : ''}`}>
        {value}
      </p>
    </div>
  )
}

function relTime(iso: string): string {
  const ms = new Date(iso).getTime()
  return Number.isFinite(ms) ? formatRelativeTime(ms) : 'unknown'
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
