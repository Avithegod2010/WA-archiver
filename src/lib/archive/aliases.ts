/**
 * Contact aliases for stable participant identity across renames.
 *
 * Stored locally as text lines `alias = canonical`; used by the v2 message
 * fingerprint so a renamed contact does not create duplicate messages on the
 * next monthly export. No account, sync or network service is involved.
 */

import type { SenderAlias } from './types'

export const ALIAS_STORAGE_KEY = 'wa-viewer:contact-aliases'

export function parseAliasText(text: string): SenderAlias[] {
  const out: SenderAlias[] = []
  const seen = new Set<string>()
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq < 1) continue
    const alias = line.slice(0, eq).trim()
    const canonical = line.slice(eq + 1).trim()
    if (!alias || !canonical) continue
    const key = `${alias.toLowerCase()}\0${canonical.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ alias: alias.slice(0, 100), canonical: canonical.slice(0, 100) })
  }
  return out.slice(0, 500)
}

export function formatAliasText(aliases: SenderAlias[]): string {
  return aliases.map((a) => `${a.alias} = ${a.canonical}`).join('\n')
}

function storage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage
  } catch {
    return null
  }
}

export function loadAliases(): SenderAlias[] {
  const s = storage()
  if (!s) return []
  try {
    return parseAliasText(s.getItem(ALIAS_STORAGE_KEY) ?? '')
  } catch {
    return []
  }
}

export function saveAliases(aliases: SenderAlias[]): boolean {
  const s = storage()
  if (!s) return false
  try {
    s.setItem(ALIAS_STORAGE_KEY, formatAliasText(aliases))
    return true
  } catch {
    return false
  }
}
