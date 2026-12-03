/**
 * Local-only performance timestamps. No message text, filenames, credentials
 * or device identifiers are ever recorded.
 */

export interface PerfEntry {
  task: string
  ms: number
  at: string
}

const KEY = 'wa-viewer:perf-log:v1'
const MAX_ENTRIES = 100

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function recordTask(task: string, ms: number): void {
  const s = storage()
  if (!s || !Number.isFinite(ms) || ms < 0) return
  try {
    const entries = getTaskLog()
    entries.push({ task: task.slice(0, 40), ms: Math.round(ms), at: new Date().toISOString() })
    s.setItem(KEY, JSON.stringify(entries.slice(-MAX_ENTRIES)))
  } catch {
    /* diagnostics are best-effort */
  }
}

export function getTaskLog(): PerfEntry[] {
  const s = storage()
  if (!s) return []
  try {
    const raw = s.getItem(KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((e) => e && typeof e.task === 'string' && typeof e.ms === 'number')
      .slice(-MAX_ENTRIES)
  } catch {
    return []
  }
}

export interface SanitizedReportInput {
  appVersion: string
  storageEngine: string
  chats: number
  messages: number
  databaseBytes: number
  cacheBytes: number
  quotaBytes: number
  lastImportAt: string | null
  lastVerifiedBackup: string | null
}

/** Build a report containing counts and timings only — never user content. */
export function buildSanitizedReport(input: SanitizedReportInput): string {
  return JSON.stringify(
    {
      kind: 'wa-archiver-diagnostics',
      schema: 1,
      generatedAt: new Date().toISOString(),
      appVersion: input.appVersion,
      storageEngine: input.storageEngine,
      counts: {
        chats: input.chats,
        messages: input.messages,
      },
      sizes: {
        databaseBytesEstimated: Math.round(input.databaseBytes),
        cacheBytes: Math.round(input.cacheBytes),
        quotaBytes: Math.round(input.quotaBytes),
      },
      events: {
        lastImportAt: input.lastImportAt,
        lastVerifiedBackup: input.lastVerifiedBackup,
      },
      recentTasks: getTaskLog().map((e) => ({ task: e.task, ms: e.ms, at: e.at })),
      note: 'No message text, filenames, credentials or personal data are included.',
    },
    null,
    2,
  )
}
