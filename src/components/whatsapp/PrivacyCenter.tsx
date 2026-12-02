'use client'

/**
 * Settings → Privacy & Security (v1.9.2).
 *
 * One place that answers the questions a privacy-conscious user actually has:
 *   • is the app locked, and what does that protect?
 *   • which optional features can reach the network, and are they on?
 *   • what is stored on this device, and how do I delete it?
 *
 * Every switch is persisted by src/lib/privacy-settings.ts and enforced at
 * the network call sites, not just hidden in the UI.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Check,
  Cloud,
  Database,
  Download,
  HardDrive,
  Link2,
  Loader2,
  Lock,
  Mic,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  WifiOff,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useData } from './data-provider'
import { getGeminiKey } from '@/lib/ai-client'
import { getCloudSyncConfig, forgetCloudSyncConfig } from '@/lib/cloud-sync'
import { lockStatus, type LockStatus } from '@/lib/data/lock-client'
import {
  NETWORK_FEATURE_LABELS,
  getPrivacySettings,
  resetPrivacySettings,
  subscribePrivacy,
  updatePrivacySettings,
  type NetworkFeature,
  type PrivacySettings,
} from '@/lib/privacy-settings'
import { clearTranscriptCache } from '@/lib/whisper-asr'

const FEATURE_ORDER: NetworkFeature[] = [
  'ai',
  'cloudSync',
  'linkPreviews',
  'updateChecks',
  'modelDownloads',
  'externalMedia',
  'serverTranscription',
]

const FEATURE_ICON: Record<NetworkFeature, typeof Sparkles> = {
  ai: Sparkles,
  cloudSync: Cloud,
  linkPreviews: Link2,
  updateChecks: RefreshCw,
  modelDownloads: Download,
  externalMedia: HardDrive,
  serverTranscription: Mic,
}

function providerLabel(provider: string | undefined): string {
  if (provider === 'gdrive') return 'Google Drive'
  if (provider === 's3') return 'S3-compatible bucket'
  return 'WebDAV'
}

/** Host only — never the path, username or token. */
function safeHost(url: string): string {
  try {
    const u = new URL(url)
    return u.host
  } catch {
    return 'not configured'
  }
}

export function PrivacyCenter({
  onRefreshChats,
}: {
  onRefreshChats?: () => void | Promise<void>
}) {
  const { mode, data, ready, modeResolved } = useData()
  const [settings, setSettings] = useState<PrivacySettings>(() => getPrivacySettings())
  const [lock, setLock] = useState<LockStatus | null>(null)
  const [lockBusy, setLockBusy] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmText, setConfirmText] = useState('')
  const [deleting, setDeleting] = useState(false)

  // Re-read the persisted settings on every external change (other tab,
  // Settings dialog, etc.).
  useEffect(() => {
    const sync = () => setSettings(getPrivacySettings())
    return subscribePrivacy(sync)
  }, [])

  const refreshLock = useCallback(async () => {
    if (!ready || !modeResolved) return
    setLockBusy(true)
    try {
      setLock(await lockStatus(mode, data))
    } catch {
      setLock(null)
    } finally {
      setLockBusy(false)
    }
  }, [mode, data, ready, modeResolved])

  useEffect(() => {
    void refreshLock()
  }, [refreshLock])

  const aiConfigured = useMemo(() => {
    if (typeof window === 'undefined') return false
    return getGeminiKey().length > 0
  }, [])

  const [cloud, setCloud] = useState<ReturnType<typeof getCloudSyncConfig>>(null)
  const [forgetOpen, setForgetOpen] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined') return
    setCloud(getCloudSyncConfig())
  }, [])

  const setFeature = (feature: NetworkFeature, on: boolean) => {
    setSettings(updatePrivacySettings({ [feature]: on }))
  }

  const setStrictOffline = (on: boolean) => {
    setSettings(updatePrivacySettings({ strictOffline: on }))
  }

  const resetAll = () => {
    setSettings(resetPrivacySettings())
    toast.success('Privacy settings reset to defaults')
  }

  const clearCaches = () => {
    const cleared = clearTranscriptCache()
    toast.success(
      cleared > 0
        ? `Cleared ${cleared} cached transcript${cleared === 1 ? '' : 's'}`
        : 'No cached transcripts to clear'
    )
  }

  const deleteAllChats = async () => {
    if (confirmText.trim().toUpperCase() !== 'DELETE') return
    setDeleting(true)
    try {
      // Keep the reserved Saved Messages chat: it is a fixed system surface and
      // deleting it can leave the sidebar without its anchor row.
      const chats = (await data.listChats()).filter(
        (chat) => chat.id !== 'saved-messages'
      )
      for (const chat of chats) {
        await data.deleteChat(chat.id)
      }
      setConfirmOpen(false)
      setConfirmText('')
      toast.success(
        `Deleted ${chats.length} chat${chats.length === 1 ? '' : 's'} from this device`
      )
      await onRefreshChats?.()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete chats')
    } finally {
      setDeleting(false)
    }
  }

  const anyNetworkOff =
    settings.strictOffline || FEATURE_ORDER.some((f) => !settings[f])

  return (
    <section
      aria-label="Privacy and security"
      className="flex flex-col gap-3"
      id="privacy-security"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-(--wa-text)">
            <ShieldCheck className="h-3.5 w-3.5 text-(--wa-accent)" aria-hidden />
            Privacy &amp; Security
          </h3>
          <p className="mt-0.5 text-[11.5px] leading-snug text-(--wa-text-2)">
            What is locked, what may leave this device, and how to delete it.
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
            anyNetworkOff
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
              : 'bg-black/[0.06] text-(--wa-text-2) dark:bg-white/10'
          }`}
        >
          {settings.strictOffline ? 'Offline only' : anyNetworkOff ? 'Restricted' : 'Defaults'}
        </span>
      </div>

      {/* ---------------- App lock status ---------------- */}
      <div className="rounded-lg bg-black/[0.03] p-3 dark:bg-white/[0.04]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[12.5px] font-medium text-(--wa-text)">
              <Lock className="h-3.5 w-3.5" aria-hidden />
              App lock
              {lockBusy && (
                <Loader2 className="h-3 w-3 animate-spin text-(--wa-text-2)" aria-hidden />
              )}
            </p>
            <p className="mt-1 text-[11.5px] leading-snug text-(--wa-text-2)">
              {lock === null
                ? 'Status unavailable right now.'
                : lock.enabled
                  ? lock.unlocked
                    ? 'Enabled — this session is unlocked.'
                    : 'Enabled — locked until the PIN is entered.'
                  : 'Not enabled. Anyone with access to this device or server can open the archive.'}
            </p>
            <p className="mt-1 text-[10.5px] leading-snug text-(--wa-text-2)">
              The lock gates the app and its API. It is not disk encryption:
              see the note at the bottom of this section.
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
              lock?.enabled
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
            }`}
          >
            {lock?.enabled ? 'On' : 'Off'}
          </span>
        </div>
        <p className="mt-1.5 text-[10.5px] text-(--wa-text-2)">
          Manage the PIN in the App lock section above.
        </p>
      </div>

      {/* ---------------- Strict offline ---------------- */}
      <div
        className={`rounded-lg border p-3 ${
          settings.strictOffline
            ? 'border-emerald-500/40 bg-emerald-500/[0.07]'
            : 'border-black/10 bg-black/[0.02] dark:border-white/15 dark:bg-white/[0.03]'
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[12.5px] font-medium text-(--wa-text)">
              <WifiOff className="h-3.5 w-3.5" aria-hidden />
              Strict offline mode
            </p>
            <p className="mt-0.5 text-[11.5px] leading-snug text-(--wa-text-2)">
              Blocks every optional network feature below in one switch. Import,
              search, export, backups and on-device transcription keep working.
            </p>
          </div>
          <Switch
            checked={settings.strictOffline}
            onCheckedChange={setStrictOffline}
            aria-label="Strict offline mode"
          />
        </div>
      </div>

      {/* ---------------- Network features ---------------- */}
      <div className="flex flex-col gap-1.5">
        <p className="text-[11.5px] font-medium text-(--wa-text)">
          Optional network features
        </p>
        {FEATURE_ORDER.map((feature) => {
          const Icon = FEATURE_ICON[feature]
          const meta = NETWORK_FEATURE_LABELS[feature]
          const disabled = settings.strictOffline
          return (
            <div
              key={feature}
              className="flex items-start justify-between gap-3 rounded-lg bg-black/[0.03] p-2.5 dark:bg-white/[0.04]"
            >
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-[12px] font-medium text-(--wa-text)">
                  <Icon className="h-3.5 w-3.5 text-(--wa-text-2)" aria-hidden />
                  {meta.label}
                  {feature === 'ai' && (
                    <span className="rounded-full bg-black/[0.06] px-1.5 py-0.5 text-[9.5px] font-semibold text-(--wa-text-2) dark:bg-white/10">
                      {aiConfigured ? 'Key set' : 'No key'}
                    </span>
                  )}
                </p>
                <p className="mt-0.5 text-[10.5px] leading-snug text-(--wa-text-2)">
                  {meta.description}
                </p>
              </div>
              <Switch
                checked={!disabled && settings[feature]}
                disabled={disabled}
                onCheckedChange={(v) => setFeature(feature, v)}
                aria-label={meta.label}
              />
            </div>
          )
        })}
      </div>

      {/* ---------------- Cloud sync status ---------------- */}
      <div className="rounded-lg bg-black/[0.03] p-3 dark:bg-white/[0.04]">
        <p className="flex items-center gap-1.5 text-[12px] font-medium text-(--wa-text)">
          <Cloud className="h-3.5 w-3.5" aria-hidden />
          Cloud sync status
        </p>
        {cloud ? (
          <div className="mt-1 space-y-0.5 text-[11px] leading-snug text-(--wa-text-2)">
            <p>
              Provider: <span className="text-(--wa-text)">{providerLabel(cloud.provider)}</span>
              {cloud.provider === 'webdav' && cloud.url
                ? ` · ${safeHost(cloud.url)}`
                : cloud.provider === 's3' && cloud.s3Bucket
                  ? ` · ${cloud.s3Bucket}`
                  : ''}
            </p>
            <p>
              Last push:{' '}
              {cloud.lastPushAt
                ? new Date(cloud.lastPushAt).toLocaleString()
                : 'never'}{' '}
              · Last pull:{' '}
              {cloud.lastPullAt ? new Date(cloud.lastPullAt).toLocaleString() : 'never'}
            </p>
            <p className="text-[10.5px]">
              Credentials are stored on this device only. The uploaded archive is
              AES-GCM encrypted; the passphrase is never uploaded.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-1.5 gap-1.5 border-red-500/40 text-red-600 hover:bg-red-500/10 dark:text-red-400"
              onClick={() => setForgetOpen(true)}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              Forget cloud credentials
            </Button>
          </div>
        ) : (
          <p className="mt-1 text-[11px] leading-snug text-(--wa-text-2)">
            Not configured. Nothing is uploaded anywhere unless you set up cloud
            sync or export a file yourself.
          </p>
        )}
      </div>

      {/* ---------------- What leaves the device ---------------- */}
      <div className="rounded-lg border border-black/10 p-3 dark:border-white/15">
        <p className="flex items-center gap-1.5 text-[12px] font-medium text-(--wa-text)">
          <Database className="h-3.5 w-3.5" aria-hidden />
          What stays here and what can leave
        </p>
        <div className="mt-1 grid gap-1 text-[11px] leading-snug text-(--wa-text-2)">
          <p>
            <span className="font-medium text-(--wa-text)">Always local:</span>{' '}
            chats, media, contacts, settings, app-lock PIN hash, cached
            transcripts and generated exports. This archive never uploads itself.
          </p>
          <p>
            <span className="font-medium text-(--wa-text)">Only when you act:</span>{' '}
            AI sends the selected text to Google Gemini; cloud sync uploads an
            encrypted archive to your provider; a link preview asks this
            server to fetch that page; a voice model is downloaded once.
          </p>
          <p>
            <span className="font-medium text-(--wa-text)">Never:</span> tracking,
            analytics, ads or a vendor account. There is no telemetry endpoint in
            this codebase.
          </p>
        </div>
      </div>

      {/* ---------------- Data controls ---------------- */}
      <div className="rounded-lg bg-black/[0.03] p-3 dark:bg-white/[0.04]">
        <p className="flex items-center gap-1.5 text-[12px] font-medium text-(--wa-text)">
          <HardDrive className="h-3.5 w-3.5" aria-hidden />
          Data &amp; deletion
        </p>
        <p className="mt-0.5 text-[11px] leading-snug text-(--wa-text-2)">
          Export a backup before deleting — deletion cannot be undone.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={clearCaches}
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            Clear cached transcripts
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5 border-red-500/40 text-red-600 hover:bg-red-500/10 dark:text-red-400"
            onClick={() => setConfirmOpen(true)}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
            Delete all chats
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5"
            onClick={resetAll}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            Reset privacy defaults
          </Button>
        </div>
      </div>

      {/* ---------------- Honest distinctions ---------------- */}
      <div className="rounded-lg border border-amber-500/30 bg-amber-500/[0.06] p-3">
        <p className="text-[11.5px] font-semibold text-amber-700 dark:text-amber-400">
          App lock is not encryption at rest
        </p>
        <ul className="mt-1 list-disc space-y-1 pl-4 text-[10.5px] leading-snug text-(--wa-text-2)">
          <li>
            <span className="font-medium text-(--wa-text)">App lock</span> gates
            the interface and the data API behind a PIN. Someone with filesystem
            access can still read the SQLite database while the app is closed.
          </li>
          <li>
            <span className="font-medium text-(--wa-text)">Encrypted backups</span>{' '}
            protect an exported file with PBKDF2 + AES-GCM. The protection
            applies to that file, not to the live database.
          </li>
          <li>
            <span className="font-medium text-(--wa-text)">Encryption at rest</span>{' '}
            comes from the platform (Android file-based encryption, OS/browser
            disk encryption, or an encrypted volume on a self-hosted server).
            WA Archiver does not claim to provide it.
          </li>
        </ul>
      </div>

      <Dialog open={forgetOpen} onOpenChange={setForgetOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-base">Forget cloud credentials?</DialogTitle>
            <DialogDescription>
              This removes the WebDAV password, S3 keys, Google tokens and the
              saved sync passphrase from this device. Archives already on the
              provider are untouched. Sync stops until you configure it again.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setForgetOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="bg-red-600 text-white hover:bg-red-700"
              onClick={() => {
                forgetCloudSyncConfig()
                setCloud(null)
                setForgetOpen(false)
                toast.success('Saved cloud credentials removed')
              }}
            >
              Remove credentials
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-base">Delete every chat?</DialogTitle>
            <DialogDescription>
              This removes all chats and their media from this{' '}
              {mode === 'device' ? 'device' : 'server'}. Settings, the app lock
              and cloud configuration are kept. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <label
              className="text-[11.5px] font-medium text-(--wa-text)"
              htmlFor="privacy-delete-confirm"
            >
              Type DELETE to confirm
            </label>
            <Input
              id="privacy-delete-confirm"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="DELETE"
            />
            {confirmText.length > 0 && confirmText.trim().toUpperCase() !== 'DELETE' && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                The word must match exactly.
              </p>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setConfirmOpen(false)
                setConfirmText('')
              }}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              className="gap-1.5 bg-red-600 text-white hover:bg-red-700"
              onClick={() => void deleteAllChats()}
              disabled={deleting || confirmText.trim().toUpperCase() !== 'DELETE'}
            >
              {deleting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Check className="h-3.5 w-3.5" aria-hidden />
              )}
              Delete everything
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
