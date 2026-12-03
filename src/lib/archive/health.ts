/**
 * Archive health analysis (v1.10 archive engine).
 *
 * Computes integrity statistics and *describes* possible repairs. Pure and
 * isomorphic: nothing here writes, deletes, or mutates its input.
 */

import type {
  ArchiveWarning,
  HealthIssue,
  HealthReport,
  RepairAction,
} from './types'

/** Local shape — deliberately not added to the shared types.ts contract. */
export interface HealthInput {
  chats: Array<{
    id: string
    title: string
    messageCount?: number
    mediaCount?: number
    sourceFile?: string
    firstAt?: string | null
    lastAt?: string | null
  }>
  messages: Array<{
    id: string
    chatId: string
    ts: string | number | Date
    sender?: string | null
    body?: string
    type?: string
    mediaPath?: string | null
    mediaName?: string | null
  }>
  mediaFiles?: string[]
  parseWarnings?: ArchiveWarning[]
  lastImportAt?: string | null
  lastVerifiedBackup?: string | null
  storageBytes?: number
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function basename(path: string): string {
  const clean = path.replace(/\\/g, '/').split('/').pop() ?? ''
  return clean.trim()
}

/** `IMG_1.jpg` and `IMG_2.jpg` both collapse onto `IMG.jpg`. */
function stripNumericSuffix(name: string): string {
  return name.replace(/_(\d+)(?=\.[^.]+$|$)/, '')
}

function tsKey(value: unknown): string {
  if (value instanceof Date) {
    const t = value.getTime()
    return Number.isNaN(t) ? `invalid:${String(value)}` : new Date(t).toISOString()
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString()
  }
  if (typeof value === 'string') {
    const t = Date.parse(value)
    return Number.isNaN(t) ? `invalid:${value}` : new Date(t).toISOString()
  }
  return 'invalid'
}

/**
 * Duplicate detection by normalized stored fields only (no content hash):
 * timestamp, sender, whitespace-collapsed body, type and media basename.
 */
function fingerprint(
  m: HealthInput['messages'][number]
): string {
  const body = text(m.body).replace(/\s+/g, ' ').trim()
  const sender = text(m.sender).trim().toLowerCase()
  const type = text(m.type).trim().toLowerCase() || 'text'
  const media = basename(text(m.mediaName) || text(m.mediaPath)).toLowerCase()
  return [tsKey(m.ts), sender, body, type, media].join('\u0000')
}

const REPAIRS: RepairAction[] = [
  {
    id: 'vacuum',
    label: 'Compact database',
    description:
      'Rewrite the local database to reclaim space from deleted records. No messages are removed.',
    destructive: false,
    requiresConfirmation: true,
  },
  {
    id: 'relink-missing-media',
    label: 'Relink missing media',
    description:
      'Re-attach referenced attachments from the original export files when they become available again.',
    destructive: true,
    requiresConfirmation: true,
  },
  {
    id: 'remove-duplicate-messages',
    label: 'Remove duplicate messages',
    description:
      'Delete the extra copies of messages with identical stored fields, keeping one per chat.',
    destructive: true,
    requiresConfirmation: true,
  },
  {
    id: 'reparse-originals',
    label: 'Reparse original exports',
    description:
      'Rebuild imported chats from the retained original files using the current parser. Overwrites parsed rows.',
    destructive: true,
    requiresConfirmation: true,
  },
]

/**
 * Analyze an archive snapshot. `mediaFiles` is the on-disk baseline: when it
 * is omitted, media presence is unknown and missing-media is reported as 0.
 */
export function analyzeHealth(input: HealthInput): HealthReport {
  const source = input && typeof input === 'object' ? input : ({} as HealthInput)
  const chats = Array.isArray(source.chats) ? source.chats : []
  const messages = Array.isArray(source.messages) ? source.messages : []
  const parseWarnings = Array.isArray(source.parseWarnings)
    ? source.parseWarnings
    : []

  let mediaReferences = 0
  let missingMedia = 0
  const missingSamples: string[] = []
  const seenMessages = new Set<string>()
  let duplicateMessages = 0

  const baseline: Set<string> | null = Array.isArray(source.mediaFiles)
    ? new Set(source.mediaFiles.map((f) => basename(text(f)).toLowerCase()))
    : null

  for (const raw of messages) {
    const msg = raw && typeof raw === 'object' ? raw : null
    if (!msg) continue
    const key = fingerprint(msg as HealthInput['messages'][number])
    if (seenMessages.has(key)) duplicateMessages++
    else seenMessages.add(key)

    const mediaPath = text((msg as { mediaPath?: unknown }).mediaPath)
    const mediaName = text((msg as { mediaName?: unknown }).mediaName)
    if (!mediaPath && !mediaName) continue
    mediaReferences++
    if (
      baseline !== null &&
      mediaPath !== '' &&
      !baseline.has(basename(mediaPath).toLowerCase())
    ) {
      missingMedia++
      if (missingSamples.length < 5) missingSamples.push(basename(mediaPath))
    }
  }

  const mediaGroups = new Map<string, number>()
  for (const raw of Array.isArray(source.mediaFiles) ? source.mediaFiles : []) {
    const name = stripNumericSuffix(basename(text(raw)).toLowerCase())
    if (!name) continue
    mediaGroups.set(name, (mediaGroups.get(name) ?? 0) + 1)
  }
  let duplicateMediaFiles = 0
  for (const count of mediaGroups.values()) {
    if (count > 1) duplicateMediaFiles += count - 1
  }

  const issues: HealthIssue[] = []
  if (missingMedia > 0) {
    issues.push({
      code: 'media.missing',
      severity: 'error',
      message: `${missingMedia} referenced media file${missingMedia === 1 ? '' : 's'} are missing from storage`,
      count: missingMedia,
      detail: missingSamples.join(', '),
    })
  }
  if (duplicateMessages > 0) {
    issues.push({
      code: 'messages.duplicate',
      severity: 'warning',
      message: `${duplicateMessages} duplicate message${duplicateMessages === 1 ? '' : 's'} detected by stored fields`,
      count: duplicateMessages,
    })
  }
  if (duplicateMediaFiles > 0) {
    issues.push({
      code: 'media.duplicate',
      severity: 'warning',
      message: `${duplicateMediaFiles} duplicate media file${duplicateMediaFiles === 1 ? '' : 's'} detected`,
      count: duplicateMediaFiles,
    })
  }
  if (parseWarnings.length > 0) {
    issues.push({
      code: 'parse.warnings',
      severity: 'warning',
      message: `${parseWarnings.length} parser warning${parseWarnings.length === 1 ? '' : 's'} recorded on import`,
      count: parseWarnings.length,
      detail: parseWarnings[0]?.message,
    })
  }
  if (issues.length === 0) {
    issues.push({
      code: 'health.ok',
      severity: 'info',
      message: 'No archive integrity issues detected',
    })
  }

  const hasError = issues.some((i) => i.severity === 'error')
  const hasWarning = issues.some((i) => i.severity === 'warning')
  const integrityStatus: HealthReport['integrityStatus'] = hasError
    ? 'error'
    : hasWarning
      ? 'warning'
      : 'ok'

  return {
    generatedAt: new Date().toISOString(),
    chats: chats.length,
    messages: messages.length,
    mediaReferences,
    missingMedia,
    duplicateMessages,
    duplicateMediaFiles,
    parseWarnings: parseWarnings.length,
    integrityStatus,
    lastSuccessfulImport: text(source.lastImportAt) || null,
    lastVerifiedBackup: text(source.lastVerifiedBackup) || null,
    storageBytes:
      typeof source.storageBytes === 'number' && Number.isFinite(source.storageBytes)
        ? source.storageBytes
        : 0,
    issues,
    repairs: REPAIRS.map((action) => ({ ...action })),
  }
}
