'use client'

/**
 * Security & vault status (v1.14) — honest local status, no misleading claims.
 */

import { useState } from 'react'
import { toast } from 'sonner'
import { Fingerprint, HardDriveDownload, LockKeyhole, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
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
import { useData } from './data-provider'
import { APP_VERSION } from '@/lib/version'
import { loadVaultState } from '@/lib/vaults/store'
import { asrModelReady, clearTranscriptCache } from '@/lib/whisper-asr'
import { OCR_MODELS } from '@/lib/media-intel/ocr'
import { forgetCloudSyncConfig } from '@/lib/cloud-sync'
import { getAiConfig } from '@/lib/ai-client'
import { loadArchiveHistory } from '@/lib/archive/records'
import { exportMetadata } from '@/lib/media-intel/metadata'

export function SecurityStatusCard({
  onOpenVaults,
  onOpenRedaction,
}: {
  onOpenVaults: () => void
  onOpenRedaction: () => void
}) {
  const { data } = useData()
  const [tick, setTick] = useState(0)
  const [confirmWipe, setConfirmWipe] = useState(false)

  // Local reads are cheap; compute during render so no effect-driven setState.
  void tick
  const asrReady = asrModelReady()
  const vaults = loadVaultState()
  const ai = getAiConfig()
  const history = loadArchiveHistory()
  const localModelCount = (asrReady ? 1 : 0) + Object.keys(OCR_MODELS).length

  const downloadDiagnostics = () => {
    const report = exportMetadata()
    const url = URL.createObjectURL(new Blob([report], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'wa-archiver-redacted-diagnostics.json'
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast.success('Redacted diagnostics downloaded')
  }

  return (
    <section aria-label="Security status" className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-(--wa-text)">
        <ShieldCheck className="h-3.5 w-3.5 text-(--wa-accent)" aria-hidden />
        Security &amp; vault status
      </h3>
      <div className="rounded-lg border border-black/10 bg-black/[0.02] p-3 text-[12px] leading-snug dark:border-white/10 dark:bg-white/[0.03]">
        <Row label="App version" value={`v${APP_VERSION}`} />
        <Row label="Active vault" value={vaults.vaults.find((v) => v.id === vaults.activeVaultId)?.name ?? 'Personal'} />
        <Row label="Vaults" value={String(vaults.vaults.length)} />
        <Row label="Vault type" value="Logical partition — not encrypted" />
        <Row label="Encryption at rest" value="Device/platform only; no SQLCipher" />
        <Row label="Biometric unlock" value="Not implemented" />
        <Row label="PIN" value="UI gate — not an encryption key" />
        <Row label="AI provider" value={ai.provider} />
        <Row label="Local models" value={`${localModelCount} tracked (Whisper/OCR packs)`} />
        <Row
          label="Backup security"
          value={history.lastVerifiedBackup ? 'Last verification recorded' : 'No verified backup yet'}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" className="min-h-8" onClick={onOpenVaults}>
          <LockKeyhole className="me-1 h-3.5 w-3.5" aria-hidden />
          Manage vaults
        </Button>
        <Button variant="outline" size="sm" className="min-h-8" onClick={onOpenRedaction}>
          <Fingerprint className="me-1 h-3.5 w-3.5" aria-hidden />
          Redact export
        </Button>
        <Button variant="outline" size="sm" className="min-h-8" onClick={downloadDiagnostics}>
          <HardDriveDownload className="me-1 h-3.5 w-3.5" aria-hidden />
          Redacted diagnostics
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="min-h-8"
          onClick={() => {
            forgetCloudSyncConfig()
            setTick((v) => v + 1)
            toast.success('Cloud credentials removed from this device')
          }}
        >
          Forget cloud credentials
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="min-h-8"
          onClick={() => {
            const n = clearTranscriptCache()
            toast.success(`${n} cached transcript${n === 1 ? '' : 's'} cleared`)
          }}
        >
          Clear transcript cache
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="min-h-8"
          onClick={() => setConfirmWipe(true)}
        >
          Delete all local data
        </Button>
      </div>

      <AlertDialog open={confirmWipe} onOpenChange={setConfirmWipe}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete all local data?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes chats, media and preferences from this device. It
              cannot be undone and is not a forensically secure erase. Take a
              verified backup first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                void data.wipe()
                setConfirmWipe(false)
              }}
            >
              Delete everything
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <p className="text-[11px] leading-snug text-(--wa-text-2)">
        Deleting data from flash storage or a browser profile is not guaranteed
        to be forensically secure. Encrypted backups and transfer files do not
        include media bytes. See the security documentation for details.
      </p>
    </section>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5">
      <span className="text-(--wa-text-2)">{label}</span>
      <span className="text-end font-medium text-(--wa-text)">{value}</span>
    </div>
  )
}
