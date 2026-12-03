/**
 * Non-destructive redaction previews (v1.14.0).
 *
 * Pure and dependency-free. Every function returns a preview string or a
 * separate result object; NO source message, attachment, archive or original
 * export is ever modified or deleted. Removing hidden metadata (EXIF, GPS,
 * device identifiers, timestamps embedded in media) is BEST-EFFORT ONLY —
 * this module rewrites visible string values in a preview and cannot certify
 * that any output is free of hidden or inferred identifiers. Treat every
 * result as a preview, not as a sanitized original.
 *
 * Redaction is heuristic: the built-in patterns are deliberately conservative
 * and can miss data. Supply explicit `value` rules for names or other content
 * that must be removed, and review the preview before sharing it.
 */

export type RedactionKind =
  | 'name'
  | 'phone'
  | 'email'
  | 'id'
  | 'location'
  | 'attachment'
  | 'message'

export interface RedactionRule {
  kind: RedactionKind
  /** Explicit text to match. Case-insensitive substring for value-based rules. */
  value?: string
  /** Overrides the kind's default placeholder. */
  replacement?: string
}

export interface RedactionChange {
  kind: RedactionKind
  originalLength: number
  replacementLength: number
}

export interface RedactedPreview {
  text: string
  changes: RedactionChange[]
  redactedCount: number
}

export interface RedactionPlan {
  rules: RedactionRule[]
  estimatedRedactions: number
}

/** Input cap for a single text field (2 MB of UTF-16 code units). */
export const MAX_REDACTION_INPUT = 2_000_000
/** Generic fallback placeholder; kind-specific defaults are used when known. */
export const DEFAULT_REPLACEMENT = '[REDACTED]'

const KINDS: RedactionKind[] = [
  'name', 'phone', 'email', 'id', 'location', 'attachment', 'message',
]

const DEFAULT_REPLACEMENTS: Record<RedactionKind, string> = {
  name: '[REDACTED_NAME]',
  phone: '[REDACTED_PHONE]',
  email: '[REDACTED_EMAIL]',
  id: '[REDACTED_ID]',
  location: '[REDACTED_LOCATION]',
  attachment: '[REDACTED_ATTACHMENT]',
  message: '[REDACTED_MESSAGE]',
}

interface Pattern {
  re: RegExp
  /** 0 replaces the whole match; >0 replaces only that capture group. */
  capture: number
}

// Conservative: no generic "person name" guessing. A name needs an explicit
// `value`, or a labelled field such as "Name: Alice".
const PATTERNS: Partial<Record<RedactionKind, Pattern[]>> = {
  phone: [{
    // A leading digit, 5+ separator/digit characters, then a digit; validated
    // as 7+ digits so dates/times such as 14:23 are left alone.
    // Bounded repetition keeps the scan linear on long digit runs.
    re: /\+?\d[\d\s().-]{5,30}\d/g,
    capture: 0,
  }],
  // Leading boundary guard prevents quadratic backtracking on long words.
  email: [{ re: /(?:^|[^\w.+-])([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/gi, capture: 1 }],
  name: [{ re: /\b(?:name|contact|sender|from)\s*[:=]\s*([A-Za-z][A-Za-z'’.\- ]{1,47})/gi, capture: 1 }],
  id: [{
    re: /\b(?:id|nric|ic|passport|account|ssn)\s*[:=#]\s*([A-Z0-9][A-Z0-9-]{3,23})\b/gi,
    capture: 1,
  }],
  location: [
    { re: /[-+]?\d{1,3}\.\d{4,}\s*,\s*[-+]?\d{1,3}\.\d{4,}/g, capture: 0 },
    { re: /\b(?:address|location)\s*[:=]\s*([^\n;]{3,80})/gi, capture: 1 },
  ],
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isPlaceholder(value: string): boolean {
  return value.includes('[REDACTED')
}

function validRule(rule: RedactionRule | null | undefined): rule is RedactionRule {
  return !!rule && KINDS.includes(rule.kind)
}

/**
 * Produce a redacted preview of `text`. The input is never modified; the cap
 * applies to this one field, and anything beyond it is not returned.
 * Hidden metadata removal is best-effort only — see the module header.
 */
export function redactText(
  text: string,
  rules: readonly RedactionRule[] = [],
): RedactedPreview {
  const safeText = typeof text === 'string' ? text.slice(0, MAX_REDACTION_INPUT) : ''
  let out = safeText
  const changes: RedactionChange[] = []
  const list = Array.isArray(rules) ? rules : []

  for (const rule of list) {
    if (!validRule(rule)) continue
    const kind = rule.kind
    const replacement = typeof rule.replacement === 'string'
      ? rule.replacement
      : DEFAULT_REPLACEMENTS[kind]
    const value = typeof rule.value === 'string' ? rule.value : ''

    if (value) {
      if (kind === 'message' || kind === 'attachment') {
        // Exact, case-sensitive string replacement — no fuzzy matching.
        const parts = out.split(value)
        if (parts.length > 1) {
          for (let i = 1; i < parts.length; i += 1) {
            changes.push({
              kind,
              originalLength: value.length,
              replacementLength: replacement.length,
            })
          }
          out = parts.join(replacement)
        }
      } else {
        const re = new RegExp(escapeRegExp(value), 'gi')
        out = out.replace(re, (match) => {
          if (isPlaceholder(match)) return match
          changes.push({
            kind,
            originalLength: match.length,
            replacementLength: replacement.length,
          })
          return replacement
        })
      }
      continue
    }

    for (const { re, capture } of PATTERNS[kind] ?? []) {
      out = out.replace(re, (match, ...args: unknown[]) => {
        const groups = args.slice(0, -2)
        const target = capture > 0 ? String(groups[capture - 1] ?? '') : match
        if (!target || isPlaceholder(target)) return match
        if (kind === 'phone' && (target.match(/\d/g) ?? []).length < 7) return match
        changes.push({
          kind,
          originalLength: target.length,
          replacementLength: replacement.length,
        })
        return capture > 0 ? match.replace(target, replacement) : replacement
      })
    }
  }

  return { text: out, changes, redactedCount: changes.length }
}

/** Dry-run estimate of how many replacements the rules would make. */
export function buildRedactionPlan(
  text: string,
  rules: readonly RedactionRule[] = [],
): RedactionPlan {
  const list = Array.isArray(rules) ? rules.filter(validRule).map((r) => ({ ...r })) : []
  const safeText = typeof text === 'string' ? text.slice(0, MAX_REDACTION_INPUT) : ''
  return { rules: list, estimatedRedactions: redactText(safeText, list).redactedCount }
}

/**
 * Parse JSON, redact every string VALUE recursively, and return new JSON with
 * the same structure. Keys, numbers, booleans and null are preserved; the
 * input string and rules are never mutated. Invalid JSON is returned as-is.
 *
 * Hidden metadata removal is best-effort: review the result before sharing.
 * The original JSON is preserved by the caller — this is a preview only.
 */
export function redactExportJson(
  jsonText: string,
  rules: readonly RedactionRule[] = [],
): string {
  if (typeof jsonText !== 'string') return ''
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    return jsonText
  }

  const transform = (value: unknown): unknown => {
    if (typeof value === 'string') return redactText(value, rules).text
    if (Array.isArray(value)) return value.map(transform)
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {}
      for (const [key, child] of Object.entries(value)) {
        // defineProperty avoids __proto__ pollution from untrusted JSON.
        Object.defineProperty(out, key, {
          value: transform(child),
          enumerable: true,
          writable: true,
          configurable: true,
        })
      }
      return out
    }
    return value
  }

  try {
    return JSON.stringify(transform(parsed), null, 2)
  } catch {
    return jsonText
  }
}

/** Suggest a preview file name without touching the original file. */
export function markRedacted(fileName: string): string {
  const raw = typeof fileName === 'string' ? fileName.replace(/\\/g, '/').split('/').pop() ?? '' : ''
  const name = raw.trim() || 'export'
  return name.startsWith('redacted-') ? name : `redacted-${name}`
}
