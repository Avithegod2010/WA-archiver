# Changelog

All notable changes to WA Archiver are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [1.14.0] — 2026-12-03

Privacy-focused update. Vaults are logical partitions, **not encryption**; see
`docs/SECURITY.md` for the threat model and limitations.

### Added
- **Private vaults** — named logical partitions (personal/family/school/work/
  custom) with memberships, active-vault selection, rename/delete with
  confirmation and per-vault lock preferences (UI hint only).
- **Multi-provider AI keys** — Gemini, OpenAI, Anthropic and OpenRouter. Keys
  stay in this browser and go directly to the chosen provider; the server never
  stores them. The built-in keyless provider remains available.
- **Non-destructive export redaction** — pattern and exact-value rules for
  names, phones, emails, IDs, locations, attachments and messages, with a
  sanitized preview and visibly marked output.
- **Security & vault status card** in Settings, with redacted diagnostics and
  local cache/credential controls.
- **Haptics** with graceful fallback, and a centred launcher icon on Android
  and PWA.
- Fixed in-app updater bugs: repeated checks now detect known releases,
  reopening refreshes state, downloads always verify SHA-256, and insecure
  contexts are explained instead of misreported.
- Community & Support is now a top-bar button (Telegram:
  `https://t.me/avithegod_github`) in addition to Settings and the palette.

### Security fixes
- Reject downgraded KDF iteration counts in encrypted backup and `.wasync`
  envelopes (parameters are outside the AES-GCM authentication tag).
- Disabled production Prisma query logging, which included bound message text
  and PIN hashes.
- Corrected stale pairing-code marketing copy and the false "SQLCipher" comment.

### Changed / limitations
- Status-bar safe-area insets added so system icons no longer overlap the app
  bar on edge-to-edge Android; front-page header and empty state tightened.
- **Not implemented / not claimed**: encryption at rest, SQLCipher, biometric
  unlock, a new secure-transfer protocol, paid or cloud services. No signing
  key, application ID or existing user data was changed.

## [1.13.0] — 2026-12-03

Media Intelligence: local attachment metadata, OCR, document safety, unified
search and duplicate detection. No account, cloud AI, paid key or tracking.

### Added
- Unified attachment classification covering photos, videos, voice notes,
  audio, documents, links, locations, contacts, GIFs, stickers and other files.
- Local attachment metadata: favorites, tags, notes, collections (manual and
  rule-based smart collections) and cached processing status, with a sanitized
  metadata export that excludes extracted text.
- Optional **offline OCR** using Apache-2.0 `tesseract.js@7.0.0`: per-language
  packs with disclosed sizes and source, progress, cancellation, local text
  caching and graceful unreadable-image handling. OCR never uploads images.
- Document safety helpers: magic-byte format detection, explicit blocking of
  HTML/SVG/JS/macro-enabled files, plain-text extraction for text formats and
  script-free preview markup.
- Voice transcript corrections: a public local transcript setter, editable
  transcripts in the voice player, and less destructive transcript pruning.
- Unified local search index over messages, filenames, OCR text, document
  text, transcripts, tags/notes and link text, with source labels and filters.
- Content-hash duplicate grouping with reclaimable-size estimates and a
  keep/remove plan that never deletes anything automatically.

### Changed
- Version metadata bumped to 1.13.0 / versionCode 17; the v1.12 privacy,
  security and performance work is preserved.

## [1.12.0] — 2026-12-03

Measured performance work and community/update surfaces. No data migration,
feature removal or dependency change.

### Added
- **Reproducible benchmarks** (`bun scripts/benchmark.ts`) with synthetic
  1k / 10k / 50k / 100k / 250k-message archives containing text, emoji, RTL
  text, group senders, photos, documents and voice-note metadata. Baseline and
  post-index results are published in `docs/performance-baseline.md` and
  `docs/performance-after-indexes.md`.
- **Community & Support screen** in Settings and the command palette: Telegram
  community (`https://t.me/avithegod_github`), bug reports, feature requests,
  maintainer contact, source, other projects, release notes and sharing.
- **In-app updater**: manual check for the latest GitHub release, release
  notes, cancellable APK download with byte progress, and SHA-256 verification
  against `SHA256SUMS.txt` before the file is offered. Installation always
  requires user confirmation; the existing Privacy & Security update switch
  and strict offline mode are respected.
- **Additive database indexes** (server Prisma migration and on-device schema
  v2) for sender+time, starred+chat and type+time queries. Existing data is
  untouched.

### Changed
- Global search returns hits first and fetches exact per-chat counts in a
  separate opt-in request (`?counts=1`), so a no-match query no longer runs two
  full scans before the UI can respond. Out-of-order results are still ignored
  by the sequence guard.
- Version metadata bumped to 1.12.0 / versionCode 16.

### Measured results (250k messages, medians of 5 warm runs)
- Participant filter: **171 ms → 0.24 ms**.
- Starred filter: **31 ms → 0.11 ms**.
- Stats aggregation: **39 ms → 18 ms**.
- Open chat (first 200 messages): ~0.7 ms before, ~1.0 ms after (the existing
  `chatId, idx` index already covered this).
- Full-scan search with no matches: **140 ms → 127 ms** (within run-to-run
  variation) — **not meaningfully improved**; FTS/substring indexing remains a
  separate project.
- Cold start, warm start, UI responsiveness and low-memory behavior need a real
  device and are in the manual checklist, not claimed here.

## [1.10.0] — 2026-12-03

A substantial archive-engine update: importing, merging, preserving original
exports and verifying the archive are now first-class, inspectable operations.

### Added
- **Rebuilt import pipeline** — bulk import of multiple TXT/ZIP exports,
  Android/iOS compatibility, multilingual timestamps (Unicode digits, RTL
  marks, localized AM/PM words and English month names), 12/24-hour clocks,
  missing years, ambiguous dates, manual date-format and timezone overrides,
  multiline messages and localized system notices. Unparsed lines are retained
  and reported (bounded to keep large exports usable), never silently dropped.
- **Advanced import preview** — chat name, participants, message and
  attachment counts, first/last dates, storage estimate, detected date
  interpretation, missing attachments, parsing warnings and existing-chat
  matches, with selective import by date, sender and media type plus
  new-chat or merge targets.
- **Intelligent incremental merging** — versioned message fingerprints that
  are stable across export formats and explicit timezone overrides, with
  device-side contact aliases that keep dedup correct across renames. Repeated
  exports are recognized, overlapping ranges detected, attachment hashes
  reported for exact duplicates, and merge conflicts previewed in the
  server-mode choice step. A persisted merge log supports per-merge undo.
  Fixed a bug where duplicates inside one batch were inserted twice on the
  server.
- **Original-export preservation** — optional, unmodified transcript storage
  with SHA-256 checksum, import date, parser version and original filename;
  normalized message data remains separate; unparsed source lines are kept and
  reparsing with newer parsers is available without overwriting the original.
- **Import History Center** — timeline of imports, merges, preserved originals
  and backup verifications with added/duplicate counts, merge results,
  warnings, missing media, checksums, undo and reparse actions.
- **Backup verification and dry-run restore** — structural verification of
  JSON backups (v1/v2/v3) with checksum, issue and warning reporting, a pure
  restore plan preview, selective backup filtering, and verification (including
  an AES-GCM round-trip for encrypted files) recorded before a backup is
  reported as successful.
- **Archive Health Center** — integrity status, missing media, duplicates,
  parse warnings, last import, last verified backup, storage usage and
  confirmed-only repair descriptors.
- **Export hardening** — selective TXT export filters (`?from`, `?to`,
  `?sender`, `?starred`, `?media`), a portable attachment manifest
  (`?format=manifest`), Unicode-safe filenames, `dir="auto"` and a restrictive
  CSP in standalone HTML, and a sandboxed print iframe.
- **Automated archive regression suite** — synthetic Android/iOS, multilingual,
  malformed, overlapping and unicode fixtures with parser, fingerprint, merge,
  backup, health and export tests (`bun run test:archive`).

### Changed
- Version metadata bumped to 1.10.0 / versionCode 15; application ID, signing
  identity, user settings, database schema and previously imported archives
  are unchanged. No new dependency, account or network service was added.

### Known limitations
- History, preserved originals and contact aliases live in browser localStorage
  on this device. They are not part of the JSON backup envelope and are cleared
  when site data is cleared; the original archive files on your disk are never
  modified.
- Merge undo is only offered when the exact added message ids could be captured;
  a failed snapshot read, a very large chat, or a batch import disables Undo
  rather than risking a destructive rollback.
- The conflict/overlap panel is shown in the server-mode merge step; device-mode
  preview keeps the existing conservative estimate. Contact aliases apply to
  device-mode merging; server-mode merging uses the versioned key without an
  alias map.
- Selective export filters and the attachment manifest apply to the TXT and
  manifest export endpoints; HTML/PDF/ZIP exports remain unfiltered.
- Very large imports still have a per-file transaction boundary: cancelling can
  leave messages already saved (the existing behavior), and a multi-file batch
  is not atomic.

## [1.9.2] — 2026-12-03

### Security
- **Fixed an unauthenticated app-lock bypass** — `POST /api/auth/lock
  {"action":"reset"}` disabled the PIN lock without any credential,
  exposing the whole archive on hosted instances. Reset now requires the
  current PIN, a direct local (loopback, no-proxy) connection, or the
  operator-set `WA_LOCK_RESET_TOKEN` header (see docs/SECURITY.md →
  Forgotten PIN recovery). Locality is derived from an unspoofable socket
  address captured at the Node http layer, never from `X-Forwarded-For`.
- **PIN brute-force throttling** — 5 wrong PINs within 15 minutes lock the
  client out for 15 minutes (429 + Retry-After, shared across
  verify/change/disable/reset), keyed on the socket address (or the trusted
  rightmost XFF entry when `WA_TRUST_PROXY=1`).
- **Lock gate fails closed** — `assertAppUnlocked` now denies with 503 when
  the lock state cannot be read (DB error) instead of silently unlocking
  every data route.
- **Secure cookie flag** — the 12-hour unlock cookie gains `Secure` when
  the request arrived over HTTPS.
- **Removed credential-bearing device pairing.** The v1.9 `WAARCHIVER1.<base64>`
  code embedded WebDAV/S3/Google credentials **and** the sync passphrase —
  Base64 is not encryption. Generation and automatic import are gone; legacy
  codes are detected and refused without being decoded, with rotation
  guidance. Replacement: encrypted `.wasync` manual transfer with a SHA-256
  fingerprint. See SECURITY.md → “Retired pairing codes”.
- **Link-preview SSRF hardening** — in addition to private/loopback/metadata
  IP-literal checks, the hostname is now resolved and every address validated
  before each redirect hop; `WA_OFFLINE=1` disables the route entirely.
- **Content Security Policy** added to the server build (no remote scripts,
  no framing, `object-src 'none'`, `wasm-unsafe-eval` for sql.js/ASR).
- **Android backup blocked** — `allowBackup=false` plus explicit cloud-backup
  and device-transfer exclusions for databases, files and preferences.
- **Release signing hardened** — release builds fail when the keystore is
  missing (no debug fallback); CI verifies with `apksigner`, rejects
  debug-signed APKs and can pin the certificate fingerprint.
- **Database safety** — removed `--accept-data-loss`; versioned migrations,
  automatic pre-migration backup, fail-closed baselining.
- Dependency audit: 49 advisories fixed within ranges; `prisma` and
  `@xenova/transformers` moved to build-time dependencies; the critical
  `cross-spawn` advisory is resolved.

### Added
- **Settings → Privacy & Security** — persisted per-feature network controls
  (AI, cloud sync, link previews, update checks, voice-model downloads,
  external media/maps, server transcription), a strict offline switch, lock status, Gemini and
  cloud-sync status, honest app-lock vs encrypted-backup vs encryption-at-rest
  explanations, cached-transcript clearing, “forget cloud credentials”, and a
  typed-confirmation “delete all chats”.
- **`WA_OFFLINE=1`** for self-hosted servers: refuses AI proxying, cloud-sync
  proxying, Google token exchange, link previews and server transcription.
- **Release integrity** — `SHA256SUMS.txt` and a CycloneDX SBOM attached to
  every tagged release; version metadata and monotonic `versionCode` checks.
  A manual `signed_release=true` run builds and verifies the real signed
  APK/AAB with the configured keystore **without creating a release**, so the
  signing identity can be rehearsed safely.
- **Versioned migration baseline** (`prisma/migrations/20261203000000_init`)
  and `bun run db:migrate` / `db:backup`.
- **Weblate community translations** — the 5 UI locales (en, hi, ur, mr, ta; 516
  strings each) are bridge-exported to Weblate-friendly JSON
  (`locales/*.json`) with lossless `bun run i18n:export` /
  `bun run i18n:import` round-trip scripts; key parity stays compile-enforced.
  Translator guide lives in docs/translations.md; the Weblate badge + section
  are in the README.
- Security regression tests for legacy pairing detection, encrypted transfer
  round-trip, wrong passphrase, tampered ciphertext and fingerprinting
  (`bun run test:security`, 71 cases).

### Changed
- **PRIVACY.md rewritten** — the old “no network calls on its own” claim was
  inaccurate; every optional network feature and its destination is now
  documented, alongside the control that disables it.
- Static-export scripts (`build:capacitor`, `build:pages`) restore
  `src/app/api` on failure and invoke Next via Node (fixes silent Windows
  failures and an interrupted build leaving the API routes stashed).
- `bun run build` / `bun run start` are now cross-platform
  (`scripts/copy-standalone.mjs`, `scripts/start-standalone.mjs`) instead of
  relying on POSIX `cp -r`, `NODE_ENV=…` prefixes and `tee`.
- Debug Android builds no longer fail configuration when release signing
  material is absent.

### Fixed
- Cloud pull and manual transfer now share one import path (counts preserved,
  duplicate chats skipped).
- `sync-crypto` works under Bun/Node tests as well as browser/WebView
  (`globalThis.crypto`).

## [1.9.1] — 2026-10-25

### Added
- **Selective restore** — "Choose chats…" next to Pull & restore (and in
  the snapshot history): the backup is pulled + decrypted first, then a
  picker lists its chats (search, select all/none, live summary) and only
  the chosen ones are restored — existing chats merge as before. Full
  restore remains the default path.
- **PDF transcript export** — "PDF document" in the chat export menu
  renders a clean A4 transcript (date separators, sender colors, reply
  quotes, reactions, starred/edited/pinned flags, media placeholders) and
  prints it through the system pipeline — Android print framework ("Save
  as PDF") in the APK, print dialog on desktop. Zero dependencies.
- **One-tap APK download** — the update-available toast gains a "Download
  APK" action that fetches the latest universal APK straight from GitHub
  Releases (silent failure handling, "View release" kept).
- **Voice-note transcription sync** — on-demand whisper transcripts now
  travel inside the encrypted backup: the server producer attaches
  `transcript` fields (from its AppSetting cache), the device producer
  from its localStorage cache; both importers restore them
  cross-transport (server ⇄ device). Absent field = no-op for old
  envelopes. Import results report `transcriptsRestored`.
- **Monthly digest** — new Insights section: pick any month and get a
  recap card (total messages, active days, busiest day, sent-by-you %,
  top emoji, top 3 chatters, fun fact) with its own 1080×1440 shareable
  PNG. Server mode falls back to a lite digest from existing stats.
- **Snapshot file import (offline restore path)** — "From file…" next to
  Pull & restore imports any previously saved encrypted `.wasync` snapshot
  straight from disk with just the sync passphrase — no cloud config needed.
  Completes the loop: cloud snapshot → Save file → share by any channel →
  import here. Incremental delta files are rejected with guidance (their
  chain lives in the cloud).
- **Snapshot comparison viewer** — "Compare" in the snapshot history shows
  what differs between a stored snapshot and the live cloud copy: chat and
  message totals on both sides, chats only in the snapshot, chats added
  since, and the biggest per-chat message deltas — read-only, nothing is
  restored.

### Fixed
- Update-check toast teaser now skips markdown headers/link definitions and
  shows real release-note content.

### Internationalization
- Insights dashboard and Media Hub fully localized: 141 new keys across
  en / hi / ur / mr / ta (KPIs, sections, tabs, toasts, empty states).
- Snapshot file import / compare viewer / selective restore / PDF export /
  update download / monthly digest strings localized — 59 new keys across
  en / hi / ur / mr / ta.

## [1.9.0] — 2026-10-25

### Added
- **Scheduled-message delivery on device (APK)** — pending scheduled
  messages are mirrored to native Android notifications (AlarmManager via
  Capacitor Local Notifications): the reminder fires at deliverAt even when
  the app is closed, tapping it dispatches immediately and opens the chat.
  POST_NOTIFICATIONS / SCHEDULE_EXACT_ALARM / RECEIVE_BOOT_COMPLETED wired
  in the manifest; the in-app 20 s poller stays the web delivery path.
- **One-bundle multi-device transfer (QR / zip pairing)** — "Move to
  another device" in the Cloud sync card packs the provider config + sync
  passphrase into one portable pairing code, shown as a QR (in-app camera
  scanner on Android/Chromium via BarcodeDetector) plus a copy-paste code.
  The receiving device adopts the config and pulls the SAME encrypted
  .wasync bundle — the last roadmap checkbox.
- **Google Drive refresh-token flow** — a real OAuth authorization-code
  exchange replaces paste-a-token on the web build: enter your own Google
  Cloud client id/secret once, hit "Connect Google Drive", consent, and the
  app lands back with a long-lived refresh token. Access tokens rotate
  themselves before every provider call (`ensureFreshGdriveToken`, with the
  same-origin `/api/gdrive-oauth` exchange proxy and a direct-endpoint
  fallback for the APK).
- **S3 multipart uploads** — encrypted envelopes larger than 8 MB stream to
  S3-compatible buckets in 8 MiB parts (CreateMultipartUpload → UploadPart →
  CompleteMultipartUpload, with orphan-part abort on failure), server proxy
  and device direct paths alike; >100 MB backups no longer ride a single PUT.
- **Incremental .wasync pushes** — optional hash-chained snapshot deltas:
  timestamped snapshots upload only chats whose content hash changed since
  the previous snapshot (full snapshot every 5th push; chain files survive
  pruning; restoring any delta walks its parent chain and merges up to a
  self-contained backup automatically).
- **Selective per-chat cloud sync** — "Sync only selected chats" filter so
  envelopes carry just the chats you pick (empty selection = everything).
- **Snapshot picker: save to file** — any cloud snapshot can now be
  downloaded as an encrypted .wasync file (off-site copies, air-gapped
  transfers) in one click, no decryption needed.
- **Round-trip for reactions + reply threads** — the .txt export now
  re-encodes reactions as real-WhatsApp-style `reacted 👍 to "…"` rows and
  replies as `[Replied to Sender: quote]` prefixes; the parser folds them
  back onto the right messages on import (device + server paths, with a
  bounded SQL fallback for quotes of pre-existing rows). The Verify
  round-trip report gained reaction / reply fidelity counters.
- **Insights share card** — one tap renders the dashboard headline numbers
  (messages, chats, media, words, top chatters, busiest days, emoji
  leaderboard, fun facts) as a 1080×1440 PNG; downloads locally or opens
  the native share sheet when available.
- **Folder auto-rules** — define title-regex rules in the folder manager;
  every new import is filed into the matching folder automatically (first
  match wins, case-insensitive, retro-fits existing chats when a rule is
  added).
- **i18n pass** — 28 new string keys for the v1.8/1.9 surfaces (cloud sync,
  transfer, folder rules, snapshots) translated into हिन्दी, اردو, मराठी and
  தமிழ் alongside English.
- **Play badge prep** — README carries a ready-to-uncomment Google Play
  badge and the app gains a `PLAY_LISTING_URL` constant; flip it when the
  Play listing is live.

## [1.8.1] — 2026-10-25

### Added
- **Cloud sync providers: Google Drive & S3** — the storage-adapter layer
  now has three interchangeable providers behind the same test / push /
  pull UI: WebDAV (as before), Google Drive v3 (paste an OAuth access
  token, optional destination folder) and any S3-compatible bucket
  (AWS SigV4 signing — works with AWS, Cloudflare R2, Backblaze B2, Minio).
  The provider only ever stores AES-GCM ciphertext.
- **Auto-push on import/export** — optional "sync automatically after
  every import/export" toggle in the Cloud sync card, so the cloud copy is
  never stale. The sync passphrase is kept device-local only when enabled;
  every background push toasts once when it lands.
- **Multi-file snapshot history** — every push can also store a
  timestamped `wa-archiver-YYYYMMDD-HHMMSS.wasync` snapshot; the oldest
  beyond the keep-count are pruned automatically, and any snapshot can be
  restored from a picker in the Cloud sync card (WebDAV, Drive and S3 all
  support list + delete through the adapter).
- **Message changes panel** — per-chat "Message changes" tool listing
  every local edit and unsend with before / after content and a timestamp
  (the audit trail behind the tombstones). Stored on-device, clearable.
- **Export round-trip self-test** — "Verify round-trip" in the export
  menu rebuilds the chat's .txt and re-parses it through the standard
  WhatsApp parser, then reports type-fidelity (e.g. location → location,
  contact → contact, deleted → deleted) with a per-type breakdown and an
  honest list of known losses.
- **New launcher shortcuts** — long-press the app icon to jump straight
  to the Media hub or Saved Messages (alongside Search, Import and
  Insights).
- **CI release notes** — versioned releases now append a "Full changelog"
  compare link (`vPrev…vNew`) under the CHANGELOG section, and the README
  carries a build-status badge.

### Changed
- **Device-mode .txt export reaches full parity** — a new
  `DataClient.getChatTranscript()` merges pending scheduled sends into the
  transcript (their delivery time becomes the message time, flagged
  "[Scheduled for …]"), so the APK's per-chat and multi-chat .txt exports
  are byte-compatible with the server route's output (scheduled rows were
  previously web-only).

## [1.8.0] — 2026-10-24

### Added
- **Encrypted backups** — optional passphrase on JSON backups. Downloads are
  sealed with AES-GCM-256 (PBKDF2-SHA256, 310k iterations, random salt+IV)
  entirely in the browser via WebCrypto; the passphrase never leaves the
  device. Restoring an encrypted file asks for the passphrase and rejects
  wrong ones without touching the database.
- **Smart collections** — three auto-computed, read-only chat folders:
  🖼️ Media (chats with media), ⏱️ Active this week, 📊 Biggest (top 5 by
  volume). No setup; they update live with the chat list.
- **Per-chat themes** — pick any of the 17 themes for a single chat from the
  Customize (wallpaper) popover. While that chat is open the whole look
  recolors; switching away snaps back to the app theme. Reset any time.

### Changed
- `mediaCount` now counts every media-typed message, even when the file
  wasn't included in the export ("not in export" tiles) — the Media smart
  collection and chat badges reflect what the chat actually contains.
- Chat tools → "Media gallery" opens the global Media Hub (shared albums +
  date-range filter) pre-filtered to the current chat.

### Fixed
- `/api/media-index` skipped media-typed messages without a stored file, so
  demo/synthetic media never appeared in the global Media Hub.

## [1.7.0] — 2026-10-23

### Added
- **Play Store App Bundle (.aab)** — tag releases now also build a signed
  `bundleRelease` artifact (`WA-Archiver-<tag>-release.aab`), ready to
  upload to Google Play. Play does the per-device splitting (ABI, density,
  language) itself, so Play installs download only what they need.
- **Auto-update checker** — the app reads the GitHub Releases API (at most
  once a day, localStorage-throttled) and shows a one-time
  "new version available" toast with a link to the release page whenever a
  strictly newer version is published. Silent on every failure path —
  offline APKs never nag.
- **Device-mode CSV & JSON chat export** — the per-chat `.csv` /
  `.json` exports now also work fully offline in the APK: in device
  transport the file is built client-side from the on-device database with
  the exact same spreadsheet schema as the server route
  (`idx, timestamp_iso, timestamp_local, sender, type, body, media_name,
  starred, edited, forwarded, pinned, reactions_summary`).
- **Starred-messages CSV export** — third button in the starred dialog,
  same columns as the chat CSV so starred rows and full-chat exports can
  live in one spreadsheet.

### Changed
- **On-demand voice transcription (~19 MB off the APK)** — the two ONNX
  Runtime WASM binaries are no longer bundled; `public/whisper/` now ships
  only the transformers.js bootstrap (~0.9 MB) plus a manifest, and the
  runtime fetches the matching binaries from jsDelivr on first use
  (cached by the browser Cache API, so transcription still works offline
  after the first run). Set `WHISPER_LOCAL_WASM=1` to restore the
  fully-bundled offline-out-of-the-box build. The ASR *model* (~45 MB)
  was already on-demand and is unchanged.
- **Media Hub: date-range filter** — from/to date pickers in the toolbar
  narrow the index to a period; a one-tap clear button resets it.

### Added (Media Hub)
- **Shared albums view** — new view toggle (layers icon) re-groups the
  filtered media into "albums": bursts of media shared in one conversation
  split on 45-minute gaps, with cover thumbnail, chat name, date range and
  item count; opening an album shows the same tile grid with multi-select,
  ZIP export and the lightbox.

## [1.6.0] — 2026-10-23

### Added
- **Year-in-review share cards** — the per-chat rewind dialog now exports a
  story-sized 1080×1350 PNG card: message count hero, busiest day, top
  month, longest streak, loudest voice, signature emoji and words typed —
  rendered fully on-device with the same teal-gradient look as the dialog.
- **Starred-messages export** — the starred dialog gains one-tap
  `.txt` and `.json` exports (timestamped, sender-attributed,
  filename slugged to the chat).
- **Three new languages — उर्दू (Urdu), मराठी (Marathi), தமிழ் (Tamil)** —
  the i18n layer now covers 5 languages × 277 strings with compile-time
  key parity. Urdu flips the whole interface RTL automatically.
- **Per-ABI APK builds** — releases now ship slim `arm64-v8a`,
  `armeabi-v7a` and `x86_64` APKs alongside the universal one;
  pick the arm64 APK on any modern phone.

### Changed
- **APK size audit** — removed the two never-used threaded ONNX Runtime
  WASM variants (the app is not cross-origin isolated and pins
  `numThreads=1`): whisper assets shrink 38 MB → 20 MB before
  compression, cutting the universal APK download.
  `WHISPER_ALL_VARIANTS=1` restores them for special builds.
- Version drift fix: the in-app version now tracks package.json/gradle
  (1.6.0) — the About dialog no longer lags a release behind.

## [1.5.1] — 2026-10-23

### Fixed
- **Server & device JSON backups keep reply relationships** — backup export
  now includes `replyToId` and restore writes it back (both the server
  SQLite transport and the on-device OPFS transport; backup format version
  bumped to 2, v1 files still restore). Reported with a full reproduction
  in issue #4 — thank you, @aichance!
- **PDF / HTML exports render Devanagari everywhere** — chats containing
  Hindi/Marathi/Nepali text embed a 45 KB subset of Noto Sans Devanagari
  (OFL 1.1) directly in the exported file, so print-to-PDF no longer shows
  tofu boxes on machines without Hindi fonts. Latin-only exports are
  unchanged and stay lightweight.

### Added
- **Word cloud PNG export** — one tap in the word-cloud dialog re-renders
  the ranked cloud to a 2160px canvas (title, word-count subtitle, footer)
  and downloads it — fully on-device.
- **Android launcher shortcuts** — long-press the app icon for Import
  chats, Search messages and Insights (localized labels in English and
  हिन्दी; Android 7.1+, older versions simply don't show them).
- **EXIF capture dates in the photo viewer** — when a photo's embedded
  DateTimeOriginal differs from the send time, the Lightbox shows a
  "Captured" pill (e.g. an old photo re-shared years later). Reads only
  the first 128 KB of the file; never network-heavy, never blocking.
- **हिन्दी copy pass** — smoother, more natural phrasing across chat rows,
  import progress and display settings; the word-cloud dialog is now fully
  translated (it previously had hardcoded English).
- versionCode 7.

## [1.5.0] — 2026-10-22

### Added — The power pack (18 upgrades)
- **Bulk chat actions** — multi-select chats from the sidebar (menu, hover action or long-press): delete, favorite, pin, move to folder and combined .txt export with per-chat headers.
- **Import merge & dedup** — re-importing an updated export offers "Merge into existing chat": title/source-file matching, per-message fingerprint dedup, and an honest "N new, M duplicates skipped" report (device and server transports).
- **Web Worker parser** — export parsing + zip text extraction moved off the main thread; large imports no longer freeze the UI. Automatic main-thread fallback.
- **Real voice waveforms** — voice notes decode actual audio peaks (48 buckets, LRU-cached) with the classic pseudo bars as fallback; seek/keyboard behavior unchanged.
- **PWA offline fallback** — branded offline page + service-worker navigation fallback (network-first; cache bumped to v3).
- **Android open/share intents** — the APK registers for .txt/.zip VIEW, SEND and SEND_MULTIPLE; files route into the import flow via a new JS bridge.
- **Theme studio** — visual preview cards for all 17 themes, "save current look" custom presets (theme + accent + bubble + density + wallpaper) with apply/delete, synced through personal-data transfer.
- **i18n groundwork** — locale framework with English + हिन्दी (61 keys), language picker in Settings, lang attribute sync; more surfaces migrate incrementally.
- **Fastest repliers** — new Insights panel: median reply time per person (6h window, ≥3 samples) plus your own median.
- **Landing page** — "Export from WhatsApp in 60 seconds" guide + 7-question FAQ.
- **Full reactions grid** — the long-press popup offers all 12 reactions in a 4×3 grid with a proper focus trap.
- **Videos tab** in the per-chat media gallery, with duration badges.
- **New shortcuts** — `m` opens the media hub, `Ctrl/⌘+Shift+F` searches across all chats; shortcut dialog updated.
- **Release automation** — tag builds extract the matching CHANGELOG section into the GitHub release body.
- **Accessibility** — long-press sheet focus trap, real version labels, checkbox roles in select mode, spoken-form aria labels on new panels.
- versionCode 6.

## [1.4.0] — 2026-10-19

### Changed — Name restored to WA Archiver
- **Renamed back to WA Archiver** to match the repository
  (`Avithegod2010/WA-archiver`) after the brief v1.3.0 detour as
  "Chat Archiver". Name-safety check: names are not copyrightable (no
  copyright issue), the "WA" abbreviation keeps the WhatsApp trademark out
  of the app name, and the original neon-bubble icon stays — it contains no
  WhatsApp logo elements (the usual F-Droid takedown trigger).
- **New application ID:** `io.github.avithegod2010.waarchiver`
  (was `io.github.avithegod2010.chatarchiver`). ⚠️ Side-loads as a new
  app — uninstall "Chat Archiver" first. PWA installs are unaffected
  (same origin; the name updates in place).
- GitHub release v1.3.0 re-titled "WA Archiver v1.3.0" and its APK asset
  renamed for consistency; v1.3.0 notes above kept as history.
- versionCode 5.

## [1.3.0] — 2026-10-19

### Changed — Rebrand
- **Renamed to Chat Archiver** (formerly WhatsApp Viewer). The "WhatsApp"
  trademark stays out of the app name and package ID ahead of store
  submissions (IzzyOnDroid / F-Droid); descriptions keep descriptive
  "exported WhatsApp chats" wording.
- **New application ID:** `io.github.avithegod2010.chatarchiver`
  (was `com.whatsappviewer.app`). ⚠️ Updating installs side-loads as a
  new app — uninstall the old one first.
- **New app icon** — dark carbon tile with neon chat bubble; new adaptive
  launcher icons, round icons and splash screens; refreshed PWA icons and
  favicon.
- versionCode 4.

## [1.2.0] — 2026-10-17

### Added — Data portability
- **Personal data export/import** — Settings ▸ Personal data: one file
  carries your themes, accent, bubble style, density, clock, text size,
  font, wallpapers (including per-chat photos), bookmarks, folders,
  favorites and read-state to another device. Chats ride with the full
  backup; app-lock PIN and AI keys never leave the device.
- Inline confirmation with export stats before anything is applied.

### Added — First-run & PWA
- Fresh installs get a welcome with **Try demo chats** and **Import a
  file** CTAs plus trust chips; returning users keep the quiet hint.
- Browser/PWA chrome color now **follows the active theme and accent**
  (dynamic theme-color, incl. system-scheme flips in Auto mode).
- Custom accent no longer flashes on reload (pre-paint boot script).
- User guide: docs/user-guide.md (export steps, migration, troubleshooting).

### Fixed
- Removed a stale unreferenced manifest.json that could confuse PWA audits.

## [1.1.0] — 2026-10-17

### Added — Personalization
- **17 app themes** (WhatsApp, Telegram, Sunset, Violet, Rose, Ocean, Graphite,
  Midnight, Espresso, Terracotta, Wine, Forest, Amber, Citrus, Lavender,
  Cyber, Mono) — each with matched light & dark palettes that recolor the
  header, bubbles, buttons and charts.
- **Bubble styles** — Classic / Round / Sharp corner shapes, live-previewed,
  with tails still squaring their corner at any radius.
- **Bubble density** — Cozy / Compact spacing for more or less breathing room.
- **Clock format** — Auto (follow device) / 12-hour / 24-hour, unified across
  bubbles, chat list, galleries, search and reading mode.
- **Extra-large reading text size** alongside the existing scale.
- **Wallpaper studio** — solid colors, 12 color-agnostic patterns, designed
  gradient presets, photo upload with dim / blur / contrast / brightness /
  saturation tuning; per-chat overrides over an app-wide default.

### Added — Exploration & memory
- **Year in Review rewind** — a wrapped-style per-chat recap: busiest day,
  most active month, longest streak, signature emoji, top words, and the
  loudest voice in group chats, per year or all time.
- **Date-range explorer** — pick a single day or a range on the heat-dot
  activity calendar and filter the conversation to exactly those days, with a
  live message count.
- **Bookmarks** — name any message as a clickable shortcut (per chat,
  device-local) from the context menu, hover actions or long-press sheet.
- **Heat-dot activity calendar** — every day cell in jump-to-date shows
  message volume at a glance, with a Today shortcut.

### Improved
- Header and sidebars decluttered — every secondary action lives in grouped
  menus (Modes / Browse / Tools / Customize) with a command palette
  (`Ctrl+K`).
- Timestamps, media badges and search results share one clock format.
- Onboarding guide rewritten as an interactive, animated tour with live
  buttons.

## [1.0.1] — 2026-10

### Fixed
- Signed release APK pipeline hardening and rolling `latest` pre-release
  rebuilds on every push to `main`.

## [1.0.0] — 2026-10

### Added
- Local-first chat viewer: import WhatsApp `.zip` / `.txt` exports (multiple
  at once) into an on-device SQLite database — nothing leaves your machine.
- Authentic reading experience — bubbles, replies, reactions, starred
  messages, unread divider, day separators, timeline scrubber.
- Media — photos, videos, documents, locations, contact cards; lightbox,
  gallery grid and media ZIP export; voice notes with waveform player,
  floating mini-player and offline on-device transcription (Whisper).
- Finding — global search (`Ctrl+K`), per-chat filters (date / starred /
  regex), jump-to-date, word cloud.
- Understanding — cross-chat insights dashboard, per-chat stats, storage
  breakdown, "On this day" memories.
- Messaging extras — send messages, photos, audio, docs & polls, scheduled
  messages, simulated replies in demo chats.
- AI toolbox (optional, your own Gemini key) — translate, explain slang,
  ask-the-chat, TL;DR, AI wallpapers; plus on-device text-to-speech.
- Privacy — server-verified PIN app lock; PWA install; dark & light mode;
  text size and font settings; export to `.txt` / `.zip` / standalone
  offline `.html`; full JSON backup & restore.
- Android APK (offline, standalone) built by GitHub Actions; signed APKs on
  `v*` tags.

[1.2.0]: https://github.com/Avithegod2010/WA-archiver/releases/tag/v1.2.0
[1.1.0]: https://github.com/Avithegod2010/WA-archiver/releases/tag/v1.1.0
[1.0.1]: https://github.com/Avithegod2010/WA-archiver/releases/tag/v1.0.1
[1.0.0]: https://github.com/Avithegod2010/WA-archiver/releases/tag/v1.0
