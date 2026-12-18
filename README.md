<div align="center">

<h1>WA Archiver</h1>

<p><strong>Open exported WhatsApp chats, play voice notes and explore chat stats on your device.</strong></p>

<p><strong><a href="https://avithegod2010.github.io/WA-archiver/app/">💬 Try demo chats</a></strong> · <a href="https://github.com/Avithegod2010/WA-archiver/releases/latest">⬇️ Download Android APK</a> · <a href="docs/user-guide.md">📖 User guide</a></p>

</div>

## 💬 Inside a demo chat

<p align="center">
  <a href="https://avithegod2010.github.io/WA-archiver/app/"><img src="chat-view-light-detail.png" width="400" alt="Cropped light-mode demo conversation with messages and a media card" /></a>
</p>

<details>
<summary>Project illustration</summary>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="readme-hero.png" />
  <img src="readme-hero.gif" width="820" alt="An illustrated conversation bubble beside an archive box" />
</picture>

</details>

<p align="center"><sub>Open the web app and choose <strong>Try demo chats</strong> to explore sample messages.</sub></p>

## 🤔 What is this?

- 📥 **You export** — In WhatsApp, open a chat → `⋮ → More → Export chat → with media`. You get a `.zip` (or `.txt`).
- 💬 **You drop it in** — WA Archiver reads the export and shows it in a familiar, polished chat interface: bubbles, replies, reactions, photos, voice notes, documents, locations.
- 🔒 **It stays yours** — Everything is stored in a local SQLite database on your own device. No server, no login, no telemetry. Optional AI features send selected input to your chosen provider only when you use them.

> 💡 **No export at hand?** Click **Try demo chats** on first launch and explore a
> fully-populated app in one second — no import needed.

## 🆕 What's new in 1.14.0

- **Private vaults** — organize archives into named logical partitions. They
  are not encryption and not a security boundary; see the security model.
- **Any-provider AI keys** — Gemini, OpenAI, Anthropic or OpenRouter, stored
  locally and sent directly to your chosen provider.
- **Export redaction** — preview and download a sanitized copy without
  changing originals.
- **Updater and support fixes** — verified downloads, repeatable checks, and a
  top-bar **Community & Support** button (`https://t.me/avithegod_github`).
- **UI polish** — centred app icon, status-bar spacing and haptics.

Previous release (1.13.0) — media intelligence:

## 🆕 What's new in 1.13.0

- **Media intelligence** — unified attachment categories, local tags/notes,
  favorites and collections.
- **Optional offline OCR** — find text inside screenshots and scanned pages,
  with disclosed model sizes, local caching and no image uploads.
- **Safer documents and better transcripts** — script-free previews, blocked
  active content, and corrections to locally generated voice transcripts.
- **Unified local search** across messages, filenames, OCR/document text,
  transcripts, tags/notes and links, plus content-hash duplicate detection.

Previous release (1.12.0) — performance & community:

## 🆕 What's new in 1.12.0

- **Measured performance work** — reproducible synthetic benchmarks at 1k /
  10k / 50k / 100k / 250k messages, additive database indexes, progressive
  global search and opt-in exact counts. Baseline and after results are in
  [docs/performance-baseline.md](docs/performance-baseline.md) and
  [docs/performance-after-indexes.md](docs/performance-after-indexes.md).
- **Community & Support** — one place for the Telegram community, bug reports,
  feature requests, source, release notes and sharing.
- **In-app updater** — check GitHub Releases, read notes, download an APK with
  progress, verify its published SHA-256 checksum, then install yourself.
  Updates are never installed silently and the checker respects the Privacy &
  Security switch.

Previous release (1.10.0) — archive engine:

## 🆕 What's new in 1.10.0

Released **2026-12-03** — the archive engine update:

- **Import without guesswork** — bulk `.txt`/`.zip` imports, multilingual
  timestamps and localized system messages, manual date-format/timezone
  overrides, better attachment matching, and clear warnings for damaged,
  incomplete or password-protected archives.
- **Preview before you commit** — participants, counts, date range, storage
  estimate, detected date interpretation, missing media, warnings and possible
  existing chats; select by date, sender or media type.
- **Incremental merging** — repeated monthly exports add only genuinely new
  messages. Alias-aware dedup, attachment hashes, conflict previews, a merge
  log and per-merge undo.
- **Preserve originals** — keep each export byte-for-byte with a checksum and
  parser version, retain unparsed lines, and reparse later with improved
  parsers.
- **Import History Center & Archive Health Center** — timeline and recovery
  actions in one place; integrity, media, duplicates, storage and repair
  status in another.
- **Backups you can trust** — verification before success is reported, a
  read-only restore dry run and selective backup filtering.

Previous release (1.9.2) — security and privacy:

- **Settings → Privacy & Security** — check lock status, switch off any optional
  network feature (AI, cloud sync, link previews, updates, voice-model downloads,
  external media/maps), or use one strict offline switch.
- **Encrypted manual transfer** — "Create encrypted transfer file" replaces the
  old pairing codes, which are now refused. If you used a v1.9.0/1.9.1 pairing
  code, rotate the credentials it contained.
- **Release verification** — tagged releases include `SHA256SUMS.txt` and a
  CycloneDX SBOM; release APKs are signed with no debug fallback.

No telemetry; optional network features can be disabled in Privacy & Security.

## 📸 Screenshots

| | |
|---|---|
| ![Chat list](docs/screenshots/01-chat-list.png) | ![Chat list in dark mode](docs/screenshots/06-chat-list-dark.png) |
| ![Insights](docs/screenshots/03-insights.png) | ![Dark mode](docs/screenshots/04-chat-view-dark.png) |

*Chat lists in light and dark themes · cross-chat Insights · a conversation in dark mode.*

> 📖 **Step-by-step help** — exporting from WhatsApp (Android/iOS), importing,
> troubleshooting and device migration live in the [User guide](docs/user-guide.md).

---

## ✨ Features

| | Category | Highlights |
|---|---|---|
| 💬 | **Reading** | Authentic chat UI · day separators · replies · reactions · starred messages · unread divider |
| 🖼️ | **Media** | Photos, videos, documents, locations, contact cards · lightbox viewer · media gallery grid · media ZIP export |
| 🎙️ | **Voice notes** | Waveform player · speed control · floating mini-player across chats · **on-device transcription** (offline Whisper) |
| 🔍 | **Finding** | Global search (`Ctrl+K`) · per-chat search with date/starred/regex filters · **heat-dot activity calendar & date-range explorer** · **bookmarks** · word cloud |
| 📊 | **Understanding** | Cross-chat Insights dashboard · per-chat stats · **Year in Review rewind** · storage breakdown · "On this day" memories |
| ✍️ | **Messaging** | Send messages, photos, audio, docs & polls · scheduled messages · simulated replies in demo chats |
| 🤖 | **AI toolbox** | Translate · explain slang & context · ask AI about the chat · chat TL;DR · AI-generated wallpapers |
| 🔐 | **Privacy** | **PIN App Lock** (4–8 digits) · local SQLite storage · no telemetry · per-feature network switches + strict offline in Privacy & Security |
| 📦 | **Getting data out** | Export to `.txt` / `.zip` / standalone offline `.html` · full JSON backup · print |
| 📱 | **Experience** | Installable PWA · **17 themes with matched light/dark palettes** · bubble styles & density · wallpapers studio · text size & font settings · keyboard shortcuts |

<details>
<summary><b>🗒️ The full feature list</b> (click to expand)</summary>

- Import one or many exports (`.zip` with media, or `.txt`) — with advanced preview before import
- Import History Center, preserved original exports, per-merge undo and Archive Health Center
- Verified backups with a read-only restore dry run and selective export filters
- Telegram-style floating mini-player that keeps audio playing across chats
- Unread badge + unread divider with "jump to first unread"
- Timeline scrubber and jump-to-date popover
- Chat folders, pins, archive and swipe actions
- One-second hover quick-actions: reply, react, forward, star, copy
- Long-press a message → **Speak** (text-to-speech), translate, explain
- Scheduled messages — compose now, deliver later
- Simulated replies in demo chats (AI or offline personas)
- Message editing safety, message deletion, forward with multi-select
- Word cloud per chat, cross-chat Insights dashboard
- "On this day" memories
- Backup reminders (gentle nudges, no nagging)
- Data & storage dashboard — see exactly what each chat uses
- Custom chat wallpapers (built-in gradients or AI-generated)
- Adjustable text size and font family
- Keyboard shortcuts + printable shortcut sheet

</details>

---

## 🌐 Use it without installing anything

The full app runs in your browser, free, thanks to GitHub Pages:

**[avithegod2010.github.io/WA-archiver/app](https://avithegod2010.github.io/WA-archiver/app/)**

Same local-first behavior as the APK — your chats live in your browser's
own storage and never touch a server. Installable as a PWA (share-target
included), or self-host it: see **[docs/hosting.md](docs/hosting.md)**
(GitHub Pages · Vercel · any static host). Store-submission status
(IzzyOnDroid ✅ / F-Droid roadmap) lives in
**[docs/launch-checklist.md](docs/launch-checklist.md)**.

## 🚀 Quick start

**Prerequisites:** [Node.js 20+](https://nodejs.org) and [Bun](https://bun.sh)
(npm/pnpm work too — the scripts are runner-agnostic).

```bash
# 1. Clone & install
git clone https://github.com/Avithegod2010/WA-archiver.git WA-archiver
cd wa-archiver
bun install

# 2. Create your env file
cp .env.example .env

# 3. Create the database
bun run db:push

# 4. Start the app
bun run dev
```

Open **http://localhost:3000** → click **Try demo chats** to explore instantly.
To use your own chats, export them from WhatsApp (`⋮ → More → Export chat → with media`)
and drop the `.zip` into the import panel.

> ⚡ **Don't want to run a server?** Grab the [Android APK](#-android-app-offline-apk) —
> the entire app ships inside it and works fully offline.

---

## 📱 Android app (offline APK)

The whole app — UI, on-device SQLite, search, stats, lock, backups — is bundled
into a single installable APK. **Core use needs no internet**: import, reading,
search, stats, export and on-device transcription work in airplane mode.
Optional network features (AI, cloud sync, link previews, update checks,
voice-model download) can be switched off in Settings → Privacy & Security.

**📥 Download:** Go to the [**Releases**](https://github.com/Avithegod2010/WA-archiver/releases) page →

| Release | What you get |
|---|---|
| **Versioned** (e.g. `v1.0.1`) | Stable build for that release, APK attached as an asset |
| **`latest`** (rolling pre-release) | Auto-built APK from the newest `main` commit, refreshed on every push |

Then on your phone: open the APK → allow *"install from unknown sources"* when
prompted → done. Voice-note transcription runs on the phone itself (on-device
Whisper, one-time ~45 MB model download in Settings → AI) — it works in
airplane mode.

<details>
<summary><b>Building it yourself</b></summary>

```bash
bun run build:capacitor   # static-exports the app into capacitor-web/
bunx cap sync android     # copies web assets + config into the Android shell
cd android && ./gradlew assembleDebug
# → android/app/build/outputs/apk/debug/app-debug.apk
```

CI does the same thing automatically — see
[`.github/workflows/android-apk.yml`](.github/workflows/android-apk.yml).

</details>

---

## 🧠 AI features (optional)

The AI toolbox is **bring-your-own-key**. In *Settings → AI*, choose
Google Gemini, OpenAI, Anthropic, or OpenRouter and add your own key. When
you use an AI action, its selected message text or other input, prompt, and API
key are sent to the selected provider. No key? Everything else keeps working.

| Tool | What it does |
|---|---|
| Translate | Any message, any language |
| Explain | Slang, context, tone — handy for old chats |
| Ask AI | Chat-grounded Q&A ("where did we decide on X?") |
| Summarize | TL;DR of long chats |
| Wallpapers | Generate a custom chat wallpaper |

---

## 🔒 Privacy model

- Chats, media and settings live in a local SQLite database (`db/` on server
  installs, OPFS-persisted SQLite on the Android app).
- **No telemetry, analytics, ads or tracking.** A few optional features do
  reach the network: the daily GitHub Releases update check, link previews via
  your self-hosted server, AI with your own provider key, encrypted cloud
  backups, the one-time ~45 MB voice-model download, favicons/maps, and
  self-hosted transcription. Link previews, external media/maps, and server
  transcription start off unless you previously enabled them. Every feature
  can be disabled in Settings → Privacy & Security, including a strict
  offline switch; self-hosted servers can set `WA_OFFLINE=1`.
- App Lock is a 4–8 digit PIN verified server-side (your machine) with an
  httpOnly cookie session (Secure flag on HTTPS). PIN guessing is throttled
  (5 wrong attempts → 15-minute lockout), and a network client cannot reset
  your lock — recovery needs the current PIN, server-local access, or the
  operator's `WA_LOCK_RESET_TOKEN`.
- **App lock ≠ encrypted backup ≠ encryption at rest.** Encrypted backups and
  transfer files use a passphrase you choose (PBKDF2-SHA256 + AES-GCM-256);
  the passphrase is never stored in the file. Legacy v1.9 pairing codes are
  refused — rotate credentials if you used one.
- Security policy: see [docs/SECURITY.md](docs/SECURITY.md) and
  [docs/offline-architecture.md](docs/offline-architecture.md) for the design decisions.

---

## 🧱 Tech stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router) + TypeScript |
| UI | Tailwind CSS 4 + shadcn/ui (New York) + Lucide icons |
| Database | Prisma ORM + SQLite (server) · SQLite WASM/OPFS (device) |
| Android | Capacitor shell, Gradle debug builds via GitHub Actions |
| AI | Gemini (user key) — translate, explain, ask, summarize, TTS, ASR, wallpapers |

---

## 🌿 Branches

| Branch | Purpose |
|---|---|
| `main` | Release line — stable, tagged releases, APK builds |
| `stable` | Mirror of the latest release for pinning |
| `beta` | Active development — may be bumpy |

---

## 🗺️ Roadmap

- [x] ~~Personalization: 17 themes, bubble styles, wallpapers~~ *(v1.1)*
- [x] ~~Year in Review, date-range explorer, bookmarks~~ *(v1.1)*
- [x] ~~Custom accent color & appearance (auto/light/dark)~~ *(v1.1)*
- [x] ~~Media Hub: search, favorites, date-range filter, shared albums~~ *(v1.7)*
- [x] ~~Multi-language UI (i18n): English, हिन्दी, اردو, मराठी, தமிழ்~~ *(v1.6)*
- [x] ~~CSV export for chats & starred messages~~ *(v1.7)*
- [x] ~~Play Store App Bundle (.aab) + per-ABI APKs + in-app update checker~~ *(v1.7)*
- [x] ~~Year-in-review share cards (PNG)~~ *(v1.6)*
- [x] ~~Encrypted backups — optional passphrase (AES-GCM) on JSON backups~~ *(v1.8)*
- [x] ~~Smart collections: Media / Active this week / Biggest~~ *(v1.8)*
- [x] ~~Per-chat themes (17 themes, scoped to one chat)~~ *(v1.8)*
- [x] ~~Message editing / unsend with "edited" tags~~ *(v1.8)*
- [x] ~~Export round-trip: location, contact, poll, deleted + scheduled sends~~ *(v1.8.1)*
- [x] ~~Cloud-ready persistence: WebDAV / Google Drive / S3 sync, auto-push, snapshot history (all E2EE)~~ *(v1.8–1.8.1)*
- [x] ~~Privacy & Security center, encrypted manual transfer, release verification~~ *(v1.9.2)*
- [ ] One-bundle multi-device transfer

---

## ❓ FAQ

**Is my data uploaded anywhere?**
Device-mode imports stay on that device; server-mode imports go to your own
self-hosted server. There is no telemetry. Optional actions can send selected
input to your AI provider, encrypted backups to your cloud provider, or shared
URLs to your own server for link previews. See [the privacy policy](PRIVACY.md)
for what each control sends and where it goes.

**Do I need a Gemini API key?**
No — it's optional. Without a key, everything except the AI toolbox works fully
offline.

**Is this affiliated with WhatsApp or Meta?**
**No.** WA Archiver is an independent, open-source tool that reads export
files produced by WhatsApp. It is not endorsed by, affiliated with, or connected
to WhatsApp LLC or Meta Platforms in any way. *WhatsApp* is a trademark of its
respective owner.

**Are the APK builds signed?**
Yes — every `v*` tag triggers a signed release APK in GitHub Actions
(see [Releases](https://github.com/Avithegod2010/WA-archiver/releases));
pushes to `main` publish a rolling pre-release build. Release builds fail
without the signing keystore, CI rejects debug-signed APKs, and tagged
releases include `SHA256SUMS.txt` and a CycloneDX SBOM — verify the checksum
before installing.

**Does it work on iPhone?**
Not as an app — iOS doesn't allow sideloading APKs. The PWA runs in any mobile
browser, though, and the full Android APK works on any Android 8+ phone.

---

## 🤝 Contributing

Issues and PRs are welcome! For big changes, open an issue first so we can align
on direction. Feature ideas live in the issue tracker.

## 🌍 Translations

The UI ships in English, हिन्दी, اردو, मराठी and தமிழ். Community
translations are managed on **[Weblate](https://hosted.weblate.org/engage/wa-archiver/)** —
translate in the browser, no code needed. See
**[docs/translations.md](docs/translations.md)** for the full workflow.

[![Release](https://img.shields.io/github/v/release/Avithegod2010/WA-archiver?color=00A884&label=release&logo=github)](https://github.com/Avithegod2010/WA-archiver/releases/latest)
[![Build APK](https://github.com/Avithegod2010/WA-archiver/actions/workflows/android-apk.yml/badge.svg)](https://github.com/Avithegod2010/WA-archiver/actions/workflows/android-apk.yml)
[![Translations](https://img.shields.io/badge/translations-Weblate-2ECCAA.svg?logo=weblate)](https://hosted.weblate.org/engage/wa-archiver/)

## 📄 License

[MIT](LICENSE) — free to use, modify and share.
