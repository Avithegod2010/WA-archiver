# Security policy

## Reporting a vulnerability

Please report security issues **privately**, not in a public issue:

- Open a private advisory: https://github.com/AviTheGod2010/WA-archiver/security/advisories/new

Include what you did, what happened, and the version you tested. I aim to
acknowledge within a week. This is a personal project with no bug bounty, so
please do not expect payment.

Do not attach real conversations, API keys, keystores or provider passwords.
Synthetic reproductions are enough.

## Supported versions

| Version | Supported |
|---|---|
| 1.14.0 and later | Yes - security fixes land here |
| 1.13.0 | Yes - previous stable release |
| 1.12.0 | Security fixes only |
| 1.10.0 | Security fixes only |
| 1.9.2 | Security fixes only |
| 1.9.1 and earlier | No |

## Scope

In scope: anything in this repository that compromises the user's data, device
or accounts — including the app-lock gate, API authorization, import/export
parsing, ZIP handling, link previews, cloud-sync credentials, Android
manifest/signing and CI release artifacts.

Out of scope: findings that require a rooted device, an unlocked bootloader, a
compromised OS/browser profile, or physical access to an unlocked device,
unless the repository explicitly claims protection against that.

## Security model (what the app does and does not promise)

- **App lock** gates the UI and every `/api/*` data route. It is an access
  control, not encryption at rest. The SQLite file is readable by anyone with
  filesystem access while the app is closed.
- **Encrypted exports/transfers** use PBKDF2-SHA256 (310,000 iterations) +
  AES-GCM-256 in the browser/WebView. The passphrase never enters the file.
- **Server mode** is single-user by design. There is no multi-tenant
  authorization layer: whoever can reach the server can attempt the PIN. Put
  it behind HTTPS and a trusted reverse proxy; set `WA_TRUST_PROXY=1` only
  when that proxy appends `X-Forwarded-For` itself.
- **Credentials** (Gemini key, WebDAV password, S3 keys, Google tokens) live in
  the device's local storage because they must be replayable. They are not
  additionally encrypted by the app.

## Retired pairing codes (v1.9.0–v1.9.1) — rotate if you used them

Versions 1.9.0 and 1.9.1 offered a “pairing code” / QR payload of the form
`WAARCHIVER1.<base64url(json)>`. **Base64 is encoding, not encryption.** The
payload contained the WebDAV/S3/Google Drive credentials and the sync
passphrase in readable form to anyone who saw the code (screenshot, photo,
clipboard history, chat preview, error report).

v1.9.2 removes generation and import entirely. Pasted legacy codes are
detected and refused; they are never decoded, logged or imported. If you ever
displayed, copied, screenshotted or shared such a code:

1. Rotate the affected credential — change the WebDAV/app password, deactivate
   the S3 access key, or revoke the Google OAuth refresh token.
2. Delete any screenshot, note or message containing the old code.
3. Move devices with **Settings → Cloud sync → Transfer → Create encrypted
   transfer file** instead. The passphrase travels separately, never inside
   the file.

A replacement pairing protocol needs an authenticated key exchange (for
example SPAKE2 or OPAQUE with a short authentication string) and audited
libraries. That work is deliberately deferred rather than improvised.

## Implemented hardening in 1.9.2 (summary)

- Unauthenticated app-lock reset closed (PIN, direct loopback, or
  `WA_LOCK_RESET_TOKEN` only); PIN throttling per client; fail-closed lock
  state on DB errors; `Secure` unlock cookie on HTTPS.
- Credential-bearing pairing removed; encrypted manual transfer added.
- Link-preview SSRF: private/loopback/metadata IP literals **and** DNS
  resolutions are rejected on every redirect hop; response size/time capped.
- CSP and hardened response headers on the server build; script-capable media
  served with `Content-Security-Policy: sandbox`.
- Privacy & Security center with persisted network controls and strict
  offline mode; server-side `WA_OFFLINE=1` equivalent.
- Versioned database migrations with an automatic pre-migration backup; no
  `--accept-data-loss` in any script.
- Android: `allowBackup=false`, cloud-backup and device-transfer exclusions;
  release builds fail without the official keystore and are verified with
  `apksigner`; debug-signed artifacts cannot be published as a release.
- Release artifacts carry SHA-256 checksums and an SBOM; CI runs lint,
  TypeScript, security regression tests and a full-history secret scan.

See `docs/SECURITY.md` for the detailed audit notes and remaining accepted
risks.

## Residual risks (accepted, documented)

- **DNS rebinding race**: the link-preview route validates resolved addresses
  before each request, but Node's fetch cannot pin the validated IP. A
  determined attacker controlling DNS could still race the lookup. Disable
  link previews or set `WA_OFFLINE=1` if this matters to you.
- **App lock vs disk**: see above. Use OS-level encryption for at-rest
  protection.
- **Dev-tooling advisories**: `bun audit` still reports advisories in build
  tooling (Prisma CLI, Capacitor CLI, ESLint's glob/minimatch, `@xenova`
  build-time sharp). They are not shipped in the APK or server runtime; the
  production dependency set is audited in CI.
- **Third-party services** (Gemini, GitHub, Hugging Face, favicon/Nominatim)
  see the requests listed in `PRIVACY.md`; the app cannot control their
  retention.
