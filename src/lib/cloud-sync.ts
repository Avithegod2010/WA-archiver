/**
 * Cloud-ready persistence — storage-adapter layer with pluggable providers.
 *
 * The SAME encrypted `.wasync` envelope produced by sync-crypto is pushed
 * to / pulled from ANY configured provider. The passphrase never leaves the
 * device — the provider only ever stores AES-GCM ciphertext, so "cloud" is
 * just a dumb, replaceable blob store:
 *
 *   exportBackup() → encryptToSyncFile(json, passphrase) → provider PUT
 *   restore()      → provider GET → decryptFromSyncFile → import pipeline
 *
 * Providers (behind one test / push / pull UI):
 *   • webdav  — any WebDAV server (Nextcloud, ownCloud, Fastmail, InfiniCloud…)
 *   • gdrive  — Google Drive v3 REST (user-supplied OAuth access token)
 *   • s3      — any S3-compatible bucket (AWS SigV4, incl. R2 / B2 / Minio)
 *
 * Two transports:
 *   • server mode (Next.js web app): POST /api/cloud-sync proxy — no CORS
 *     problems, credentials stay in the request body only.
 *   • device mode (Capacitor): direct fetch from the webview.
 *
 * Multi-file history: every push can also store a timestamped snapshot
 * (wa-archiver-YYYYMMDD-HHMMSS.wasync); the oldest beyond `historyKeep`
 * are pruned after each successful push.
 *
 * Auto-push: when enabled, imports/exports call autoPushIfEnabled() so the
 * cloud copy is never stale. The sync passphrase is stored device-local
 * (localStorage) ONLY when auto-push is on — documented in the UI.
 *
 * Config lives in localStorage under 'wa-viewer:cloud-sync'.
 */

import {
  decryptFromSyncFile,
  encryptToSyncFile,
  looksLikeSyncFile,
} from './sync-crypto'
import {
  S3_MULTIPART_THRESHOLD,
  s3BucketUrl,
  s3MultipartUploadStrings,
  s3SignedFetch,
  type S3Credentials,
} from './s3-sign'
import {
  isDeltaEnvelope,
  planSnapshot,
  rebuildFullFromChain,
} from './sync-delta'
import {
  isNetworkFeatureAllowed,
  networkBlockedMessage,
  subscribePrivacy,
} from '@/lib/privacy-settings'
import { combineAbortSignals, requestTimeoutSignal } from './request-signals'
import { ensureFreshGdriveToken } from './gdrive-oauth'

const CONFIG_KEY = 'wa-viewer:cloud-sync'
const CONSENT_KEY = 'wa-viewer:cloud-sync-consent'
const AUTO_PUSH_CANCELLED = 'Automatic cloud sync was turned off'
let autoPushDisabledInSession = false
const autoPushJobs = new Set<AbortController>()

function cancelAutoPushJobs(): void {
  for (const job of autoPushJobs) job.abort()
}

function sameAutoPushScope(a: CloudSyncConfig, b: CloudSyncConfig): boolean {
  const scope = (c: CloudSyncConfig) => [
    providerOf(c), c.url, c.filename,
    c.username, c.password,
    c.s3Region ?? '', c.s3Bucket ?? '', c.s3AccessKey ?? '',
    c.s3SecretKey ?? '', c.s3Endpoint ?? '', c.s3Prefix ?? '',
    c.gdriveFolderId ?? '', c.gdriveClientId ?? '', c.gdriveClientSecret ?? '',
    c.gdriveRefreshToken || c.gdriveToken || '',
    c.syncSelectedOnly === true, [...(c.syncChatIds ?? [])].sort(),
    c.historyKeep ?? 0, c.incremental === true,
  ]
  return JSON.stringify(scope(a)) === JSON.stringify(scope(b))
}

type RequestSignal = (timeoutMs: number) => AbortSignal

export type CloudProvider = 'webdav' | 'gdrive' | 's3'

export interface CloudSyncConfig {
  /** Which storage adapter to use (default 'webdav'). */
  provider?: CloudProvider
  // ---- WebDAV ----
  /** WebDAV collection URL, e.g. https://cloud.example.com/remote.php/dav/files/me/wa-archiver/ */
  url: string
  username: string
  /** App password — stored device-local (localStorage) only. */
  password: string
  // ---- shared ----
  /** Remote file name inside the collection/bucket/folder. */
  filename: string
  // ---- S3 ----
  s3Region?: string
  s3Bucket?: string
  s3AccessKey?: string
  s3SecretKey?: string
  /** Custom endpoint (R2/B2/Minio). Empty → virtual-hosted AWS URL. */
  s3Endpoint?: string
  /** Object key prefix, default 'wa-archiver/'. */
  s3Prefix?: string
  // ---- Google Drive ----
  /** OAuth access token (drive.file scope is enough). Device-local only. */
  gdriveToken?: string
  /** Optional destination folder id (empty → My Drive root). */
  gdriveFolderId?: string
  // ---- Google Drive refresh-token flow (v1.9) ----
  /** Long-lived refresh token from the authorization-code exchange. */
  gdriveRefreshToken?: string
  /** The user's own Google Cloud OAuth client (device-local only). */
  gdriveClientId?: string
  gdriveClientSecret?: string
  /** Epoch ms the cached access token expires at (auto-rotated). */
  gdriveTokenExpiresAt?: number
  // ---- behaviour ----
  /** Push a timestamped snapshot after every successful push; prune to N. */
  historyKeep?: number
  /** Auto-push after every import / export (needs syncPassphrase). */
  autoPush?: boolean
  /** Sync passphrase kept device-local ONLY when autoPush is on. */
  syncPassphrase?: string
  /** Identifies a particular opt-in across tabs, even if its scope repeats. */
  autoPushConsentId?: string
  /** v1.9 — only push the chats selected below. */
  syncSelectedOnly?: boolean
  /** Chat ids included when syncSelectedOnly is on. */
  syncChatIds?: string[]
  /** v1.9 — timestamped snapshots carry hash-chained deltas, not fulls. */
  incremental?: boolean
  lastPushAt?: number
  lastPullAt?: number
}

export function getCloudSyncConfig(): CloudSyncConfig | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(CONFIG_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<CloudSyncConfig>
    let grant: { id?: unknown; passphrase?: unknown } | null = null
    try {
      grant = JSON.parse(window.localStorage.getItem(CONSENT_KEY) ?? 'null')
    } catch { /* An unreadable grant disables Auto-push, not manual settings. */ }
    const passphrase = !autoPushDisabledInSession && typeof v.autoPushConsentId === 'string' &&
      grant?.id === v.autoPushConsentId && typeof grant.passphrase === 'string'
      ? grant.passphrase : ''
    const active = passphrase.length >= 8
    if (typeof v.url !== 'string' || !v.url) return null
    return {
      provider:
        v.provider === 'gdrive' || v.provider === 's3' ? v.provider : 'webdav',
      url: v.url,
      username: v.username ?? '',
      password: v.password ?? '',
      filename: v.filename || 'wa-archiver.wasync',
      s3Region: typeof v.s3Region === 'string' ? v.s3Region : '',
      s3Bucket: typeof v.s3Bucket === 'string' ? v.s3Bucket : '',
      s3AccessKey: typeof v.s3AccessKey === 'string' ? v.s3AccessKey : '',
      s3SecretKey: typeof v.s3SecretKey === 'string' ? v.s3SecretKey : '',
      s3Endpoint: typeof v.s3Endpoint === 'string' ? v.s3Endpoint : '',
      s3Prefix: typeof v.s3Prefix === 'string' ? v.s3Prefix : '',
      gdriveToken: typeof v.gdriveToken === 'string' ? v.gdriveToken : '',
      gdriveFolderId:
        typeof v.gdriveFolderId === 'string' ? v.gdriveFolderId : '',
      gdriveRefreshToken:
        typeof v.gdriveRefreshToken === 'string' ? v.gdriveRefreshToken : '',
      gdriveClientId:
        typeof v.gdriveClientId === 'string' ? v.gdriveClientId : '',
      gdriveClientSecret:
        typeof v.gdriveClientSecret === 'string' ? v.gdriveClientSecret : '',
      gdriveTokenExpiresAt:
        typeof v.gdriveTokenExpiresAt === 'number'
          ? v.gdriveTokenExpiresAt
          : undefined,
      historyKeep:
        typeof v.historyKeep === 'number' && v.historyKeep >= 0
          ? Math.min(v.historyKeep, 30)
          : 0,
      autoPush: active,
      syncPassphrase: active ? passphrase : '',
      autoPushConsentId: active ? v.autoPushConsentId : undefined,
      syncSelectedOnly: v.syncSelectedOnly === true,
      syncChatIds: Array.isArray(v.syncChatIds)
        ? v.syncChatIds.filter((x): x is string => typeof x === 'string')
        : [],
      incremental: v.incremental === true,
      lastPushAt: typeof v.lastPushAt === 'number' ? v.lastPushAt : undefined,
      lastPullAt: typeof v.lastPullAt === 'number' ? v.lastPullAt : undefined,
    }
  } catch {
    return null
  }
}

function writeCloudSyncConfig(cfg: CloudSyncConfig): CloudSyncConfig {
  const next = {
    ...cfg,
    autoPush: cfg.autoPush === true,
    syncPassphrase: cfg.autoPush ? cfg.syncPassphrase : undefined,
    autoPushConsentId: cfg.autoPush ? cfg.autoPushConsentId : undefined,
  }
  if (typeof window !== 'undefined') {
    // Ordinary settings may retain an ID, but never write the grant or key.
    window.localStorage.setItem(CONFIG_KEY, JSON.stringify({
      ...next, autoPush: false, syncPassphrase: undefined,
    }))
  }
  return next
}

/** General settings writes must never enable auto-push or resurrect stale consent. */
export function saveCloudSyncConfig(cfg: CloudSyncConfig): CloudSyncConfig {
  const saved = getCloudSyncConfig()
  const keepConsent = !!saved?.autoPush && sameAutoPushScope(saved, cfg)
  if (saved?.autoPush && !keepConsent) {
    disableCloudAutoPush()
  }
  const written = writeCloudSyncConfig({
    ...cfg,
    autoPush: keepConsent,
    syncPassphrase: keepConsent ? saved.syncPassphrase : undefined,
    autoPushConsentId: keepConsent ? saved.autoPushConsentId : undefined,
  })
  return getCloudSyncConfig() ?? written
}

/** Save the chosen upload scope and revoke stale consent before any manual upload work. */
export function prepareManualCloudPush(cfg: CloudSyncConfig, passphrase: string): CloudSyncConfig {
  const saved = getCloudSyncConfig()
  if (saved?.autoPush && saved.syncPassphrase !== passphrase) {
    disableCloudAutoPush()
  }
  return saveCloudSyncConfig(cfg)
}

/** Persist results only for the configuration that started the async operation. */
export function recordCloudSyncResult(
  expected: CloudSyncConfig | null,
  operated: CloudSyncConfig,
  time: Pick<CloudSyncConfig, 'lastPushAt' | 'lastPullAt'>
): CloudSyncConfig | null {
  const current = getCloudSyncConfig()
  if (JSON.stringify(current) !== JSON.stringify(expected)) return current
  return saveCloudSyncConfig({
    ...operated,
    lastPushAt: time.lastPushAt ?? current?.lastPushAt,
    lastPullAt: time.lastPullAt ?? current?.lastPullAt,
  })
}

/** Only an explicit enable action can grant consent and keep a passphrase. */
export function enableCloudAutoPush(
  cfg: CloudSyncConfig,
  passphrase: string
): CloudSyncConfig {
  if (!cfg.url || passphrase.length < 8) {
    throw new Error('Configure a cloud destination and enter an encryption passphrase first')
  }
  if (cfg.syncSelectedOnly && !cfg.syncChatIds?.length) {
    throw new Error('Select at least one chat before enabling selected-only Auto-push')
  }
  if (!isNetworkFeatureAllowed('cloudSync')) {
    throw new Error(networkBlockedMessage('cloudSync'))
  }
  cancelAutoPushJobs()
  const autoPushConsentId = Array.from(crypto.getRandomValues(new Uint8Array(16))).join('.')
  // Store the grant first; a revocation during the settings write must win.
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(CONSENT_KEY, JSON.stringify({ id: autoPushConsentId, passphrase }))
  }
  const next = writeCloudSyncConfig({
    ...cfg, autoPush: true, syncPassphrase: passphrase, autoPushConsentId,
  })
  autoPushDisabledInSession = false
  return getCloudSyncConfig() ?? next
}

/** Stop this session first, even when local storage cannot persist the change. */
export function disableCloudAutoPush(): CloudSyncConfig | null {
  autoPushDisabledInSession = true
  cancelAutoPushJobs()
  if (typeof window !== 'undefined') window.localStorage.setItem(CONSENT_KEY, 'null')
  autoPushDisabledInSession = false
  return getCloudSyncConfig()
}

/** Remove every saved provider credential + passphrase from this device. */
export function forgetCloudSyncConfig(): void {
  autoPushDisabledInSession = true
  cancelAutoPushJobs()
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(CONSENT_KEY)
    window.localStorage.removeItem(CONFIG_KEY)
  } catch {
    /* storage unavailable */
  }
}

function providerOf(cfg: CloudSyncConfig): CloudProvider {
  return cfg.provider ?? 'webdav'
}

/** Normalize the collection URL + filename into the full file URL (WebDAV). */
export function cloudFileUrl(cfg: CloudSyncConfig): string {
  const base = cfg.url.replace(/\/+$/, '')
  const file = cfg.filename.replace(/^\/+/, '')
  return `${base}/${file}`
}

/** S3 object key for a (snapshot) file name. */
function s3Key(cfg: CloudSyncConfig, file: string): string {
  const prefix = (cfg.s3Prefix || 'wa-archiver/').replace(/^\/+/, '')
  const withSlash = prefix.endsWith('/') || prefix === '' ? prefix : `${prefix}/`
  return `${withSlash}${file.replace(/^\/+/, '')}`
}

function s3Creds(cfg: CloudSyncConfig): S3Credentials | null {
  if (!cfg.s3Bucket || !cfg.s3Region || !cfg.s3AccessKey || !cfg.s3SecretKey) {
    return null
  }
  return {
    accessKeyId: cfg.s3AccessKey,
    secretAccessKey: cfg.s3SecretKey,
    region: cfg.s3Region,
    bucket: cfg.s3Bucket,
    endpoint: cfg.s3Endpoint || undefined,
  }
}

const GDRIVE_API = 'https://www.googleapis.com/drive/v3'
const GDRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3'

// ---------------------------------------------------------------------------
// Remote file naming (shared by every provider)
// ---------------------------------------------------------------------------

/** Timestamped snapshot name derived from the main file name. */
export function snapshotName(filename: string, at: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  const stamp =
    `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}` +
    `-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`
  const dot = filename.lastIndexOf('.')
  const base = dot > 0 ? filename.slice(0, dot) : filename
  const ext = dot > 0 ? filename.slice(dot) : '.wasync'
  return `${base}-${stamp}${ext}`
}

const SNAPSHOT_RE = /-(\d{8})-(\d{6})(\.[^.]*)?$/

/** True when a remote file name is one of our timestamped snapshots. */
function isSnapshotName(name: string, filename: string): boolean {
  const dot = filename.lastIndexOf('.')
  const base = dot > 0 ? filename.slice(0, dot) : filename
  return name.startsWith(base) && SNAPSHOT_RE.test(name)
}

// ---------------------------------------------------------------------------
// Transport: server proxy (web build) + direct (device build)
// ---------------------------------------------------------------------------

/**
 * True when the server proxy is usable (web build). The APK/device build
 * has no /api routes and must talk to providers directly.
 */
export function proxyAvailable(): boolean {
  if (typeof window === 'undefined') return false
  const isCap = /capacitor/i.test(window.navigator.userAgent)
  return !isCap
}

type ProxyAction = 'test' | 'push' | 'pull' | 'list' | 'delete'

interface ProxyRequest extends Pick<CloudSyncConfig,
  'provider' | 'filename' | 's3Region' | 's3Bucket' | 's3AccessKey' |
  's3SecretKey' | 's3Endpoint' | 's3Prefix' | 'gdriveToken' | 'gdriveFolderId'
> {
  action: ProxyAction
  url: string
  username: string
  password: string
  payload?: string
  /** For delete/list: which remote file (defaults to cfg.filename). */
  target?: string
}

interface ProxyResponse {
  ok: boolean
  status?: number
  text?: string
  /** Parsed name list for 'list'. */
  names?: string[]
  error?: string
}

/** Server-proxy transport (web mode). */
async function proxyRequest(req: ProxyRequest, requestSignal: RequestSignal): Promise<ProxyResponse> {
  const res = await fetch('/api/cloud-sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    signal: requestSignal(90_000),
  })
  const out = (await res.json().catch(() => null)) as ProxyResponse | null
  // null → treated as a transport failure at the call sites
  return out ?? { ok: false, error: 'Cloud sync proxy unreachable' }
}

// ---- direct WebDAV (device mode) ------------------------------------------

async function directWebdav(
  action: ProxyAction,
  cfg: CloudSyncConfig,
  target: string,
  payload: string | undefined,
  requestSignal: RequestSignal
): Promise<ProxyResponse> {
  const base = cfg.url.replace(/\/+$/, '')
  const isList = action === 'list'
  const url = isList ? base : `${base}/${target.replace(/^\/+/, '')}`
  const headers: Record<string, string> = {
    Authorization: 'Basic ' + btoa(`${cfg.username}:${cfg.password}`),
  }
  if (action === 'push') headers['Content-Type'] = 'application/json'
  if (isList) headers.Depth = '1'
  try {
    const res = await fetch(url, {
      method:
        action === 'push'
          ? 'PUT'
          : action === 'pull'
            ? 'GET'
            : action === 'delete'
              ? 'DELETE'
              : 'PROPFIND',
      headers,
      body: action === 'push' ? payload : undefined,
      signal: requestSignal(90_000),
    })
    const text =
      action === 'pull' || isList ? await res.text().catch(() => '') : ''
    const names = isList ? parseDavList(text, base) : undefined
    return { ok: res.ok, status: res.status, text, names }
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Direct WebDAV failed: ${err.message} (CORS or offline)`
          : 'Direct WebDAV failed',
    }
  }
}

/** Extract file names from a WebDAV PROPFIND (Depth 1) response. */
function parseDavList(xml: string, base: string): string[] {
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    const baseNoSlash = base.replace(/\/+$/, '')
    return [...doc.getElementsByTagName('D:href')]
      .concat([...doc.getElementsByTagName('href')])
      .map((h) => {
        let href = h.textContent ?? ''
        try {
          href = decodeURIComponent(href)
        } catch {
          /* keep raw */
        }
        // Absolute URLs → keep the path part
        if (/^https?:\/\//i.test(href)) {
          try {
            href = new URL(href).pathname
          } catch {
            /* keep raw */
          }
        }
        return href.replace(baseNoSlash, '').replace(/^\/+/, '')
      })
      .filter((n) => n && !n.endsWith('/') && n !== '')
  } catch {
    return []
  }
}

// ---- direct S3 (device mode) ----------------------------------------------

async function directS3(
  action: ProxyAction,
  cfg: CloudSyncConfig,
  target: string,
  payload: string | undefined,
  requestSignal: RequestSignal
): Promise<ProxyResponse> {
  const creds = s3Creds(cfg)
  if (!creds) {
    return { ok: false, error: 'S3 settings incomplete (bucket / region / keys)' }
  }
  const baseUrl = s3BucketUrl(creds)
  try {
    if (action === 'list') {
      const res = await s3SignedFetch(creds, {
        requestSignal,
        method: 'GET',
        baseUrl,
        key: '',
        query: { 'list-type': '2', prefix: s3Key(cfg, '') },
      })
      const text = await res.text().catch(() => '')
      return {
        ok: res.ok,
        status: res.status,
        text,
        names: res.ok ? parseS3List(text) : undefined,
      }
    }
    if (action === 'push' && (payload?.length ?? 0) > S3_MULTIPART_THRESHOLD) {
      // v1.9 — huge envelopes go through the S3 multipart API (device mode).
      try {
        await s3MultipartUploadStrings(creds, {
          requestSignal,
          key: s3Key(cfg, target),
          payload: payload ?? '',
        })
        return { ok: true, status: 200 }
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error ? err.message : 'S3 multipart upload failed',
        }
      }
    }
    const method =
      action === 'push' ? 'PUT' : action === 'pull' ? 'GET' : 'DELETE'
    const res = await s3SignedFetch(creds, {
      requestSignal,
      method,
      baseUrl,
      key: s3Key(cfg, target),
      body: action === 'push' ? payload : undefined,
    })
    const text = action === 'pull' ? await res.text().catch(() => '') : ''
    return { ok: res.ok, status: res.status, text }
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Direct S3 failed: ${err.message} (CORS or offline)`
          : 'Direct S3 failed',
    }
  }
}

/** Extract <Key> values from an S3 ListObjectsV2 XML response. */
function parseS3List(xml: string): string[] {
  const out: string[] = []
  const re = /<Key>([^<]+)<\/Key>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) out.push(m[1])
  return out
}

// ---- direct Google Drive (device mode; same REST the proxy uses) ----------

async function gdriveFetch(
  cfg: CloudSyncConfig,
  path: string,
  requestSignal: RequestSignal,
  init?: { method?: string; body?: BodyInit; headers?: Record<string, string> }
): Promise<Response> {
  return fetch(`${GDRIVE_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${cfg.gdriveToken ?? ''}`,
      ...(init?.headers ?? {}),
    },
    signal: requestSignal(90_000),
  })
}

/** Find the fileId for a file name (optional parent folder). */
async function gdriveFindId(
  cfg: CloudSyncConfig,
  name: string,
  requestSignal: RequestSignal
): Promise<string | null> {
  const q = [
    `name = '${name.replace(/'/g, "\\'")}'`,
    'trashed = false',
    cfg.gdriveFolderId ? `'${cfg.gdriveFolderId}' in parents` : '',
  ]
    .filter(Boolean)
    .join(' and ')
  const res = await gdriveFetch(
    cfg,
    `/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5&spaces=drive`,
    requestSignal
  )
  if (!res.ok) return null
  const data = (await res.json().catch(() => null)) as {
    files?: { id: string }[]
  } | null
  return data?.files?.[0]?.id ?? null
}

async function directGdrive(
  action: ProxyAction,
  cfg: CloudSyncConfig,
  target: string,
  payload: string | undefined,
  requestSignal: RequestSignal
): Promise<ProxyResponse> {
  if (!cfg.gdriveToken) {
    return { ok: false, error: 'Google Drive access token missing' }
  }
  try {
    if (action === 'test') {
      const res = await gdriveFetch(cfg, '/about?fields=user', requestSignal)
      return { ok: res.ok, status: res.status }
    }
    if (action === 'list' || action === 'delete') {
      const id = await gdriveFindId(cfg, target, requestSignal)
      if (action === 'delete') {
        if (!id) return { ok: true, status: 204 }
        const res = await gdriveFetch(cfg, `/files/${id}`, requestSignal, { method: 'DELETE' })
        return { ok: res.ok || res.status === 204, status: res.status }
      }
      // list: match the filename prefix via name contains
      const dot = target.lastIndexOf('.')
      const base = dot > 0 ? target.slice(0, dot) : target
      const q = [
        `name contains '${base.replace(/'/g, "\\'")}'`,
        'trashed = false',
        cfg.gdriveFolderId ? `'${cfg.gdriveFolderId}' in parents` : '',
      ]
        .filter(Boolean)
        .join(' and ')
      const res = await gdriveFetch(
        cfg,
        `/files?q=${encodeURIComponent(q)}&fields=files(name)&pageSize=100&spaces=drive`,
        requestSignal
      )
      const data = (await res.json().catch(() => null)) as {
        files?: { name: string }[]
      } | null
      return {
        ok: res.ok,
        status: res.status,
        names: res.ok ? (data?.files ?? []).map((f) => f.name) : undefined,
      }
    }
    if (action === 'push') {
      const id = await gdriveFindId(cfg, target, requestSignal)
      if (id) {
        // Overwrite the media of an existing file (metadata stays)
        const res = await fetch(
          `${GDRIVE_UPLOAD}/files/${id}?uploadType=media`,
          {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${cfg.gdriveToken ?? ''}`,
              'Content-Type': 'application/json',
            },
            body: payload,
            signal: requestSignal(90_000),
          }
        )
        return { ok: res.ok, status: res.status }
      }
      // Create with metadata (+ optional parent folder)
      const meta: Record<string, unknown> = { name: target }
      if (cfg.gdriveFolderId) meta.parents = [cfg.gdriveFolderId]
      const form = new FormData()
      form.append(
        'metadata',
        new Blob([JSON.stringify(meta)], { type: 'application/json' })
      )
      form.append(
        'file',
        new Blob([payload ?? ''], { type: 'application/json' })
      )
      const res = await fetch(
        `${GDRIVE_UPLOAD}/files?uploadType=multipart`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${cfg.gdriveToken ?? ''}` },
          body: form,
          signal: requestSignal(90_000),
        }
      )
      return { ok: res.ok, status: res.status }
    }
    // pull
    const id = await gdriveFindId(cfg, target, requestSignal)
    if (!id) return { ok: false, status: 404, error: 'File not found in Drive' }
    const res = await gdriveFetch(cfg, `/files/${id}?alt=media`, requestSignal)
    const text = await res.text().catch(() => '')
    return { ok: res.ok, status: res.status, text }
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Drive request failed: ${err.message}`
          : 'Drive request failed',
    }
  }
}

/** Direct transport (device mode) — dispatch by provider. */
async function directRequest(
  action: ProxyAction,
  cfg: CloudSyncConfig,
  target: string,
  payload: string | undefined,
  requestSignal: RequestSignal
): Promise<ProxyResponse> {
  switch (providerOf(cfg)) {
    case 's3':
      return directS3(action, cfg, target, payload, requestSignal)
    case 'gdrive':
      return directGdrive(action, cfg, target, payload, requestSignal)
    default:
      return directWebdav(action, cfg, target, payload, requestSignal)
  }
}

async function request(
  action: ProxyAction,
  cfg: CloudSyncConfig,
  payload?: string,
  target?: string,
  autoPushSignal?: RequestSignal
): Promise<ProxyResponse> {
  const requestSignal = (timeoutMs: number) => {
    if (!isNetworkFeatureAllowed('cloudSync')) {
      throw new Error(networkBlockedMessage('cloudSync'))
    }
    return autoPushSignal?.(timeoutMs) ?? requestTimeoutSignal(timeoutMs)
  }
  // Privacy Center — every cloud operation (test / push / pull / list /
  // snapshot) funnels through here, so one guard covers the whole feature.
  if (!isNetworkFeatureAllowed('cloudSync')) {
    return { ok: false, error: networkBlockedMessage('cloudSync') }
  }
  // Google Drive refresh-token flow (v1.9): rotate the access token when it
  // is (about to be) expired - the caller persists the returned config.
  if (providerOf(cfg) === 'gdrive') {
    cfg = await ensureFreshGdriveToken(cfg, requestSignal)
  }
  const file = target ?? cfg.filename
  if (proxyAvailable()) {
    const provider = providerOf(cfg)
    // The self-hosted server gets only the active provider's required fields.
    // Never serialize the local passphrase, OAuth refresh credentials or chat IDs.
    const viaProxy = await proxyRequest({
      provider,
      action,
      url: cloudFileUrl(cfg),
      filename: cfg.filename,
      username: provider === 'webdav' ? cfg.username : '',
      password: provider === 'webdav' ? cfg.password : '',
      ...(provider === 's3' ? {
        s3Region: cfg.s3Region, s3Bucket: cfg.s3Bucket,
        s3AccessKey: cfg.s3AccessKey, s3SecretKey: cfg.s3SecretKey,
        s3Endpoint: cfg.s3Endpoint, s3Prefix: cfg.s3Prefix,
      } : {}),
      ...(provider === 'gdrive' ? {
        gdriveToken: cfg.gdriveToken, gdriveFolderId: cfg.gdriveFolderId,
      } : {}),
      payload,
      target: file,
    }, requestSignal)
    if (viaProxy) return viaProxy
    // Proxy unreachable (unlikely in web mode) — fall through to direct.
  }
  return directRequest(action, cfg, file, payload, requestSignal)
}

// ---------------------------------------------------------------------------
// Public adapter API (identical for every provider)
// ---------------------------------------------------------------------------

/** Verify the destination is reachable + credentials are valid. */
export async function testCloudConnection(
  cfg: CloudSyncConfig
): Promise<{ ok: boolean; message: string }> {
  const res = await request('test', cfg)
  if (res.ok) {
    const p = providerOf(cfg)
    const label =
      p === 'gdrive' ? 'Google Drive' : p === 's3' ? 'S3 bucket' : 'WebDAV'
    return { ok: true, message: `${label} connection OK` }
  }
  if (res.status === 401 || res.status === 403)
    return {
      ok: false,
      message:
        'Unauthorized (401/403) — check the username / app password / token',
    }
  if (res.status === 404)
    return {
      ok: false,
      message:
        'Not found (404) — create the remote folder / check bucket + prefix first',
    }
  return {
    ok: false,
    message: res.error ?? `Failed (status ${res.status ?? 'network'})`,
  }
}

/** List remote snapshot names matching the configured file's base name. */
export async function listSnapshots(
  cfg: CloudSyncConfig,
  autoPushSignal?: RequestSignal
): Promise<string[]> {
  const res = await request('list', cfg, undefined, undefined, autoPushSignal)
  if (!res.ok || !res.names) return []
  return res.names
    .filter((n) => isSnapshotName(n, cfg.filename))
    .sort()
    .reverse() // newest stamp first
}

async function deleteRemote(
  cfg: CloudSyncConfig,
  name: string,
  autoPushSignal?: RequestSignal
): Promise<void> {
  await request('delete', cfg, undefined, name, autoPushSignal)
}

/**
 * Push a JSON backup, encrypted with the passphrase, to the configured
 * provider. When `historyKeep > 0` a timestamped snapshot is stored too and
 * the oldest beyond the limit are pruned. Returns the timestamp written
 * into the config.
 */
export async function pushToCloud(
  cfg: CloudSyncConfig,
  backupJson: string,
  passphrase: string,
  opts?: { history?: boolean; autoPushSignal?: RequestSignal }
): Promise<number> {
  // Guard non-UI callers as well. Never let an old automatic key survive a
  // manual push with a different key, even if the manual upload later fails.
  const saved = opts?.autoPushSignal ? null : getCloudSyncConfig()
  if (saved?.autoPush && (!sameAutoPushScope(saved, cfg) || saved.syncPassphrase !== passphrase)) {
    disableCloudAutoPush()
  }
  const envelope = await encryptToSyncFile(backupJson, passphrase)
  const res = await request('push', cfg, envelope, undefined, opts?.autoPushSignal)
  if (!res.ok) {
    throw new Error(
      res.error ?? `Upload failed (status ${res.status ?? 'network'})`
    )
  }
  const keep = opts?.history
    ? cfg.historyKeep ?? 0
    : 0
  if (keep > 0) {
    let snap: string | null = null
    try {
      // Timestamped snapshot — the live file always stays untouched.
      // v1.9: with incremental on, the snapshot carries a hash-chained
      // DELTA (only changed chats) and is cut with a full every MAX_CHAIN.
      snap = snapshotName(cfg.filename, new Date())
      const plan = await planSnapshot(cfg.filename, backupJson, {
        incremental: cfg.incremental === true,
        fileToUpload: snap,
      })
      const payload =
        plan.kind === 'delta'
          ? await encryptToSyncFile(plan.deltaJson ?? '', passphrase)
          : envelope
      const snapshotResult = await request('push', cfg, payload, snap, opts?.autoPushSignal)
      if (!snapshotResult.ok) return Date.now()
      // Manifest only advances once the snapshot actually landed.
      await import('./sync-delta').then((m) =>
        m.saveDeltaManifest(plan.manifest)
      )
      // The chain files must survive pruning (a delta without its parent
      // is unrestorable) — keep = N snapshots + the whole current chain.
      const snaps = await listSnapshots(cfg, opts?.autoPushSignal)
      const chain = new Set(plan.manifest.chain)
      const prunable = snaps.filter((n) => !chain.has(n))
      for (const old of prunable.slice(Math.max(keep, chain.size))) {
        await deleteRemote(cfg, old, opts?.autoPushSignal)
      }
    } catch {
      /* history is best-effort — the live copy succeeded */
    }
  }
  return Date.now()
}

/**
 * Pull the remote envelope, decrypt it, and hand back the plain JSON backup
 * text ready for the standard restore pipeline. Throws when the passphrase
 * is wrong or the remote file is not one of ours.
 */
export async function pullFromCloud(
  cfg: CloudSyncConfig,
  passphrase: string,
  /** Pull a specific snapshot instead of the live file. */
  fromSnapshot?: string
): Promise<string> {
  const json = await pullDecryptedJson(cfg, passphrase, fromSnapshot)
  // v1.9 — incremental snapshots are delta envelopes: walk the chain up to
  // the base full snapshot and merge the changed chats on top, so callers
  // always restore from a self-contained backup.
  if (fromSnapshot && isDeltaEnvelope(json)) {
    return rebuildFullFromChain(
      (name) => pullDecryptedJson(cfg, passphrase, name),
      fromSnapshot
    )
  }
  return json
}

/** Pull + decrypt one remote file (no delta resolution). */
async function pullDecryptedJson(
  cfg: CloudSyncConfig,
  passphrase: string,
  name?: string
): Promise<string> {
  const res = await request('pull', cfg, undefined, name)
  if (!res.ok) {
    throw new Error(
      res.status === 404
        ? 'No cloud backup found yet (404) — push one first'
        : res.error ?? `Download failed (status ${res.status ?? 'network'})`
    )
  }
  const text = res.text ?? ''
  if (!looksLikeSyncFile(text)) {
    throw new Error('The remote file is not a WA Archiver encrypted backup')
  }
  return decryptFromSyncFile(text, passphrase)
}

/**
 * v1.9 — pull the RAW encrypted envelope of the live file (or a snapshot)
 * without decrypting: used by "save snapshot to file" so an off-site copy
 * can be kept on disk. Throws the same way pullFromCloud does.
 */
export async function pullEnvelopeText(
  cfg: CloudSyncConfig,
  name?: string
): Promise<string> {
  const res = await request('pull', cfg, undefined, name)
  if (!res.ok) {
    throw new Error(
      res.status === 404
        ? 'No cloud backup found yet (404) — push one first'
        : res.error ?? `Download failed (status ${res.status ?? 'network'})`
    )
  }
  const text = res.text ?? ''
  if (!looksLikeSyncFile(text)) {
    throw new Error('The remote file is not a WA Archiver encrypted backup')
  }
  return text
}

// ---------------------------------------------------------------------------
// Auto-push (optional "sync automatically after every import / export")
// ---------------------------------------------------------------------------

export interface AutoPushOutcome {
  pushed: boolean
  error?: string
}

/**
 * v1.9 — selective per-chat cloud sync. When the config restricts the sync
 * to a set of chats, `backupJson` is filtered down to those chats before
 * encryption/upload (envelopes stay small). Selected-only sync fails closed.
 */
export function filterBackupJson(
  backupJson: string,
  cfg: CloudSyncConfig
): string {
  if (!cfg.syncSelectedOnly) return backupJson
  const ids = cfg.syncChatIds ?? []
  const failSelection = () => {
    throw new Error('No selected chats could be backed up')
  }
  if (ids.length === 0) return failSelection()
  try {
    const parsed = JSON.parse(backupJson) as { chats?: unknown }
    if (!Array.isArray(parsed.chats)) return failSelection()
    const wanted = new Set(ids)
    const chats = parsed.chats.filter((c) => {
      if (!c || typeof c !== 'object') return false
      const id = (c as { id?: unknown }).id
      return typeof id === 'string' && wanted.has(id)
    })
    if (!chats.length) return failSelection()
    return JSON.stringify({ ...parsed, chats })
  } catch {
    return failSelection()
  }
}

/**
 * Push the current data to the cloud IF auto-push is enabled and configured.
 * Fire-and-forget safe: never throws. Call after every successful import or
 * export so the cloud copy is never stale. The sync passphrase must have
 * been saved device-local by the CloudSyncCard toggle.
 */
export async function autoPushIfEnabled(
  data: { exportBackup(): Promise<Blob> }
): Promise<AutoPushOutcome> {
  const cfg = getCloudSyncConfig()
  if (!cfg?.autoPush || !isNetworkFeatureAllowed('cloudSync')) return { pushed: false }
  const pass = cfg.syncPassphrase ?? ''
  if (pass.length < 8) {
    return { pushed: false, error: 'Auto-push has no saved passphrase yet' }
  }

  const controller = new AbortController()
  autoPushJobs.add(controller)
  const checkConsent = () => {
    const current = getCloudSyncConfig()
    if (!current?.autoPush || current.syncPassphrase !== pass ||
        current.autoPushConsentId !== cfg.autoPushConsentId ||
        !sameAutoPushScope(cfg, current) || !isNetworkFeatureAllowed('cloudSync')) {
      controller.abort()
    }
    return controller.signal.aborted ? null : current
  }
  // Privacy toggles and cross-tab storage changes can cancel active uploads.
  const unsubscribe = subscribePrivacy(() => { checkConsent() })
  const autoPushSignal: RequestSignal = (timeoutMs) => {
    if (!checkConsent()) throw new Error(AUTO_PUSH_CANCELLED)
    return combineAbortSignals(controller.signal, requestTimeoutSignal(timeoutMs))
  }
  try {
    const blob = await data.exportBackup()
    if (!checkConsent()) return { pushed: false }
    const json = filterBackupJson(await blob.text(), cfg)
    if (!checkConsent()) return { pushed: false }
    const at = await pushToCloud(cfg, json, pass, { history: true, autoPushSignal })
    const current = checkConsent()
    if (current) saveCloudSyncConfig({ ...current, lastPushAt: at })
    return { pushed: !!current }
  } catch {
    // Transport errors can contain provider details. Keep diagnostics generic.
    return controller.signal.aborted
      ? { pushed: false }
      : { pushed: false, error: 'Auto-push could not complete; retry manually in Cloud Sync' }
  } finally {
    unsubscribe()
    autoPushJobs.delete(controller)
  }
}
