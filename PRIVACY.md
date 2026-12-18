# Privacy Policy

**WA Archiver** — https://github.com/Avithegod2010/WA-archiver
**Effective date:** 2026-12-03 · **App version:** 1.14.0+

## The short version

Your archive has no account and no vendor backend. WA Archiver does not run
analytics, advertising, crash reporting or tracking of any kind. Optional
features can reach the network — AI, cloud sync, link previews, update checks,
model downloads and external maps/favicons — and **every one of them can be
switched off in Settings → Privacy & Security**, including a single strict
offline switch.

This page lists every exception. Earlier versions claimed the app made “no
network calls on its own”; that was inaccurate (the daily update check and
link previews did), and it has been corrected here.

## What the app stores, and where

| What | Where |
|---|---|
| Imported chats, messages and media | SQLite **on your device** — app-private storage on Android; OPFS/IndexedDB in a browser or PWA |
| Preferences (theme, accent, wallpaper, folders, reading state) | Local storage on your device |
| App-lock PIN | Only a salted scrypt hash (server mode) or salted SHA-256 hash (device mode) — never the PIN |
| Gemini API key | Local storage on this device, only if you enter one |
| Cloud-sync credentials (WebDAV password, S3 keys, Google tokens) and the saved sync passphrase | Local storage on this device, only if you configure cloud sync |
| Cached voice-note transcripts | Local storage on this device (bounded cache) |

**Uninstalling the app or clearing site data deletes these.** WA Archiver's
own exports are the only copies that leave the device, and only when you
trigger them.

The app-lock PIN hash and the cloud credentials are stored in plain local
storage (the credentials must be replayable to the provider). They are
protected by the device's OS/browser profile, not by an extra app-level
encryption layer. Use **Settings → Privacy & Security → Forget cloud
credentials** to remove them.

## The three different kinds of protection (don't confuse them)

1. **App lock** — a PIN gate in front of the UI and the data API. It does not
   encrypt the SQLite file; someone with filesystem access can read it while
   the app is closed.
2. **Encrypted backup / transfer file** — an exported file protected with
   PBKDF2-SHA256 (310,000 iterations) + AES-GCM-256. The passphrase is never
   stored in the file. This protects that file, not the live database.
3. **Encryption at rest** — provided by your platform (Android file-based
   encryption, OS/browser disk encryption, or an encrypted volume on a
   self-hosted server). WA Archiver does not claim to provide it.
4. **Private vaults (v1.14)** — vaults are logical partitions of your archive
   with separate names, memberships and lock preferences. They are **not**
   encrypted, are not a security boundary, and do not protect against someone
   with access to your device or browser profile. No biometric or SQLCipher
   protection is enabled.

## Network features — all optional, all controllable

| Feature | Default | What is sent | Where it goes | Turn off in |
|---|---|---|---|---|
| Update check | On, once per day | Nothing but the request itself | `api.github.com` (public GitHub Releases API) | Privacy & Security → Update checks |
| Link previews | Off unless enabled | The URL being previewed | Your own server, which fetches the page (title/image only) | Privacy & Security → Link previews |
| AI tools | Off until you add a key *and* press an action | The selected message text, your prompt, and your key | The provider you choose in Settings → AI: Google Gemini, OpenAI, Anthropic or OpenRouter. Your key is sent directly to that provider; WA Archiver stores no key on a server. | Privacy & Security → AI features |
| Cloud sync | Off until configured | The **encrypted** `.wasync` archive and provider credentials | Your WebDAV server, S3-compatible bucket, or Google Drive; in server mode, provider requests go through your own server | Privacy & Security → Cloud sync |
| Voice-model download | On first transcription only | Nothing (a plain file download) | Hugging Face CDN via jsDelivr (transformers.js/ONNX wasm + Whisper tiny, ~45 MB) | Privacy & Security → Voice-model downloads |
| OCR language/model download | On first OCR only | Nothing (plain model files); **no image is uploaded** | `tessdata.projectnaptha.com` language packs (English ~10.9 MB; Hindi ~1.4 MB; Urdu ~1.0 MB; Marathi ~1.9 MB; Tamil ~1.4 MB) and the Apache-2.0 `tesseract.js` core (~45 MB unpacked) | Privacy & Security → Model downloads |
| External media & maps | Off unless enabled | A hostname (favicon) or coordinates (reverse geocode) | `www.google.com/s2/favicons`, `nominatim.openstreetmap.org` | Privacy & Security → External media & maps |
| Server-side transcription (self-hosted only) | Off unless enabled and configured | The voice note audio | The server's built-in ASR provider | Privacy & Security → Server transcription, or `WA_OFFLINE=1` on the server |

Auto-push is off until explicitly enabled. Turning it off removes the saved
backup passphrase, stops queued uploads, and attempts to cancel browser requests
already in progress. An upload already accepted by your server or cloud provider
cannot be recalled. You can still run manual sync by entering the passphrase.

**Strict offline mode** in Privacy & Security blocks every row above in one
switch. Import, search, reading, export, encrypted backups, selective restore,
on-device transcription and already-downloaded OCR models continue to work.

Self-hosted operators can additionally set `WA_OFFLINE=1`, which makes the
server refuse AI proxying, cloud-sync proxying, Google token exchange,
link-preview fetching and server transcription.

There is **no telemetry endpoint** in this codebase. The APK contains no
analytics or advertising SDK.

## Hosting

- The Android APK bundles the whole app and works with no hosted URL.
- The web/PWA build is static and can be self-hosted. If you use the
  project's GitHub Pages deployment, GitHub processes standard web-server
  logs under GitHub's privacy policy.
- A self-hosted server stores the SQLite database and media on that machine;
  the operator of that machine can read them. The app lock is not disk
  encryption.

## Children

The app collects no data from anyone, including children under 13.

## Your controls

- **Export** everything (TXT / ZIP / HTML / CSV / JSON / encrypted `.wasync`).
- **Delete all chats** from this device in Privacy & Security (typed
  confirmation required).
- **Clear cached transcripts** without touching chats.
- **Forget cloud credentials** without deleting the remote archive.
- **Reset privacy defaults** at any time.
- Clear site data / uninstall to remove everything.

## Contact

Questions or concerns? Open an issue at
https://github.com/Avithegod2010/WA-archiver/issues — or use the private
security advisory flow for vulnerabilities (see `SECURITY.md`).
