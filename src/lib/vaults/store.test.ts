/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import {
  MAX_VAULTS,
  VAULT_STORAGE_KEY,
  assignToVault,
  createVault,
  deleteVault,
  emptyVaultState,
  filterByVault,
  getActiveVaultId,
  getVault,
  listVaults,
  loadVaultState,
  normalizeVaultState,
  renameVault,
  saveVaultState,
  setActiveVault,
  setVaultLockRequired,
  unassign,
  vaultOf,
  type StorageLike,
} from './store'
import { DEFAULT_VAULT_ID, VAULT_LIMITATIONS } from './types'

function memory(initial: Record<string, string> = {}): StorageLike {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  }
}

describe('vault store', () => {
  test('empty state starts with an active personal vault and honest limitations', () => {
    const s = memory()
    const state = loadVaultState(s)
    expect(state.schema).toBe(1)
    expect(state.vaults).toHaveLength(1)
    expect(state.vaults[0].id).toBe(DEFAULT_VAULT_ID)
    expect(state.vaults[0].kind).toBe('personal')
    expect(state.activeVaultId).toBe(DEFAULT_VAULT_ID)
    expect(state.memberships).toEqual({})
    expect(state.requireLock).toEqual({})
    expect(VAULT_LIMITATIONS).toMatch(/not a security boundary/i)
    expect(VAULT_LIMITATIONS).toMatch(/not encrypted/i)
    expect(VAULT_LIMITATIONS).toMatch(/not independently reviewed/i)
  })

  test('vault CRUD round-trips through storage', () => {
    const s = memory()
    const work = createVault('Work', 'work', s)
    expect(work).not.toBeNull()
    expect(work!.kind).toBe('work')
    expect(getVault(work!.id, s)?.name).toBe('Work')
    expect(listVaults(s)).toHaveLength(2)

    expect(renameVault(work!.id, 'Office', s)).toBe(true)
    expect(getVault(work!.id, s)?.name).toBe('Office')
    expect(setActiveVault(work!.id, s)).toBe(true)
    expect(getActiveVaultId(s)).toBe(work!.id)
    expect(setActiveVault('missing', s)).toBe(false)
    expect(getActiveVaultId(s)).toBe(work!.id)

    expect(setVaultLockRequired(work!.id, true, s)).toBe(true)
    expect(loadVaultState(s).requireLock[work!.id]).toBe(true)
    expect(setVaultLockRequired('missing', true, s)).toBe(false)
    expect(saveVaultState(loadVaultState(s), s)).toBe(true)
    expect(loadVaultState(s).vaults.find((v) => v.id === work!.id)?.name).toBe('Office')
  })

  test('invalid names, kinds and missing storage are refused without throwing', () => {
    const s = memory()
    expect(createVault('   ', 'work', s)).toBeNull()
    expect(renameVault(DEFAULT_VAULT_ID, '', s)).toBe(false)
    expect(createVault('Odd', 'unknown' as 'custom', s)?.kind).toBe('custom')
    expect(loadVaultState(null).vaults[0].id).toBe(DEFAULT_VAULT_ID)
    expect(saveVaultState(emptyVaultState(), null)).toBe(false)
  })

  test('corrupt storage, wrong schema and throwing storage never throw', () => {
    const corrupt = memory({ [VAULT_STORAGE_KEY]: '{bad json' })
    expect(() => loadVaultState(corrupt)).not.toThrow()
    expect(loadVaultState(corrupt).vaults[0].id).toBe(DEFAULT_VAULT_ID)
    expect(normalizeVaultState({ schema: 99, vaults: [{ id: 'x', name: 'X' }] }).vaults).toHaveLength(1)
    expect(normalizeVaultState('not an object').activeVaultId).toBe(DEFAULT_VAULT_ID)
    expect(normalizeVaultState(null).memberships).toEqual({})

    const broken: StorageLike = {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('quota') },
      removeItem: () => { throw new Error('blocked') },
    }
    expect(() => loadVaultState(broken)).not.toThrow()
    expect(loadVaultState(broken).vaults[0].id).toBe(DEFAULT_VAULT_ID)
    expect(saveVaultState(emptyVaultState(), broken)).toBe(false)
    expect(createVault('Work', 'work', broken)).toBeNull()
    expect(assignToVault('chat-1', DEFAULT_VAULT_ID, broken)).toBe(false)
  })

  test('normalization caps vaults, validates fields and drops dangling references', () => {
    const vaults = Array.from({ length: MAX_VAULTS + 5 }, (_, i) => ({
      id: `v-${i}`, name: `Vault ${i}`, kind: 'work', createdAt: '2026-01-01T00:00:00.000Z',
    }))
    vaults.push({ id: '', name: 'No id', kind: 'work', createdAt: '' } as typeof vaults[number])
    const raw = {
      schema: 1,
      vaults,
      activeVaultId: 'v-missing',
      memberships: { 'chat-1': 'v-1', 'chat-2': 'missing', '': 'v-1' },
      requireLock: { 'v-1': true, 'v-missing': true, 'v-2': 'yes' },
    }
    const state = normalizeVaultState(raw)
    expect(state.vaults).toHaveLength(MAX_VAULTS)
    expect(state.vaults[0].id).toBe(DEFAULT_VAULT_ID)
    expect(state.vaults[0].kind).toBe('personal')
    expect(state.vaults[1].id).toBe('v-0')
    expect(new Set(state.vaults.map((v) => v.id)).size).toBe(MAX_VAULTS)
    expect(state.activeVaultId).toBe(DEFAULT_VAULT_ID)
    expect(state.memberships).toEqual({ 'chat-1': 'v-1' })
    expect(state.requireLock).toEqual({ 'v-1': true })

    const weird = normalizeVaultState({
      schema: 1,
      vaults: [{ id: 'v-1', name: '', kind: 'alien' }],
      activeVaultId: 'v-1',
    })
    expect(weird.vaults[1].name).toBe('v-1')
    expect(weird.vaults[1].kind).toBe('custom')
    expect(weird.activeVaultId).toBe('v-1')
  })

  test('memberships default to personal and support chat/message keys', () => {
    const s = memory()
    const work = createVault('Work', 'work', s)!
    const family = createVault('Family', 'family', s)!
    expect(assignToVault('chat-1', work.id, s)).toBe(true)
    expect(assignToVault('chat-1::msg-1', family.id, s)).toBe(true)
    expect(assignToVault('chat-1', 'missing', s)).toBe(false)
    expect(vaultOf('chat-1', s)).toBe(work.id)
    expect(vaultOf('chat-1::msg-1', s)).toBe(family.id)
    expect(vaultOf('never-assigned', s)).toBe(DEFAULT_VAULT_ID)
    expect(vaultOf('', s)).toBe(DEFAULT_VAULT_ID)

    const items = [{ key: 'chat-1' }, { key: 'chat-1::msg-1' }, { key: 'other' }]
    expect(filterByVault(items, (i) => i.key, work.id, s)).toEqual([items[0]])
    expect(filterByVault(items, (i) => i.key, family.id, s)).toEqual([items[1]])
    expect(filterByVault(items, (i) => i.key, DEFAULT_VAULT_ID, s)).toEqual([items[2]])
    expect(filterByVault(items, (i) => i.key, 'missing', s)).toEqual([])

    expect(unassign('chat-1', s)).toBe(true)
    expect(vaultOf('chat-1', s)).toBe(DEFAULT_VAULT_ID)
    expect(unassign('', s)).toBe(false)
  })

  test('delete refuses active/default vault and reassigns its memberships', () => {
    const s = memory()
    const work = createVault('Work', 'work', s)!
    assignToVault('chat-1', work.id, s)
    setVaultLockRequired(work.id, true, s)

    expect(deleteVault(DEFAULT_VAULT_ID, s)).toBe(false)
    expect(setActiveVault(work.id, s)).toBe(true)
    expect(deleteVault(work.id, s)).toBe(false)
    expect(getVault(work.id, s)).not.toBeNull()

    expect(setActiveVault(DEFAULT_VAULT_ID, s)).toBe(true)
    expect(deleteVault(work.id, s)).toBe(true)
    expect(getVault(work.id, s)).toBeNull()
    expect(vaultOf('chat-1', s)).toBe(DEFAULT_VAULT_ID)
    expect(loadVaultState(s).requireLock[work.id]).toBeUndefined()
    expect(deleteVault(work.id, s)).toBe(false)
    expect(deleteVault('missing', s)).toBe(false)
  })
})
