# Launch checklist — app stores & distribution

Store-readiness notes below are from **v1.2.0** (`WhatsApp-Viewer-v1.2.0-release.apk`,
23.1 MB, versionCode 3); the submission mechanics still apply. For the current
release, start with the v1.10.0 checks immediately below. Re-run this file after
every release.

---

## Required before the next stable Android release

- [ ] Independently verify the existing distribution APK certificate fingerprint
  with `apksigner verify --print-certs` against a known-good prior stable APK.
  Verify the upload certificate separately against the registered upload
  certificate or a trusted previous AAB. The app's distribution signer and
  Google Play's app-signing key are not interchangeable with its upload key.
- [ ] Set **Actions repository variables** `EXPECTED_APK_CERT_SHA256` and
  `EXPECTED_AAB_CERT_SHA256` to those public SHA-256 certificate fingerprints.
  These are pins, not passwords or private keys; keep the existing signing
  secrets unchanged. Both pins are required even when the same trusted
  certificate serves both purposes.
- [ ] Rehearse the signed build with `signed_release=true` from the candidate
  branch. Check all four APKs, AAB, checksums, SBOM, signer report, and redacted
  pre-publication artifact scan. A rehearsal creates no public release.
- [ ] Test the candidate on a spare device or isolated profile with the
  [synthetic Android checklist](manual-release-checklist.md#3-real-device-sanity-test).
  The generated build alone is not an installed-device test.
- [ ] Preview the Pages output before merging. A push or merge to `main`
  still deploys the public web app **and** replaces the rolling debug
  prerelease. That rollout is distinct from a stable Android tag.
- [ ] Only after approval, publish a new version and tag. The workflow uploads
  stable files to a draft, verifies the uploaded bytes, then publishes.
  Identical public assets on a rerun are left untouched; different or missing
  assets are not replaced or added. Publish a new version for corrected bytes.

## Roadmap state

Message editing/unsend, supported record classification and round-trip checks,
and opt-in cloud persistence already exist. A message backup or encrypted sync
can preserve metadata without preserving its attachment bytes. Keep integrity,
interrupted restore, attachment recovery, and real-device validation on the
roadmap until separately verified. Do not count the older server reply-backup
fix as validation of the Android/browser TXT download.

## v1.14.0 release checks (versionCode 18, prepared 2026-12-03)

- [ ] Version metadata consistent (1.14.0 / 18) across package.json,
      `src/lib/version.ts`, gradle, CHANGELOG, website, README, Fastlane `18.txt`.
- [ ] Vault UI states clearly that vaults are logical partitions, not
      encryption or a security boundary.
- [ ] No biometric/SQLCipher/production-ready encryption claims in copy.
- [ ] KDF downgrade tests pass; production Prisma query logging disabled.
- [ ] Updater verified against a real release with `SHA256SUMS.txt`; repeat
      check works; insecure-context message shown on plain HTTP.
- [ ] Telegram link verified: `https://t.me/avithegod_github`.
- [ ] Launcher icon centred on Android 8/10/13 and PWA; status-bar icons do not
      overlap the app bar.
- [ ] Full regression gate: `bun run test:all` (271 tests), tsc, lint, static
      and standalone builds, Android debug build.

## v1.13.0 release checks (versionCode 17, prepared 2026-12-03)

- [ ] Version metadata consistent (1.13.0 / 17) in package.json, version.ts,
      gradle, CHANGELOG, website, README and Fastlane `changelogs/17.txt`.
- [ ] OCR model disclosure matches `docs/v1.13.0-ocr-research.md`; downloads
      respect the model-download privacy switch and work offline when cached.
- [ ] No image, transcript or document text is sent to any external service by
      default; verify with network logging in strict offline mode.
- [ ] Media metadata export contains no message text, filenames or personal
      data; duplicate cleanup requires confirmation and never deletes originals.
- [ ] All regression suites pass: `bun run test:all`, tsc, lint, static and
      standalone builds, Android debug build.

## v1.12.0 release checks (versionCode 16, prepared 2026-12-03)

- [ ] Version metadata consistent: `package.json`, `src/lib/version.ts`,
      `android/app/build.gradle` (1.12.0 / 16), `CHANGELOG.md`, website, README,
      Fastlane `changelogs/16.txt`.
- [ ] Additive migration `20261203010000_perf_indexes` + on-device schema v2:
      verify `bunx prisma migrate deploy` on a copy of a real v1.10 database.
- [ ] Community links correct; Telegram group `https://t.me/avithegod_github`.
- [ ] Updater verified against a real tagged release (checksum present), with
      update-check privacy switch off and `WA_OFFLINE=1` (no network).
- [ ] Diagnostics export contains no message text, filenames or personal data.
- [ ] Benchmarks reproduced on the release machine; results in
      `docs/performance-baseline.md` / `docs/performance-after-indexes.md`.

## v1.10.0 release checks (versionCode 15, prepared 2026-12-03)

- [ ] **Version consistency** — `package.json`, `src/lib/version.ts`,
      `android/app/build.gradle` (versionName 1.10.0 / versionCode 15),
      `CHANGELOG.md`, the website version string and Fastlane
      `changelogs/15.txt` all agree.
- [ ] **Signing identity unchanged** — same keystore/alias as v1.9.2; release
      builds fail without the keystore; CI rejects debug-signed APKs.
- [ ] **Backward compatibility** — an existing v1.9.2 archive opens, all user
      settings and application ID are unchanged, and a monthly re-export of an
      existing conversation produces zero duplicate messages.
- [ ] **Archive engine smoke** — advanced preview, selective import,
      preserved original + reparse, merge undo, Backup verify / dry run, and
      both new Centers work in device mode and in server mode.
- [ ] **Regression gates** — `bun run test:all`, `bunx tsc --noEmit`,
      `bun run lint`, `bun run build:capacitor` all pass.
- [ ] **Release integrity** — tagged build produces `SHA256SUMS.txt` and SBOM;
      no publish/tag until the owner approves.

## v1.9.2 release checks (versionCode 14, released 2026-12-03)

- [ ] **Signing secrets present** — `KEYSTORE_PATH`, `KEYSTORE_PASSWORD` and
      `KEYSTORE_ALIAS` configured for the release job. Release builds must fail
      without them; `-PallowDebugSigning=true` is a local-only opt-in, never a
      release fallback.
- [ ] **Migration backup test** — on a copy of a real database, run
      `bun run db:migrate`: a timestamped backup is taken first (10 kept), then
      versioned migrations apply. Verify it stops rather than baselining unless
      `prisma migrate diff` proves an exact match. No `--accept-data-loss`.
- [ ] **Privacy center defaults** — Settings → Privacy & Security shows lock
      status and per-feature switches (AI, cloud sync, link previews, updates,
      model downloads, external media/maps), one strict offline switch, Gemini
      and cloud-sync status, cached-transcript clearing, "forget cloud
      credentials" and typed-confirmation "delete all chats". Copy makes clear
      app lock ≠ encrypted backup ≠ encryption at rest.
- [ ] **Signed rehearsal (no publish)** — run
      `gh workflow run "Build Android APK" --ref <branch> -f signed_release=true`.
      It builds with the real keystore, runs `apksigner`, writes
      `SHA256SUMS.txt` and the SBOM as workflow artifacts, and **creates no
      release**. Compare the certificate SHA-256 with the previous release.
- [ ] **Release APK integrity** — verify the tagged APK with `apksigner`,
      confirm its signing certificate matches the previous release, confirm
      versionName 1.9.2 / versionCode 14 and that it is **not** debug-signed.
      No debug APK among the release assets.
- [ ] **Checksums + SBOM** — `SHA256SUMS.txt` present and matching the APK;
      CycloneDX SBOM attached to the release.
- [ ] **Docs/changelog/version consistency** — `package.json`,
      `src/lib/version.ts`, Android `versionName`/`versionCode`, `CHANGELOG.md`,
      fastlane `changelogs/14.txt` and `full_description.txt`, README and the
      website version string all agree on 1.9.2 / 14.
- [ ] **Post-release rotation advice** — tell anyone who used a v1.9.0/1.9.1
      `WAARCHIVER1.<base64>` pairing code to rotate the WebDAV/S3/Google Drive
      credentials **and** sync passphrase it carried. Legacy codes are now
      refused without being decoded; point users to "Create encrypted transfer
      file" instead.

---

## 1. IzzyOnDroid — ✅ READY, submit when you like

IzzyOnDroid is the biggest curated third-party F-Droid repo. It pulls APKs
straight from your GitHub releases, so there is **nothing to build** — they
just index your release.

### Scan results (v1.2.0 release APK, checked by hand)

| Criterion | Status |
|---|---|
| Source code public | ✅ github.com/Avithegod2010/WA-archiver |
| OSI license | ✅ MIT (`LICENSE`) |
| APKs signed (own key, not debug) | ✅ APK Signing v2 block present; tags build `assembleRelease` with `KEYSTORE_BASE64` |
| No tracking / analytics / ads | ✅ dex scan: 0 hits for Firebase, Facebook, AppsFlyer, Adjust, Amplitude, Mixpanel, Sentry, Braze, Segment |
| No Google Play Services dep | ✅ the one `com.google.android.gms` string is the AndroidX Photo Picker intent constant, not a dependency; `google-services.json` absent so the plugin is never applied |
| Proprietary blobs | ✅ none — androidx + Capacitor (Apache-2.0) + SQLCipher + Kotlin only |
| Target SDK | ✅ 36 (max) |
| Min SDK | ✅ 24 (Android 7) |
| Unique applicationId | ✅ `io.github.avithegod2010.waarchiver` |
| APK size | ✅ 23 MB (fine) |
| Releases with changelogs | ✅ GitHub Releases + `CHANGELOG.md` + `fastlane/metadata/android/` (Izzy reads fastlane changelogs automatically) |

### How to submit

1. Open <https://gitlab.com/IzzyOnDroid/repo> → *Issues* → new issue with the
   **"App inclusion request"** template (or use the submit form on
   <https://apt.izzysoft.de/fdroid/index/info>).
2. Fill in: repo URL, issue tracker (= this repo's Issues), license (MIT),
   description, and the direct link to a release APK
   (`.../releases/download/v1.2.0/WhatsApp-Viewer-v1.2.0-release.apk`).
3. Izzy reviews (usually days, not weeks). Once included, every new GitHub
   release with a higher `versionCode` is picked up automatically.
4. ~~Screenshots~~ ✅ done — 5 phone shots are already checked in at
   `fastlane/metadata/android/io.github.avithegod2010.waarchiver/en-US/images/phoneScreenshots/`
   (plus icon.png), so the listing is visual from day one.

**One rule to keep:** never bump `versionCode` backwards, never replace an
already-published APK file — publish a new release instead.

## 2. F-Droid main repo — ⚠️ possible, ~1-2 weeks of setup, do it after Izzy

F-Droid **builds everything from source** on their own infrastructure; they
don't take prebuilt APKs. That means someone must write a build recipe
(metadata YAML) describing the exact toolchain.

What's already fine:

- ✅ MIT license, no non-free dependencies, no anti-features
- ✅ Node/Gradle builds are supported on F-Droid's buildserver
- ✅ The whole web bundle is built from source (`scripts/build-capacitor.mjs`
  → `bunx cap sync android` → Gradle) — no vendored binaries except the
  third-party WASM runtimes that the repo vendors anyway (sql-wasm is MIT,
  transformers.js Apache-2.0 — declare them in the recipe if asked)

Gaps to close before a successful `fdroiddata` merge request:

1. **Reproducible-ish build recipe.** Draft `metadata/io.github.avithegod2010.waarchiver.yml`:

   ```yaml
   Categories:
     - Internet
   License: MIT
   AuthorName: Avithegod2010
   WebSite: https://avithegod2010.github.io/WA-archiver/
   SourceCode: https://github.com/Avithegod2010/WA-archiver
   IssueTracker: https://github.com/Avithegod2010/WA-archiver/issues
   Name: WA Archiver
   Summary: Read your exported WhatsApp chats offline, privately
   Description: |-
       Import WhatsApp chat exports (.zip/.txt) and read them in a familiar
       WhatsApp-style interface. Local-first: chats, media and settings live
       in an on-device SQLite database. Optional AI toolbox uses your own
       Gemini key. No account, no telemetry, no tracking.
   RepoType: git
   Repo: https://github.com/Avithegod2010/WA-archiver.git
   Builds:
     - versionName: 1.2.0
       versionCode: 3
       commit: v1.2.0
       subdir: android
       sudo:
         - apt-get update
         - apt-get install -y nodejs npm
       init:
         - cd .. && npm install && npm run build:capacitor
       gradle:
         - yes
   ```

   (Recipe shape will need adjusting with an fdroid lint run — the point is:
   it's writable today.)
2. **npm fallback for `bun install`.** The buildserver doesn't ship Bun;
   verify `npm install && npm run build:capacitor` works (or add a
   `package-lock.json` via `bun x --bun npm i --package-lock-only`) so their
   CI can pin dependencies. F-Droid accepts pinned npm ci builds.
3. **Reproducibility.** JS/Gradle toolchains make bit-for-bit reproducible
   builds hard; F-Droid accepts "non-reproducible, signed by us" builds but
   flags them. Expect your first builds to be signed by F-Droid's key.
4. Submit via merge request to <https://gitlab.com/fdroid/fdroiddata>
   (read their `README` first; reviews take weeks).

**Recommendation:** ship on IzzyOnDroid first (it's instant value, zero
maintenance), gather a few releases of stability, then invest in the
fdroiddata recipe.

## 3. Everything else worth doing for launch

- [x] **GitHub repo polish** — description, homepage URL and 14 topics are
      set (verified via API). Only the **social preview image** remains —
      it cannot be set via API: Settings → General → Social preview →
      upload `website/social-preview.png`
- [x] **Screenshots** — 5 real phone-resolution shots captured from the app
      (docs/screenshots/, embedded in README, shipped in fastlane metadata
      and on the landing page)
- [x] **Privacy policy** — PRIVACY.md, linked from README + landing footer
- [x] **Submission draft** — docs/izzy-submission-draft.md (paste-ready)
- [ ] **Post the launch**:
      - r/fossdroid + r/degoogle + r/privacy (Reddit FOSS communities)
      - Lemmy `!opensource@lemmy.ml`, `!fossandroid@lemmy.ml`
      - XDA forums thread (APK + APK-releases link)
      - "Show HN" on Hacker News (the local-first/static story is a hook)
      - Product Hunt (the landing page is launch-ready)
- [ ] **Translations** — the UI is English-only; add Weblate later
      (`TRANSLATORS` note in README)
- [ ] **Funding** — optional `FUNDING.yml` (GitHub Sponsors) if you ever want
      to offset the signing key/domain costs
- [ ] **Keep the release rhythm** — Izzy indexes releases; an active release
      history is itself discovery

## 4. Quick reference — what triggers what

| Action | Result |
|---|---|
| push to `main` | Pages site rebuilt (landing + app) · rolling `latest` debug APK · security gate |
| tag `v*` pushed | pinned APK/AAB signer checks, an artifact scan, then a versioned GitHub Release |
| PR to `beta`/`main`/`stable` | `pr-check.yml` (lint, tsc, all regression suites and static build) |
| any push | `security.yml` secret/dep scan |
