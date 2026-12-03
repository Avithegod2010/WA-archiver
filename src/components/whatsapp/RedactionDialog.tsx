'use client'

/**
 * Non-destructive export redaction (v1.14). Never touches source messages.
 */

import { useState } from 'react'
import { toast } from 'sonner'
import { Download, EyeOff, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  markRedacted,
  redactExportJson,
  redactText,
  type RedactionKind,
  type RedactionRule,
} from '@/lib/redaction/redact'
import { haptic } from '@/lib/haptics'

const KINDS: RedactionKind[] = [
  'name', 'phone', 'email', 'id', 'location', 'attachment', 'message',
]

export function RedactionDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
}) {
  const [source, setSource] = useState('')
  const [rules, setRules] = useState<RedactionRule[]>([])
  const [kind, setKind] = useState<RedactionKind>('name')
  const [value, setValue] = useState('')

  const preview = redactText(source, rules)

  const addRule = () => {
    if (!value.trim()) return
    setRules((prev) => [...prev, { kind, value: value.trim() }])
    setValue('')
    haptic.tap()
  }

  const download = () => {
    const trimmed = source.trim()
    const isJson = trimmed.startsWith('{') || trimmed.startsWith('[')
    const output = isJson ? redactExportJson(trimmed, rules) : preview.text
    const blob = new Blob([output], { type: isJson ? 'application/json' : 'text/plain' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = markRedacted(isJson ? 'archive.json' : 'archive.txt')
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    haptic.success()
    toast.success('Redacted copy downloaded — originals untouched')
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <EyeOff className="h-4 w-4 text-(--wa-accent)" aria-hidden />
            Export redaction
          </DialogTitle>
          <DialogDescription>
            Paste text or a JSON export, preview replacements, then download a
            sanitized copy. Nothing here changes your archive.
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pe-1">
          <textarea
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder="Paste text or a JSON export here…"
            aria-label="Text to redact"
            className="min-h-28 w-full resize-y rounded-md border border-black/10 bg-white/60 p-2 font-mono text-[11.5px] dark:border-white/10 dark:bg-white/5"
          />

          <div className="flex flex-wrap items-end gap-2">
            <label className="text-[11px] text-(--wa-text-2)">
              Detect
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as RedactionKind)}
                className="mt-1 h-8.5 rounded-md border border-black/10 bg-white/60 px-2 text-[12px] dark:border-white/10 dark:bg-white/5"
              >
                {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </label>
            <label className="min-w-0 flex-1 text-[11px] text-(--wa-text-2)">
              Exact value (optional — blank uses pattern detection)
              <Input
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="Name, phone, message text…"
                aria-label="Exact value to redact"
                className="mt-1 h-8.5"
              />
            </label>
            <Button size="sm" className="min-h-8.5" onClick={addRule}>
              <Plus className="me-1 h-3.5 w-3.5" aria-hidden />
              Add rule
            </Button>
          </div>

          {rules.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {rules.map((r, i) => (
                <li key={`${r.kind}-${i}`} className="flex items-center gap-1 rounded-full bg-black/5 px-2 py-1 text-[11px] dark:bg-white/10">
                  <span className="font-semibold">{r.kind}</span>
                  <span className="max-w-32 truncate text-(--wa-text-2)">{r.value ?? 'pattern'}</span>
                  <button
                    type="button"
                    aria-label="Remove rule"
                    onClick={() => setRules((prev) => prev.filter((_, n) => n !== i))}
                  >
                    <Trash2 className="h-3 w-3" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div>
            <p className="mb-1 text-[11.5px] font-semibold">
              Sanitized preview · {preview.redactedCount} change{preview.redactedCount === 1 ? '' : 's'}
            </p>
            <textarea
              value={preview.text}
              readOnly
              aria-label="Redacted preview"
              className="min-h-28 w-full resize-y rounded-md border border-(--wa-accent)/25 bg-(--wa-accent)/5 p-2 font-mono text-[11.5px] text-(--wa-text)"
            />
          </div>

          <p className="text-[11px] leading-snug text-(--wa-text-2)">
            Hidden metadata removal from documents and images is best-effort.
            Review the preview before sharing; redacted outputs are visibly
            marked with a file name prefix.
          </p>
        </div>

        <div className="flex justify-end gap-2 border-t border-black/10 pt-2 dark:border-white/10">
          <Button variant="outline" size="sm" className="min-h-9" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button size="sm" className="min-h-9" disabled={!source.trim()} onClick={download}>
            <Download className="me-1 h-3.5 w-3.5" aria-hidden />
            Download redacted copy
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
