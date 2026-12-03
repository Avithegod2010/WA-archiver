/**
 * Local vault metadata (v1.14.0).
 *
 * HONESTY NOTICE: vaults are LOGICAL PARTITIONS of metadata only. They are NOT
 * a security boundary, NOT encrypted, and NOT independently reviewed. All
 * vault records live in plain localStorage on the same device; anyone with
 * access to the app, the browser profile or its storage can read every vault.
 * Assigning a chat or message to a vault does not move, hide or protect its
 * underlying data — it only adds a tag used for filtering. `requireLock` is a
 * UI hint and enforces nothing on its own. See {@link VAULT_LIMITATIONS}.
 */

/** The vault that always exists and owns anything not explicitly assigned. */
export const DEFAULT_VAULT_ID = 'personal'

export type VaultKind = 'personal' | 'family' | 'school' | 'work' | 'custom'

export interface Vault {
  id: string
  name: string
  kind: VaultKind
  createdAt: string
  color?: string
}

/**
 * Persisted vault state (schema 1).
 *
 * `memberships` maps a `chatId` or `chatId::messageId` key to a vault id.
 * `requireLock` maps a vault id to a boolean UI-only preference.
 */
export interface VaultState {
  schema: 1
  vaults: Vault[]
  activeVaultId: string
  memberships: Record<string, string>
  requireLock: Record<string, boolean>
}

/** Copy this verbatim in any UI that describes vaults to a user. */
export const VAULT_LIMITATIONS: string =
  'Vaults are logical partitions only — not a security boundary. ' +
  'Metadata is NOT encrypted and is stored in plain localStorage on this device; it is not independently reviewed. ' +
  'Assignments do not move, hide or protect the underlying chats, messages or media, ' +
  'and the lock preference does not itself lock anything. ' +
  'Anyone with access to this device or its browser storage can read all vaults.'
