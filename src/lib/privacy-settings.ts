/**
 * Privacy & Security settings (v1.9.2).
 *
 * One persisted, device-local record of every OPTIONAL network feature, plus
 * a hard "strict offline" switch that overrides all of them. These settings
 * never leave the device: they are stored in localStorage under
 * `wa-viewer:privacy` in the same style as every other viewer preference.
 *
 * Enforcement lives at the call sites (update-check, whisper-asr, ai-client,
 * cloud-sync, link-preview, external media). A feature that is switched off
 * must not even attempt a request — it must not rely on the UI hiding a button.
 */

export const PRIVACY_SETTINGS_KEY = 'wa-viewer:privacy'
export const PRIVACY_EVENT = 'wa-privacy-change'

/** Optional network features the user can switch off. */
export type NetworkFeature =
  | 'ai'
  | 'cloudSync'
  | 'linkPreviews'
  | 'updateChecks'
  | 'modelDownloads'
  | 'externalMedia'
  | 'serverTranscription'

export interface PrivacySettings {
  /** Master switch: block every optional network feature. */
  strictOffline: boolean
  /** Gemini / AI helpers (Translate, Explain, Reply, TL;DR, persona replies). */
  ai: boolean
  /** WebDAV / S3 / Google Drive push & pull. */
  cloudSync: boolean
  /** Server-side Open Graph scraper for links in the gallery. */
  linkPreviews: boolean
  /** GitHub Releases update check + APK download lookup. */
  updateChecks: boolean
  /** One-time voice-model download (~45 MB) from the Hugging Face CDN. */
  modelDownloads: boolean
  /** Favicons, map tiles and reverse-geocoding lookups. */
  externalMedia: boolean
  /** Self-hosted server transcription (audio leaves the device). */
  serverTranscription: boolean
}

export const DEFAULT_PRIVACY: PrivacySettings = {
  strictOffline: false,
  ai: true,
  cloudSync: true,
  linkPreviews: true,
  updateChecks: true,
  modelDownloads: true,
  externalMedia: true,
  serverTranscription: true,
}

export const NETWORK_FEATURE_LABELS: Record<
  NetworkFeature,
  { label: string; description: string }
> = {
  ai: {
    label: 'AI features',
    description:
      'Sends the selected messages, prompts and wallpaper descriptions, plus your Gemini API key (when you add one), to the AI provider. Nothing is sent unless you press an AI action.',
  },
  cloudSync: {
    label: 'Cloud sync',
    description:
      'Uploads the encrypted .wasync archive to the WebDAV, S3 or Google Drive location you configured. The passphrase stays on this device.',
  },
  linkPreviews: {
    label: 'Link previews',
    description:
      'Asks this app’s server to fetch the page behind a shared link (title and image only). Disable to keep links from leaving the device.',
  },
  updateChecks: {
    label: 'Update checks',
    description:
      'Calls the public GitHub Releases API once a day to see whether a newer version exists.',
  },
  modelDownloads: {
    label: 'Voice-model downloads',
    description:
      'Downloads the ~45 MB on-device transcription model from the Hugging Face CDN the first time you transcribe a voice note.',
  },
  externalMedia: {
    label: 'External media & maps',
    description:
      'Loads site favicons, OpenStreetMap tiles and reverse-geocoding lookups. Chat photos and videos never use this — they are local files.',
  },
  serverTranscription: {
    label: 'Server transcription',
    description:
      'Self-hosted server only: uploads the voice note to the server’s ASR provider. The Android app transcribes on-device instead.',
  },
}

function storage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function normalize(raw: unknown): PrivacySettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const bool = (key: keyof PrivacySettings): boolean =>
    typeof v[key] === 'boolean' ? (v[key] as boolean) : DEFAULT_PRIVACY[key]
  return {
    strictOffline: bool('strictOffline'),
    ai: bool('ai'),
    cloudSync: bool('cloudSync'),
    linkPreviews: bool('linkPreviews'),
    updateChecks: bool('updateChecks'),
    modelDownloads: bool('modelDownloads'),
    externalMedia: bool('externalMedia'),
    serverTranscription: bool('serverTranscription'),
  }
}

export function getPrivacySettings(): PrivacySettings {
  const s = storage()
  if (!s) return { ...DEFAULT_PRIVACY }
  try {
    const raw = s.getItem(PRIVACY_SETTINGS_KEY)
    if (!raw) return { ...DEFAULT_PRIVACY }
    return normalize(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_PRIVACY }
  }
}

export function savePrivacySettings(next: PrivacySettings): void {
  const s = storage()
  if (!s) return
  const clean = normalize(next)
  try {
    s.setItem(PRIVACY_SETTINGS_KEY, JSON.stringify(clean))
  } catch {
    /* storage unavailable — settings stay in-memory for this session */
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(PRIVACY_EVENT))
  }
}

/** Update one key (or several) without clobbering the rest. */
export function updatePrivacySettings(
  patch: Partial<PrivacySettings>
): PrivacySettings {
  const next = { ...getPrivacySettings(), ...patch }
  savePrivacySettings(next)
  return next
}

export function resetPrivacySettings(): PrivacySettings {
  savePrivacySettings({ ...DEFAULT_PRIVACY })
  return { ...DEFAULT_PRIVACY }
}

/**
 * The single question every network call site asks. `strictOffline` wins over
 * per-feature switches; an unknown/unavailable storage layer falls back to the
 * conservative default of "allowed" only because these features are opt-out.
 */
export function isNetworkFeatureAllowed(feature: NetworkFeature): boolean {
  const s = getPrivacySettings()
  if (s.strictOffline) return false
  return s[feature] === true
}

export function subscribePrivacy(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined
  window.addEventListener(PRIVACY_EVENT, cb)
  window.addEventListener('storage', cb)
  return () => {
    window.removeEventListener(PRIVACY_EVENT, cb)
    window.removeEventListener('storage', cb)
  }
}

/** Copy shown when a blocked feature is invoked anyway. */
export function networkBlockedMessage(feature: NetworkFeature): string {
  return `${NETWORK_FEATURE_LABELS[feature].label} is turned off in Settings → Privacy & Security.`
}
