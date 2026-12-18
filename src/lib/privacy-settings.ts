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
  linkPreviews: false,
  updateChecks: true,
  modelDownloads: true,
  externalMedia: false,
  serverTranscription: false,
}

export const NETWORK_FEATURE_LABELS: Record<
  NetworkFeature,
  { label: string; description: string }
> = {
  ai: {
    label: 'AI features',
    description:
      'Sends the selected messages or other action input, your prompt, and your API key to the AI provider you selected. This requires a configured key and an explicit AI action.',
  },
  cloudSync: {
    label: 'Cloud sync',
    description:
      'Sends an encrypted messages backup to your configured WebDAV, S3 or Google Drive location. In server mode, server-proxied requests carry the required provider access credentials. The backup passphrase stays on the device.',
  },
  linkPreviews: {
    label: 'Link previews',
    description:
      'Off by default. If enabled, sends shared links to your self-hosted server, which fetches their titles and preview images from those websites.',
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
      'Off by default. If enabled, sends site hostnames or map coordinates to the favicon or mapping service. Chat photos and videos stay local.',
  },
  serverTranscription: {
    label: 'Server transcription',
    description:
      'Off by default. If enabled in self-hosted mode, sends a voice note to your server’s configured transcription service. Android transcribes on-device instead.',
  },
}

// If a preference cannot be written, still honor it for this session.
let unsavedPrivacy: { storage: Storage | null; settings: PrivacySettings } | null = null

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
  if (unsavedPrivacy?.storage === s) return { ...unsavedPrivacy.settings }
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
  if (typeof window === 'undefined') return
  const s = storage()
  const clean = normalize(next)
  unsavedPrivacy = { storage: s, settings: clean }
  try {
    if (s) {
      s.setItem(PRIVACY_SETTINGS_KEY, JSON.stringify(clean))
      unsavedPrivacy = null
    }
  } catch {
    // Keep the preference in memory until this tab can write it.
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
 * per-feature switches. Missing or unreadable preferences use fresh-install
 * defaults; previously stored explicit booleans are preserved.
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
