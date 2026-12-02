# Draft roadmap — GitHub issue #3 (v1.9.2)

> **Local draft only.** This is a draft for issue #3 and requires owner approval
> before it is posted anywhere. Do not publish as-is.

## v1.9.2 — shipped (2026-12-03)

### Security & privacy

- **Retired pairing codes.** The v1.9 `WAARCHIVER1.<base64url json>` code carried
  WebDAV/S3/Google Drive credentials and the sync passphrase; Base64 is not
  encryption. Generation and automatic import are removed, legacy codes are
  detected and refused without being decoded, and users are told to rotate.
  Replacement: **Create encrypted transfer file** — encrypted `.wasync`
  (PBKDF2-SHA256, 310,000 iterations + AES-GCM-256) with a SHA-256 fingerprint;
  the passphrase is never stored in the file and is shared separately.
- **App lock hardened.** Reset bypass closed (current PIN, direct loopback or
  `WA_LOCK_RESET_TOKEN` required), PIN throttling, fail-closed lock gate, Secure
  cookie on HTTPS.
- **Link previews hardened.** Private/loopback/metadata IPs and every
  DNS-resolved address rejected on each redirect hop; capped at 1 MB / 4 s /
  5 redirects.
- **Server headers.** CSP added on the server build; X-Content-Type-Options,
  X-Frame-Options DENY, Referrer-Policy and Permissions-Policy retained.
- **Settings → Privacy & Security.** Lock status, per-feature network switches
  (AI, cloud sync, link previews, update checks, voice-model downloads, external
  media/maps), one strict offline switch (`wa-viewer:privacy`), Gemini status
  and disclosure, cloud-sync provider/status, cached-transcript clearing,
  "forget cloud credentials", typed-confirmation "delete all chats", and the
  distinction between app lock, encrypted backup and encryption at rest.
- **`WA_OFFLINE=1`** for self-hosted servers: disables AI proxying, cloud-sync
  proxying, Google token exchange, link previews and server transcription.
- **Database.** No `--accept-data-loss`; `bun run db:migrate` takes a timestamped
  backup (10 kept) then applies versioned migrations; existing databases are
  baselined only when `prisma migrate diff` proves an exact match.
- **Android & releases.** `allowBackup=false` with explicit backup/device-transfer
  exclusions; release builds fail without `KEYSTORE_PATH` / `KEYSTORE_PASSWORD` /
  `KEYSTORE_ALIAS`, with `-PallowDebugSigning=true` as a local-only opt-in; CI
  verifies every release APK with apksigner, rejects debug-signed APKs, checks
  versionName/versionCode monotonicity, and attaches SHA256SUMS.txt and a
  CycloneDX SBOM.

### Verification

TypeScript (`bunx tsc --noEmit`), ESLint, 28 security regression tests
(`bun run test:security`), `next build`, `bun run build:capacitor` and an Android
debug APK build (JDK 21, versionCode 14 / versionName 1.9.2, `allowBackup=false`)
all clean. A release build without a keystore fails as intended. Not verified
locally: signed release APK, install/upgrade on a physical device, GitHub
Actions run.

## Next

- Authenticated pairing protocol (SPAKE2 / OPAQUE) to replace shared-code transfer.
- Nonce-based CSP.
- On-device database encryption beyond the app lock.
- Physical-device install/upgrade matrix.

**Posting note:** draft only — owner approval required before opening or
commenting on issue #3.
