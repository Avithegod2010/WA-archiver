/**
 * Local vault metadata store (v1.14.0).
 *
 * HONESTY NOTICE: these vaults are LOGICAL PARTITIONS only — NOT a security
 * boundary, NOT encrypted and NOT independently reviewed. This module stores
 * tags in plain localStorage; it never moves, hides or protects source data
 * and `requireLock` is an unenforced UI hint. Expose {@link VAULT_LIMITATIONS}
 * wherever vaults are described to the user.
 *
 * Storage is localStorage-backed with an injectable interface for tests, in
 * the same style as `archive/records.ts` and `media-intel/metadata.ts`.
 * Every read is defensive: corrupt storage degrades to the safe default and
 * never throws. Mutation helpers return `false` when the target is invalid or
 * storage cannot be written; a failed save never leaves a partially applied
 * change in memory.
 */

import { DEFAULT_VAULT_ID, type Vault, type VaultKind, type VaultState } from './types'

export { VAULT_LIMITATIONS } from './types'

export const VAULT_STORAGE_KEY = 'wa-viewer:vaults:v1'
export const MAX_VAULTS = 100
const MAX_NAME = 80
const MAX_ID = 120
const MAX_KEY = 1000
const MAX_MEMBERSHIPS = 20_000
const KINDS: VaultKind[] = ['personal', 'family', 'school', 'work', 'custom']

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export function browserStorage(): StorageLike | null {
  try {
    if (typeof localStorage === 'undefined') return null
    // Private modes can expose a Storage object that throws on write.
    const probe = '__wa_vault_probe__'
    localStorage.setItem(probe, '1')
    localStorage.removeItem(probe)
    return localStorage
  } catch {
    return null
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function cleanString(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}

/** Assign an own property safely even for JSON keys like `__proto__`. */
function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
}

function makeId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  try {
    if (c?.randomUUID) return `vlt-${c.randomUUID()}`
  } catch {
    /* fall through */
  }
  return `vlt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function emptyVaultState(): VaultState {
  return {
    schema: 1,
    vaults: [{ id: DEFAULT_VAULT_ID, name: 'Personal', kind: 'personal', createdAt: new Date().toISOString() }],
    activeVaultId: DEFAULT_VAULT_ID,
    memberships: {},
    requireLock: {},
  }
}

function normalizeVault(raw: unknown): Vault | null {
  if (!isRecord(raw)) return null
  const id = cleanString(raw.id, MAX_ID)
  if (!id) return null
  const name = cleanString(raw.name, MAX_NAME) || id
  const kind = KINDS.includes(raw.kind as VaultKind) ? (raw.kind as VaultKind) : 'custom'
  const createdAt = cleanString(raw.createdAt, 64) || new Date().toISOString()
  const color = cleanString(raw.color, 32)
  return color
    ? { id, name, kind, createdAt, color }
    : { id, name, kind, createdAt }
}

/**
 * Parse persisted state defensively. Ensures the personal vault exists, caps
 * the number of vaults at {@link MAX_VAULTS}, deduplicates ids, and drops
 * memberships/lock flags pointing at unknown vaults.
 */
export function normalizeVaultState(value: unknown): VaultState {
  const base = emptyVaultState()
  if (!isRecord(value) || value.schema !== 1) return base

  const rawVaults = Array.isArray(value.vaults) ? value.vaults : []
  const seen = new Set<string>()
  const vaults: Vault[] = []

  const personalRaw = rawVaults.find(
    (r) => isRecord(r) && cleanString(r.id, MAX_ID) === DEFAULT_VAULT_ID,
  )
  const personal = normalizeVault(personalRaw)
  if (personal) {
    vaults.push({ ...personal, id: DEFAULT_VAULT_ID, kind: 'personal' })
  } else {
    vaults.push(base.vaults[0])
  }
  seen.add(DEFAULT_VAULT_ID)

  for (const raw of rawVaults) {
    const vault = normalizeVault(raw)
    if (!vault || vault.id === DEFAULT_VAULT_ID || seen.has(vault.id)) continue
    seen.add(vault.id)
    vaults.push(vault)
    if (vaults.length >= MAX_VAULTS) break
  }

  const activeId = cleanString(value.activeVaultId, MAX_ID)
  const state: VaultState = {
    schema: 1,
    vaults,
    activeVaultId: activeId && seen.has(activeId) ? activeId : DEFAULT_VAULT_ID,
    memberships: {},
    requireLock: {},
  }

  if (isRecord(value.memberships)) {
    let count = 0
    for (const [rawKey, rawVaultId] of Object.entries(value.memberships)) {
      if (count >= MAX_MEMBERSHIPS) break
      const key = cleanString(rawKey, MAX_KEY)
      const vaultId = cleanString(rawVaultId, MAX_ID)
      if (!key || !vaultId || !seen.has(vaultId)) continue
      setOwn(state.memberships, key, vaultId)
      count += 1
    }
  }
  if (isRecord(value.requireLock)) {
    for (const [rawId, rawLocked] of Object.entries(value.requireLock)) {
      const id = cleanString(rawId, MAX_ID)
      if (!id || !seen.has(id) || typeof rawLocked !== 'boolean') continue
      setOwn(state.requireLock, id, rawLocked)
    }
  }
  return state
}

export function loadVaultState(storage: StorageLike | null = browserStorage()): VaultState {
  if (!storage) return emptyVaultState()
  try {
    const raw = storage.getItem(VAULT_STORAGE_KEY)
    return raw ? normalizeVaultState(JSON.parse(raw)) : emptyVaultState()
  } catch {
    return emptyVaultState()
  }
}

export function saveVaultState(
  state: VaultState,
  storage: StorageLike | null = browserStorage(),
): boolean {
  if (!storage) return false
  try {
    storage.setItem(VAULT_STORAGE_KEY, JSON.stringify(normalizeVaultState(state)))
    return true
  } catch {
    return false
  }
}

export function listVaults(storage?: StorageLike | null): Vault[] {
  return loadVaultState(storage).vaults
}

export function getVault(id: string, storage?: StorageLike | null): Vault | null {
  const clean = cleanString(id, MAX_ID)
  return loadVaultState(storage).vaults.find((v) => v.id === clean) ?? null
}

export function getActiveVaultId(storage?: StorageLike | null): string {
  return loadVaultState(storage).activeVaultId
}

export function setActiveVault(id: string, storage?: StorageLike | null): boolean {
  const state = loadVaultState(storage)
  const clean = cleanString(id, MAX_ID)
  if (!clean || !state.vaults.some((v) => v.id === clean)) return false
  state.activeVaultId = clean
  return saveVaultState(state, storage)
}

/**
 * Create a vault. Invalid names, unknown kinds and a full vault list are
 * refused. Returns the created vault, or null when it could not be saved.
 */
export function createVault(
  name: string,
  kind: VaultKind,
  storage?: StorageLike | null,
): Vault | null {
  const trimmed = cleanString(name, MAX_NAME)
  if (!trimmed) return null
  const state = loadVaultState(storage)
  if (state.vaults.length >= MAX_VAULTS) return null
  const vault: Vault = {
    id: makeId(),
    name: trimmed,
    kind: KINDS.includes(kind) ? kind : 'custom',
    createdAt: new Date().toISOString(),
  }
  state.vaults.push(vault)
  return saveVaultState(state, storage) ? vault : null
}

export function renameVault(id: string, name: string, storage?: StorageLike | null): boolean {
  const trimmed = cleanString(name, MAX_NAME)
  const clean = cleanString(id, MAX_ID)
  if (!trimmed || !clean) return false
  const state = loadVaultState(storage)
  const vault = state.vaults.find((v) => v.id === clean)
  if (!vault) return false
  vault.name = trimmed
  return saveVaultState(state, storage)
}

/**
 * Delete a non-active, non-default vault. Its memberships are reassigned to
 * the personal vault so nothing silently becomes unassigned; its lock flag is
 * dropped. The active and default vaults can never be deleted.
 */
export function deleteVault(id: string, storage?: StorageLike | null): boolean {
  const clean = cleanString(id, MAX_ID)
  if (!clean || clean === DEFAULT_VAULT_ID) return false
  const state = loadVaultState(storage)
  if (clean === state.activeVaultId) return false
  const index = state.vaults.findIndex((v) => v.id === clean)
  if (index < 0) return false
  state.vaults.splice(index, 1)
  for (const key of Object.keys(state.memberships)) {
    if (state.memberships[key] === clean) state.memberships[key] = DEFAULT_VAULT_ID
  }
  delete state.requireLock[clean]
  return saveVaultState(state, storage)
}

/** Assign a `chatId` or `chatId::messageId` key. Unknown vault ids are refused. */
export function assignToVault(key: string, vaultId: string, storage?: StorageLike | null): boolean {
  const cleanKey = cleanString(key, MAX_KEY)
  const cleanVault = cleanString(vaultId, MAX_ID)
  if (!cleanKey || !cleanVault) return false
  const state = loadVaultState(storage)
  if (!state.vaults.some((v) => v.id === cleanVault)) return false
  state.memberships[cleanKey] = cleanVault
  return saveVaultState(state, storage)
}

export function unassign(key: string, storage?: StorageLike | null): boolean {
  const cleanKey = cleanString(key, MAX_KEY)
  if (!cleanKey) return false
  const state = loadVaultState(storage)
  delete state.memberships[cleanKey]
  return saveVaultState(state, storage)
}

/** Resolve a key to a vault id; anything unassigned falls back to personal. */
export function vaultOf(key: string, storage?: StorageLike | null): string {
  const cleanKey = cleanString(key, MAX_KEY)
  if (!cleanKey) return DEFAULT_VAULT_ID
  const state = loadVaultState(storage)
  return state.memberships[cleanKey] ?? DEFAULT_VAULT_ID
}

/** Filter items by the vault assigned to `getKey(item)`. Loads storage once. */
export function filterByVault<T>(
  items: readonly T[],
  getKey: (item: T) => string,
  vaultId: string,
  storage?: StorageLike | null,
): T[] {
  const state = loadVaultState(storage)
  const target = cleanString(vaultId, MAX_ID)
  if (!target || !state.vaults.some((v) => v.id === target)) return []
  return items.filter((item) => (state.memberships[getKey(item)] ?? DEFAULT_VAULT_ID) === target)
}

/** UI-only preference; this flag does not lock or encrypt anything. */
export function setVaultLockRequired(
  id: string,
  required: boolean,
  storage?: StorageLike | null,
): boolean {
  const clean = cleanString(id, MAX_ID)
  if (!clean) return false
  const state = loadVaultState(storage)
  if (!state.vaults.some((v) => v.id === clean)) return false
  state.requireLock[clean] = required
  return saveVaultState(state, storage)
}
