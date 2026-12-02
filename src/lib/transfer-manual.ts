/**
 * Manual device transfer — v1.9.2 security rewrite.
 *
 * WHAT CHANGED AND WHY
 * --------------------
 * v1.9.0/v1.9.1 shipped a "pairing code" (`WAARCHIVER1.<base64url(json)>`)
 * that embedded the WebDAV/S3/Google Drive credentials AND the sync
 * passphrase. Base64 is an encoding, not encryption: anyone who saw the QR
 * code (a photo, a screenshot, a chat preview, a clipboard history, a camera
 * roll backup) could read every secret in it. That design is retired.
 *
 * The only supported transfer path now is a normal encrypted archive file:
 *
 *   1. device A exports the JSON backup and encrypts it with the PBKDF2 +
 *      AES-GCM envelope from `sync-crypto.ts` (`.wasync`), using a passphrase
 *      that is NEVER stored in the file;
 *   2. the file travels over whatever channel the user trusts (USB, a cloud
 *      drive, a messenger attachment);
 *   3. device B opens the file, asks for the passphrase, decrypts and imports.
 *
 * No cloud credentials, tokens or passphrases are carried in a code, a URL or
 * a QR payload any more. A pairing protocol that could do this safely needs
 * an authenticated key exchange (e.g. SPAKE2/OPAQUE with a short
 * authentication string) and audited libraries; that is deliberately deferred
 * to a later release instead of shipping improvised cryptography.
 *
 * This module therefore only:
 *   • recognises legacy pairing codes so the UI can refuse them with an
 *     explanation (it never decodes them — not even to "help");
 *   • computes the SHA-256 fingerprint shown next to a transfer file so the
 *     receiver can verify the copy out-of-band;
 *   • names transfer files consistently.
 */

/** Prefix of the retired v1.9 pairing format. Detection only. */
export const LEGACY_PAIRING_PREFIX = 'WAARCHIVER1.'

export const TRANSFER_FILE_EXT = '.wasync'

/** True when the text contains a retired pairing code. Never decodes it. */
export function looksLikeLegacyPairingCode(raw: string): boolean {
  if (typeof raw !== 'string') return false
  return raw.includes(LEGACY_PAIRING_PREFIX)
}

/**
 * Guidance shown when someone pastes a legacy code. Deliberately concrete:
 * the code may already have leaked, so rotating is the only safe response.
 */
export function legacyPairingNotice(): {
  title: string
  summary: string
  steps: string[]
} {
  return {
    title: 'Old pairing codes are no longer accepted',
    summary:
      'WA Archiver 1.9.2 removed pairing codes. The old codes were only Base64-encoded, so anyone who saw one could read the cloud password, access tokens and sync passphrase inside it. They are not decrypted by this app any more.',
    steps: [
      'Rotate the WebDAV password, S3 access key or Google Drive refresh token that the code contained. Revoking the old credential is what actually protects the archive.',
      'Remove any screenshot, note or chat message that contains the old code.',
      'On the other device, use “Create encrypted transfer file” on this device and open that file there. The passphrase is never included in the file, so share it over a different channel.',
    ],
  }
}

function cryptoApi(): Crypto {
  const c =
    (typeof globalThis !== 'undefined' ? globalThis.crypto : undefined) ??
    (typeof window !== 'undefined' ? window.crypto : undefined)
  if (!c?.subtle) throw new Error('WebCrypto is not available in this context')
  return c
}

/** Lower-case hex SHA-256 of a string or byte buffer. */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes =
    typeof input === 'string' ? new TextEncoder().encode(input) : input
  const digest = await cryptoApi().subtle.digest('SHA-256', bytes as BufferSource)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/** Group a hex fingerprint for display: `abcd ef01 …` (8 groups of 8). */
export function formatFingerprint(hex: string): string {
  const clean = hex.replace(/[^0-9a-f]/gi, '').toLowerCase()
  return (clean.match(/.{1,8}/g) ?? []).join(' ')
}

/** Suggested download name for a manual transfer archive. */
export function transferFileName(d = new Date()): string {
  return `wa-archiver-transfer-${d.toISOString().slice(0, 10)}${TRANSFER_FILE_EXT}`
}
