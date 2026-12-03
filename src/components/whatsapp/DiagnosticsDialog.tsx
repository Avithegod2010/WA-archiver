'use client'

/**
 * Local-only diagnostics (v1.12). Counts and timings only — no message text.
 */

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Activity, Download, Gauge } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useData } from './data-provider'
import { APP_VERSION } from '@/lib/version'
import { loadArchiveHistory } from '@/lib/archive/records'
import { buildSanitizedReport, getTaskLog } from '@/lib/archive/perf-log'

interface Estimate {
  usage: number
  quota: number
}

export function DiagnosticsDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const { mode } = useData()
  const [estimate, setEstimate] = useState<Estimate | null>(null)
  const [chats, setChats] = useState(0)
  const [messages, setMessages] = useState(0)
  const [mediaBytes, setMediaBytes] = useState(0)
  const [lastImport, setLastImport] = useState<string | null>(null)
  const [lastBackup, setLastBackup] = useState<string | null>(null)
  const [tasks, setTasks] = useState(() => getTaskLog().slice(-6))

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void (async () => {
      try {
        const history = loadArchiveHistory()
        const latest = history.imports[history.imports.length - 1]
        if (cancelled) return
        setLastImport(latest?.at ?? null)
        setLastBackup(history.lastVerifiedBackup)
        setTasks(getTaskLog().slice(-6))
      } catch {
        /* diagnostics are optional */
      }
      try {
        const storage = navigator.storage
        if (storage?.estimate) {
          const e = await storage.estimate()
          if (!cancelled) setEstimate({ usage: e.usage ?? 0, quota: e.quota ?? 0 })
        }
      } catch {
        /* unsupported browser */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open])

  // Chat/message counts are refreshed whenever the dialog opens; the data
  // provider is the single source of truth for both transports.
  const data = useData().data
  useEffect(() => {
    if (!open) return
    let cancelled = false
    void (async () => {
      try {
        const list = await data.listChats()
        if (cancelled) return
        setChats(list.length)
        setMessages(list.reduce((n, c) => n + (c.messageCount || 0), 0))
      } catch {
        /* keep previous values */
      }
      try {
        const media = await data.listAllMedia()
        if (!cancelled) {
          setMediaBytes((media.items ?? []).reduce((n, i) => n + (i.bytes ?? 0), 0))
        }
      } catch {
        /* media hub unavailable */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open, data])

  const dbEstimate = messages * 160 + mediaBytes

  const exportReport = () => {
    const report = buildSanitizedReport({
      appVersion: APP_VERSION,
      storageEngine: mode === 'device' ? 'on-device SQLite (WASM/OPFS)' : 'server SQLite (Prisma)',
      chats,
      messages,
      databaseBytes: dbEstimate,
      cacheBytes: estimate?.usage ?? 0,
      quotaBytes: estimate?.quota ?? 0,
      lastImportAt: lastImport,
      lastVerifiedBackup: lastBackup,
    })
    const url = URL.createObjectURL(new Blob([report], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `wa-archiver-diagnostics-${new Date().toISOString().slice(0, 10)}.json`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast.success('Sanitized diagnostics downloaded')
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Gauge className="h-4 w-4 text-(--wa-accent)" aria-hidden />
            Performance diagnostics
          </DialogTitle>
          <DialogDescription>
            Local counts and timings only. The export contains no message text,
            filenames, credentials or personal data.
          </DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-2 gap-2 text-[12px]">
          <Item label="App version" value={`v${APP_VERSION}`} />
          <Item
            label="Storage engine"
            value={mode === 'device' ? 'On-device SQLite' : 'Server SQLite'}
          />
          <Item label="Conversations" value={String(chats)} />
          <Item label="Messages" value={messages.toLocaleString()} />
          <Item label="Database (est.)" value={format(dbEstimate)} />
          <Item label="Media bytes" value={format(mediaBytes)} />
          <Item label="Cache / site data" value={estimate ? format(estimate.usage) : 'unavailable'} />
          <Item label="Quota" value={estimate ? format(estimate.quota) : 'unavailable'} />
          <Item label="Last import" value={lastImport ? new Date(lastImport).toLocaleString() : 'not recorded'} />
          <Item label="Verified backup" value={lastBackup ? new Date(lastBackup).toLocaleString() : 'never'} />
        </dl>

        <div>
          <p className="flex items-center gap-1.5 text-[12.5px] font-semibold">
            <Activity className="h-3.5 w-3.5 text-(--wa-accent)" aria-hidden />
            Recent task timings
          </p>
          {tasks.length === 0 ? (
            <p className="mt-1 text-[11.5px] text-(--wa-text-2)">
              No timings recorded yet.
            </p>
          ) : (
            <ul className="mt-1 flex flex-col gap-1">
              {tasks.map((t, i) => (
                <li key={`${t.at}-${i}`} className="flex justify-between text-[11.5px] text-(--wa-text-2)">
                  <span>{t.task}</span>
                  <span>{t.ms} ms</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <Button onClick={exportReport} className="min-h-10 gap-1.5">
          <Download className="h-4 w-4" aria-hidden />
          Export sanitized report
        </Button>
      </DialogContent>
    </Dialog>
  )
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-black/[0.03] px-2.5 py-1.5 dark:bg-white/[0.05]">
      <dt className="text-[11px] text-(--wa-text-2)">{label}</dt>
      <dd className="truncate font-medium text-(--wa-text)">{value}</dd>
    </div>
  )
}

function format(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}
