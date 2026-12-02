'use client'

/**
 * Manual device transfer (v1.9.2) — the secure replacement for the retired
 * "pairing code" flow.
 *
 * SEND: build the normal JSON backup, encrypt it locally with the existing
 *       PBKDF2(310k) + AES-GCM-256 envelope, download the resulting
 *       `.wasync` file and show its SHA-256 fingerprint. The passphrase is
 *       never written into the file, the file name or the clipboard.
 * RECEIVE: pick that file, enter the passphrase, decrypt locally and import.
 *
 * The retired `WAARCHIVER1.` codes are detected and refused, with rotation
 * guidance, because those codes exposed cloud credentials and the sync
 * passphrase in Base64 (see src/lib/transfer-manual.ts).
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileKey2,
  Loader2,
  Lock,
  ShieldAlert,
  Upload,
} from 'lucide-react'
import { toast } from 'sonner'
import { useT } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  decryptFromSyncFile,
  encryptToSyncFile,
  SYNC_FILE_ACCEPT,
} from '@/lib/sync-crypto'
import {
  formatFingerprint,
  legacyPairingNotice,
  looksLikeLegacyPairingCode,
  sha256Hex,
  transferFileName,
} from '@/lib/transfer-manual'

const MIN_PASSPHRASE = 8

type Tab = 'send' | 'receive'

export function TransferDialog({
  open,
  onOpenChange,
  exportBackupJson,
  importBackupJson,
  defaultPassphrase,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  /** Full backup JSON for the current transport (server or device). */
  exportBackupJson: () => Promise<string>
  /** Import decrypted backup JSON; resolves with restored counts. */
  importBackupJson: (json: string) => Promise<{ chats: number; messages: number }>
  /** Saved cloud-sync passphrase, if any (never displayed by default). */
  defaultPassphrase?: string
}) {
  const t = useT()
  const [tab, setTab] = useState<Tab>('send')

  // ---- send state ----
  const [pass, setPass] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState<'export' | 'import' | null>(null)
  const [fingerprint, setFingerprint] = useState<string | null>(null)
  const [exportedName, setExportedName] = useState<string | null>(null)

  // ---- receive state ----
  const [receivePass, setReceivePass] = useState('')
  const [legacyText, setLegacyText] = useState('')
  const [legacyOpen, setLegacyOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)

  // Start from the saved passphrase when the user already has one, but only
  // ONCE per opening — live edits to the cloud-sync field must not overwrite
  // what the user is typing here.
  const defaultPassRef = useRef(defaultPassphrase)
  useEffect(() => {
    defaultPassRef.current = defaultPassphrase
  }, [defaultPassphrase])
  const prefilledRef = useRef(false)
  useEffect(() => {
    if (!open) {
      prefilledRef.current = false
      return
    }
    if (prefilledRef.current) return
    prefilledRef.current = true
    if (defaultPassRef.current && defaultPassRef.current.length >= MIN_PASSPHRASE) {
      setPass(defaultPassRef.current)
      setConfirm(defaultPassRef.current)
    }
  }, [open])

  // Clear every secret when the dialog closes.
  useEffect(() => {
    if (open) return
    setPass('')
    setConfirm('')
    setReceivePass('')
    setLegacyText('')
    setFingerprint(null)
    setExportedName(null)
    setLegacyOpen(false)
  }, [open])

  const canExport =
    pass.length >= MIN_PASSPHRASE && pass === confirm && busy === null

  const legacyNotice = useMemo(() => legacyPairingNotice(), [])

  const doExport = async () => {
    if (!canExport) return
    setBusy('export')
    try {
      const json = await exportBackupJson()
      const envelope = await encryptToSyncFile(json, pass)
      const hash = await sha256Hex(envelope)
      const name = transferFileName()
      const blob = new Blob([envelope], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      // Revoke on the next tick so the download has started.
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      setFingerprint(hash)
      setExportedName(name)
      setPass('')
      setConfirm('')
      toast.success('Encrypted transfer file created')
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Could not create the transfer file'
      )
    } finally {
      setBusy(null)
    }
  }

  const doImport = async (file: File) => {
    if (receivePass.length < MIN_PASSPHRASE) {
      toast.error('Enter the passphrase used on the sending device')
      return
    }
    setBusy('import')
    try {
      const text = await file.text()
      if (looksLikeLegacyPairingCode(text)) {
        setLegacyOpen(true)
        toast.error(
          'Old pairing codes are no longer accepted — see the rotation steps below.'
        )
        return
      }
      const json = await decryptFromSyncFile(text, receivePass)
      const res = await importBackupJson(json)
      setReceivePass('')
      toast.success(
        `Restored ${res.chats} chat${res.chats === 1 ? '' : 's'} · ${res.messages.toLocaleString()} message${res.messages === 1 ? '' : 's'}`
      )
      onOpenChange(false)
    } catch (err) {
      // Wrong passphrase and tampered files surface the same message from
      // sync-crypto (AES-GCM authentication failure).
      toast.error(
        err instanceof Error ? err.message : 'Could not open the transfer file'
      )
    } finally {
      setBusy(null)
    }
  }

  const copyFingerprint = () => {
    if (!fingerprint) return
    void navigator.clipboard
      .writeText(fingerprint)
      .then(() => toast.success('Fingerprint copied — compare it on the other device'))
      .catch(() => toast.error('Clipboard unavailable'))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <FileKey2 className="h-4 w-4 text-(--wa-accent)" aria-hidden />
            {t('transfer.title')}
          </DialogTitle>
          <DialogDescription>
            Move the archive as an encrypted file. No password, token or
            passphrase travels inside the file.
          </DialogDescription>
        </DialogHeader>

        <div
          role="tablist"
          aria-label="Transfer direction"
          className="grid grid-cols-2 gap-1.5"
        >
          {(
            [
              ['send', t('transfer.send'), Download],
              ['receive', t('transfer.receive'), Upload],
            ] as const
          ).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
              className={`flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-[12px] font-medium transition-colors ${
                tab === value
                  ? 'border-(--wa-accent) bg-(--wa-accent)/10 text-(--wa-accent-strong) dark:text-(--wa-accent)'
                  : 'border-black/10 text-(--wa-text-2) hover:bg-black/[0.03] dark:border-white/15 dark:hover:bg-white/5'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden />
              {label}
            </button>
          ))}
        </div>

        {tab === 'send' && (
          <div className="flex flex-col gap-3">
            <div className="rounded-md border border-black/10 bg-black/[0.02] p-3 dark:border-white/15 dark:bg-white/[0.03]">
              <p className="text-[12px] font-medium text-(--wa-text)">
                Create an encrypted transfer file
              </p>
              <p className="mt-0.5 text-[11.5px] leading-snug text-(--wa-text-2)">
                The file is protected with a passphrase you choose here. Share
                the file and the passphrase over different channels.
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                className="text-[11.5px] font-medium text-(--wa-text)"
                htmlFor="transfer-pass"
              >
                Passphrase (min {MIN_PASSPHRASE} characters)
              </label>
              <Input
                id="transfer-pass"
                type="password"
                value={pass}
                onChange={(e) => setPass(e.target.value)}
                autoComplete="new-password"
                spellCheck={false}
              />
              <Input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Repeat the passphrase"
                aria-label="Repeat the passphrase"
                autoComplete="new-password"
                spellCheck={false}
              />
              {pass.length > 0 && pass.length < MIN_PASSPHRASE && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  Use at least {MIN_PASSPHRASE} characters.
                </p>
              )}
              {confirm.length > 0 && pass !== confirm && (
                <p className="text-[11px] text-red-600 dark:text-red-400">
                  The two passphrases do not match.
                </p>
              )}
            </div>

            <Button
              size="sm"
              className="gap-1.5 self-start bg-(--wa-accent) text-white hover:bg-(--wa-accent-strong)"
              onClick={() => void doExport()}
              disabled={!canExport}
            >
              {busy === 'export' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Download className="h-3.5 w-3.5" aria-hidden />
              )}
              Create encrypted file
            </Button>

            {exportedName && fingerprint && (
              <div className="rounded-md border border-emerald-500/30 bg-emerald-500/[0.06] p-3">
                <p className="flex items-center gap-1.5 text-[12px] font-medium text-emerald-700 dark:text-emerald-400">
                  <Check className="h-3.5 w-3.5" aria-hidden />
                  {exportedName} saved
                </p>
                <p className="mt-1 text-[11px] leading-snug text-(--wa-text-2)">
                  SHA-256 fingerprint — compare it with the receiving device
                  before trusting the copy:
                </p>
                <code className="mt-1 block break-all font-mono text-[10.5px] leading-relaxed text-(--wa-text)">
                  {formatFingerprint(fingerprint)}
                </code>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-2 gap-1.5"
                  onClick={copyFingerprint}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden />
                  Copy fingerprint
                </Button>
              </div>
            )}

            <p className="text-[10.5px] leading-snug text-(--wa-text-2)">
              The passphrase is not stored in the file, shown in its name, or
              copied to the clipboard. If you lose it, the file cannot be
              recovered.
            </p>
          </div>
        )}

        {tab === 'receive' && (
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-col gap-1.5">
              <label
                className="text-[11.5px] font-medium text-(--wa-text)"
                htmlFor="receive-pass"
              >
                Passphrase used on the sending device
              </label>
              <Input
                id="receive-pass"
                type="password"
                value={receivePass}
                onChange={(e) => setReceivePass(e.target.value)}
                autoComplete="current-password"
                spellCheck={false}
              />
            </div>

            <Button
              size="sm"
              className="gap-1.5 self-start bg-(--wa-accent) text-white hover:bg-(--wa-accent-strong)"
              onClick={() => fileRef.current?.click()}
              disabled={busy !== null}
            >
              {busy === 'import' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Upload className="h-3.5 w-3.5" aria-hidden />
              )}
              Open encrypted transfer file
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept={SYNC_FILE_ACCEPT}
              className="hidden"
              aria-label="Choose an encrypted transfer file"
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void doImport(file)
              }}
            />

            <p className="text-[10.5px] leading-snug text-(--wa-text-2)">
              Chats already on this device are skipped by the restore
              pipeline, never overwritten.
            </p>

            <div className="rounded-md border border-black/10 p-2.5 dark:border-white/15">
              <button
                type="button"
                className="flex w-full items-center gap-1.5 text-left text-[11.5px] font-medium text-(--wa-text)"
                aria-expanded={legacyOpen}
                onClick={() => setLegacyOpen((v) => !v)}
              >
                <ShieldAlert className="h-3.5 w-3.5 text-amber-500" aria-hidden />
                I have an old pairing code
              </button>
              {legacyOpen && (
                <div className="mt-2 flex flex-col gap-2">
                  <div className="rounded-md bg-amber-500/10 p-2.5">
                    <p className="text-[11.5px] font-semibold text-amber-700 dark:text-amber-400">
                      {legacyNotice.title}
                    </p>
                    <p className="mt-1 text-[11px] leading-snug text-(--wa-text-2)">
                      {legacyNotice.summary}
                    </p>
                  </div>
                  <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-snug text-(--wa-text-2)">
                    {legacyNotice.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                  <Textarea
                    value={legacyText}
                    onChange={(e) => setLegacyText(e.target.value)}
                    placeholder="Paste the old code to confirm it is the retired format"
                    className="min-h-16 text-[11px]"
                    spellCheck={false}
                    aria-label="Old pairing code"
                  />
                  {looksLikeLegacyPairingCode(legacyText) && (
                    <p className="flex items-center gap-1.5 text-[11px] text-red-600 dark:text-red-400">
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                      This is a retired code. It will not be imported — rotate
                      the credentials it contained.
                    </p>
                  )}
                </div>
              )}
            </div>

            <p className="flex items-start gap-1.5 text-[10.5px] leading-snug text-(--wa-text-2)">
              <Lock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
              Decryption happens on this device. The exchange format is
              PBKDF2-SHA256 (310,000 iterations) + AES-GCM-256.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
