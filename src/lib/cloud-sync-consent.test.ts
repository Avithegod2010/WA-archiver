/// <reference types="bun-types" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  autoPushIfEnabled,
  disableCloudAutoPush,
  enableCloudAutoPush,
  forgetCloudSyncConfig,
  getCloudSyncConfig,
  prepareManualCloudPush,
  pushToCloud,
  recordCloudSyncResult,
  saveCloudSyncConfig,
  type CloudSyncConfig,
} from './cloud-sync'
import {
  getPrivacySettings,
  isNetworkFeatureAllowed,
  PRIVACY_SETTINGS_KEY,
  updatePrivacySettings,
} from './privacy-settings'

const configKey = 'wa-viewer:cloud-sync'
const consentKey = 'wa-viewer:cloud-sync-consent'
const passphrase = 'mock-only-passphrase'
const cfg: CloudSyncConfig = {
  url: 'https://storage.example.test/archive',
  username: 'mock-user',
  password: 'sample',
  filename: 'backup.wasync',
  provider: 'webdav',
}
const backup = () => Promise.resolve(new Blob(['{"chats":[]}']))
let localStorage: Map<string, string>
let fakeWindow: EventTarget
let sent: Array<{ body: Record<string, unknown>; signal?: AbortSignal | null }>
let failWrites: boolean
let onConfigWrite: (() => void) | undefined

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
const originalFetch = globalThis.fetch

beforeEach(() => {
  localStorage = new Map()
  sent = []
  failWrites = false
  onConfigWrite = undefined
  fakeWindow = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (key: string) => localStorage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (failWrites) throw new Error('mock storage quota')
        if (key === configKey) onConfigWrite?.()
        localStorage.set(key, value)
      },
      removeItem: (key: string) => localStorage.delete(key),
    },
    navigator: { userAgent: 'Mock browser' },
  })
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: fakeWindow,
  })
  globalThis.fetch = (async (url, options) => {
    expect(url).toBe('/api/cloud-sync')
    sent.push({ body: JSON.parse(String(options?.body)), signal: options?.signal })
    return Response.json({ ok: true })
  }) as typeof fetch
})
afterEach(() => {
  forgetCloudSyncConfig()
  globalThis.fetch = originalFetch
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow)
  else Reflect.deleteProperty(globalThis, 'window')
})

describe('privacy defaults', () => {
  test('disables passive private-data requests but preserves stored choices', () => {
    expect(isNetworkFeatureAllowed('linkPreviews')).toBe(false)
    expect(isNetworkFeatureAllowed('externalMedia')).toBe(false)
    expect(isNetworkFeatureAllowed('serverTranscription')).toBe(false)
    localStorage.set(PRIVACY_SETTINGS_KEY, JSON.stringify({ linkPreviews: true }))
    expect(isNetworkFeatureAllowed('linkPreviews')).toBe(true)
    expect(getPrivacySettings().externalMedia).toBe(false)
    updatePrivacySettings({ strictOffline: true })
    expect(isNetworkFeatureAllowed('linkPreviews')).toBe(false)
  })
})
describe('cloud sync consent', () => {
  test('off persists across rereads and a stale save cannot re-enable it', async () => {
    const stale = enableCloudAutoPush(cfg, passphrase)
    const off = disableCloudAutoPush()
    expect(off?.autoPush).toBe(false)
    const durable = JSON.parse(localStorage.get(configKey)!)
    expect(durable.autoPush).toBe(false)
    expect(durable).not.toHaveProperty('syncPassphrase')
    saveCloudSyncConfig({ ...stale, lastPushAt: 123 })
    expect(getCloudSyncConfig()?.autoPush).toBe(false)
    let exported = false
    const result = await autoPushIfEnabled({
      exportBackup() { exported = true; return backup() },
    })
    expect(result.pushed).toBe(false)
    expect(exported).toBe(false)
    expect(sent).toHaveLength(0)
  })

  test('off wins if an automatic backup is queued during local export', async () => {
    enableCloudAutoPush(cfg, passphrase)
    let complete!: (blob: Blob) => void
    const pending = autoPushIfEnabled({
      exportBackup: () => new Promise<Blob>((resolve) => { complete = resolve }),
    })
    disableCloudAutoPush()
    complete(await backup())
    expect(await pending).toEqual({ pushed: false })
    expect(sent).toHaveLength(0)
  })

  test('a cross-tab off event stops a queued upload and cannot be overwritten', async () => {
    enableCloudAutoPush(cfg, passphrase)
    let complete!: (blob: Blob) => void
    const pending = autoPushIfEnabled({
      exportBackup: () => new Promise<Blob>((resolve) => { complete = resolve }),
    })
    // Simulate the browser storage update made by the other tab.
    localStorage.set(consentKey, 'null')
    fakeWindow.dispatchEvent(new Event('storage'))
    complete(await backup())
    expect(await pending).toEqual({ pushed: false })
    expect(sent).toHaveLength(0)
    expect(getCloudSyncConfig()?.autoPush).toBe(false)
  })

  test('disabling during a mock provider request aborts the browser fetch', async () => {
    enableCloudAutoPush(cfg, passphrase)
    let started!: (signal: AbortSignal) => void
    const sentSignal = new Promise<AbortSignal>((resolve) => { started = resolve })
    globalThis.fetch = ((_url, options) => new Promise<Response>((_resolve, reject) => {
      const signal = options!.signal!
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      started(signal)
    })) as typeof fetch
    const pending = autoPushIfEnabled({ exportBackup: backup })
    const signal = await sentSignal
    disableCloudAutoPush()
    expect(signal.aborted).toBe(true)
    expect(await pending).toEqual({ pushed: false })
  })

  test('cannot auto-send after off even if preference storage is full', async () => {
    enableCloudAutoPush(cfg, passphrase)
    failWrites = true
    expect(() => disableCloudAutoPush()).toThrow()
    expect(getCloudSyncConfig()?.autoPush).toBe(false)
    expect(await autoPushIfEnabled({ exportBackup: backup })).toEqual({ pushed: false })
    expect(sent).toHaveLength(0)
  })

  test('a live privacy-off choice wins on a storage write failure', async () => {
    enableCloudAutoPush(cfg, passphrase)
    failWrites = true
    updatePrivacySettings({ cloudSync: false })
    expect(isNetworkFeatureAllowed('cloudSync')).toBe(false)
    expect(await autoPushIfEnabled({ exportBackup: backup })).toEqual({ pushed: false })
    expect(sent).toHaveLength(0)
  })

  test('explicit opt-in still allows an automatic upload', async () => {
    enableCloudAutoPush(cfg, passphrase)
    expect(await autoPushIfEnabled({ exportBackup: backup })).toEqual({ pushed: true })
    expect(sent).toHaveLength(1)
    expect(getCloudSyncConfig()?.lastPushAt).toBeGreaterThan(0)
  })

  test('manual key change revokes Auto-push before starting and stays off on failure', async () => {
    const old = enableCloudAutoPush(cfg, passphrase)
    let complete!: (blob: Blob) => void
    const queued = autoPushIfEnabled({
      exportBackup: () => new Promise<Blob>((resolve) => { complete = resolve }),
    })
    const manual = prepareManualCloudPush(cfg, 'replacement-mock-passphrase')
    expect(manual.autoPush).toBe(false)
    complete(await backup())
    expect(await queued).toEqual({ pushed: false })
    expect(sent).toHaveLength(0)
    globalThis.fetch = (async () => Response.json({ ok: false, status: 500 })) as unknown as typeof fetch
    await expect(pushToCloud(manual, '{"chats":[]}', 'replacement-mock-passphrase')).rejects.toThrow()
    saveCloudSyncConfig(old)
    expect(getCloudSyncConfig()?.autoPush).toBe(false)
    expect(JSON.parse(localStorage.get(configKey)!)).not.toHaveProperty('syncPassphrase')
  })

  test('a new identical cross-tab opt-in does not revive an old job', async () => {
    const initial = enableCloudAutoPush(cfg, passphrase)
    let complete!: (blob: Blob) => void
    const queued = autoPushIfEnabled({
      exportBackup: () => new Promise<Blob>((resolve) => { complete = resolve }),
    })
    localStorage.set(consentKey, JSON.stringify({ id: 'different-opt-in', passphrase }))
    localStorage.set(configKey, JSON.stringify({
      ...initial, autoPushConsentId: 'different-opt-in', autoPush: false, syncPassphrase: undefined,
    }))
    expect(getCloudSyncConfig()?.autoPush).toBe(true)
    complete(await backup())
    expect(await queued).toEqual({ pushed: false })
    expect(sent).toHaveLength(0)
  })

  test('a revoke during a stale settings write cannot resurrect consent', () => {
    const saved = enableCloudAutoPush(cfg, passphrase)
    onConfigWrite = () => localStorage.set(consentKey, 'null')
    saveCloudSyncConfig({ ...saved, lastPushAt: 123 })
    expect(getCloudSyncConfig()?.autoPush).toBe(false)
    expect(getCloudSyncConfig()?.syncPassphrase).toBe('')
    expect(localStorage.get(consentKey)).toBe('null')
  })

  test('an async result never overwrites a newer destination and consent', () => {
    enableCloudAutoPush(cfg, passphrase)
    const expected = getCloudSyncConfig()
    const newCfg = { ...cfg, url: 'https://other.example.test/archive' }
    enableCloudAutoPush(newCfg, 'new-mock-passphrase')
    recordCloudSyncResult(expected, cfg, { lastPushAt: 123 })
    expect(getCloudSyncConfig()).toMatchObject({
      url: newCfg.url,
      autoPush: true,
      syncPassphrase: 'new-mock-passphrase',
    })
    expect(getCloudSyncConfig()?.lastPushAt).toBeUndefined()
  })

  test('selected-only Auto-push refuses empty or unusable selections without a request', async () => {
    expect(() => enableCloudAutoPush({ ...cfg, syncSelectedOnly: true }, passphrase)).toThrow()
    enableCloudAutoPush({ ...cfg, syncSelectedOnly: true, syncChatIds: ['selected'] }, passphrase)
    for (const json of ['malformed JSON', '{"chats":[{"id":"not-selected"}]}']) {
      const result = await autoPushIfEnabled({
        exportBackup: async () => new Blob([json]),
      })
      expect(result.pushed).toBe(false)
    }
    expect(sent).toHaveLength(0)
  })

  test('the cloud privacy switch prevents manual and automatic provider requests', async () => {
    enableCloudAutoPush(cfg, passphrase)
    updatePrivacySettings({ cloudSync: false })
    expect(await autoPushIfEnabled({ exportBackup: backup })).toEqual({ pushed: false })
    await expect(pushToCloud(cfg, '{"chats":[]}', passphrase)).rejects.toThrow('Cloud sync')
    expect(sent).toHaveLength(0)
  })

  test('a manual push still encrypts and only sends active provider fields', async () => {
    enableCloudAutoPush(cfg, passphrase)
    disableCloudAutoPush()
    await pushToCloud(
      {
        ...cfg,
        syncPassphrase: passphrase,
        gdriveRefreshToken: 'unused-mock-refresh-token',
        s3SecretKey: 'unused-mock-s3-key',
        syncChatIds: ['private-mock-chat-id'],
      },
      '{"chats":[]}',
      passphrase
    )
    expect(sent).toHaveLength(1)
    expect(sent[0].body).toMatchObject({
      action: 'push',
      provider: 'webdav',
      url: `${cfg.url}/${cfg.filename}`,
      target: cfg.filename,
    })
    expect(sent[0].body).not.toHaveProperty('syncPassphrase')
    expect(sent[0].body).not.toHaveProperty('gdriveRefreshToken')
    expect(sent[0].body).not.toHaveProperty('s3SecretKey')
    expect(sent[0].body).not.toHaveProperty('syncChatIds')
    expect(JSON.parse(String(sent[0].body.payload))).toMatchObject({ magic: 'wa-sync' })
    expect(getCloudSyncConfig()?.autoPush).toBe(false)
  })
})
