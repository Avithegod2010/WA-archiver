/**
 * Dependency-free, isomorphic date/time engine for WhatsApp transcript lines.
 *
 * Runs in the browser, Node/Bun and inside a Web Worker. The only
 * environment facility used is `Intl` (for IANA timezone offsets).
 *
 * The default behaviour is intentionally identical to the legacy parser:
 * DMY order, device local time, seconds default to zero, two-digit years
 * map to 20xx.
 */

import type {
  DetectedTimestampFormat,
  ParsedTimestamp,
  TimestampParseOptions,
} from './types'

type Order = DetectedTimestampFormat['order']
type Separator = DetectedTimestampFormat['separator']
type Wall = { y: number; m: number; d: number; h: number; min: number; s: number }

/** Extra, non-contract metadata carried between detection and parsing. */
interface InternalFormat extends DetectedTimestampFormat {
  __inferredYear?: number
  __dateFormat?: string
  __dayFirst?: boolean
}

interface DateFormatInfo {
  order: Order
  separator: Separator
  yearFormat?: 'yyyy' | 'yy'
}

// ---------------------------------------------------------------------------
// Unicode helpers
// ---------------------------------------------------------------------------

/** Visible/format characters WhatsApp injects around timestamps and names. */
const DIRECTIONAL_RE = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g

/** Known "zero" code points for every Unicode Nd decimal-digit block. */
const ND_ZEROS = [
  0x0030, 0x0660, 0x06F0, 0x07C0, 0x0966, 0x09E6, 0x0A66, 0x0AE6,
  0x0B66, 0x0BE6, 0x0C66, 0x0CE6, 0x0D66, 0x0DE6, 0x0E50, 0x0ED0,
  0x0F20, 0x1040, 0x1090, 0x17E0, 0x1810, 0x1946, 0x19D0, 0x1A80,
  0x1A90, 0x1B50, 0x1BB0, 0x1C40, 0x1C50, 0xA620, 0xA8D0, 0xA900,
  0xA9D0, 0xA9F0, 0xAA50, 0xABF0, 0xFF10, 0x104A0, 0x10D30, 0x11066,
  0x110F0, 0x11136, 0x111D0, 0x112F0, 0x11450, 0x114D0, 0x11650,
  0x116C0, 0x11730, 0x118E0, 0x11950, 0x11C50, 0x11D50, 0x11DA0,
  0x16A60, 0x16AC0, 0x16B50, 0x1D7CE, 0x1D7D8, 0x1D7E2, 0x1D7EC,
  0x1D7F6, 0x1E140, 0x1E2F0, 0x1E4F0, 0x1E950,
].sort((a, b) => b - a)

let ndSingle: RegExp | null = null
let ndGlobal: RegExp | null = null
try {
  // Built at runtime so older TS targets do not reject Unicode property escapes.
  ndSingle = new RegExp('\\p{Nd}', 'u')
  ndGlobal = new RegExp('\\p{Nd}', 'gu')
} catch {
  ndSingle = null
  ndGlobal = null
}

function isNdCodePoint(cp: number): boolean {
  if (cp >= 0x30 && cp <= 0x39) return true
  return ndSingle ? ndSingle.test(String.fromCodePoint(cp)) : false
}

function digitToAscii(ch: string): string {
  const cp = ch.codePointAt(0) ?? -1
  if (cp >= 0x30 && cp <= 0x39) return ch
  for (const zero of ND_ZEROS) {
    if (cp >= zero && cp - zero <= 9) return String.fromCharCode(0x30 + (cp - zero))
  }
  // Unknown/future Nd block: find the start of the contiguous run.
  let base = cp
  let steps = 0
  while (steps < 10 && base > 0 && isNdCodePoint(base - 1)) {
    base--
    steps++
  }
  const digit = cp - base
  return digit >= 0 && digit <= 9 ? String.fromCharCode(0x30 + digit) : ch
}

/** Convert every Unicode decimal digit (Arabic-Indic, Devanagari, …) to ASCII. */
export function normalizeUnicodeDigits(input: string): string {
  if (typeof input !== 'string') return ''
  try {
    if (ndGlobal) return input.replace(ndGlobal, digitToAscii)
    // Fallback for runtimes without Unicode property escapes: the common sets.
    return input.replace(/[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\uFF10-\uFF19]/g, digitToAscii)
  } catch {
    return input
  }
}

/** Remove RTL/LTR invisible marks without touching visible text. */
export function stripDirectionalMarks(input: string): string {
  if (typeof input !== 'string') return ''
  return input.replace(DIRECTIONAL_RE, '')
}

// ---------------------------------------------------------------------------
// Timestamp grammar
// ---------------------------------------------------------------------------

const MONTH_NAMES = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
].sort((a, b) => b.length - a.length)

const MONTH_SOURCE = `(?:${MONTH_NAMES.join('|')})`

const MONTH_VALUES: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
}

function monthNumber(raw: string): number {
  return MONTH_VALUES[raw.toLowerCase().slice(0, 3)] ?? NaN
}

/** Localized AM/PM markers seen in real non-English WhatsApp exports. */
const AM_WORDS = [
  'प्रातः', 'प्रात:', 'सुबह', 'सवेरे', 'भोर', // Hindi
  'सकाळी', 'सकाळ', // Marathi
  'صبح', 'فجر', // Urdu
  'காலை', 'காலையில்', // Tamil
  'vormittags', 'vorm.', 'vorm', // German
  '上午', '午前', // Chinese / Japanese
  'ए.एम.', 'एएम',
]

const PM_WORDS = [
  'सायंकाळी', 'सायं', 'सायम', 'दोपहर', 'शाम', 'साँझ', 'रात', 'रात्री', 'दुपारी',
  'شام', 'دوپہر', 'رات', 'عصر', // Urdu
  'மாலை', 'மதியம்', 'இரவு', // Tamil
  'nachmittags', 'nachm.', 'nachm', 'abends', // German
  '下午', '晚上', '午後', '夜', // Chinese / Japanese
  'पी.एम.', 'पीएम',
]

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const ALL_MARKERS = [...new Set([...AM_WORDS, ...PM_WORDS])]
  .sort((a, b) => b.length - a.length)
  .map(escapeRe)
  .join('|')

const LATIN_AMPM = '(?:[AaPp][Mm]|[AaPp]\\.[Mm]\\.?)(?![A-Za-z])'
const MARKER_SOURCE = `(?:${ALL_MARKERS}|${LATIN_AMPM})`

function ampmPart(name: string): string {
  return `(?:\\s*(?<${name}>${MARKER_SOURCE}))?`
}

const PM_RE = new RegExp(
  `^(?:${[...PM_WORDS].map(escapeRe).join('|')}|[Pp][Mm]|[Pp]\\.[Mm]\\.?)$`,
  'i'
)

const DATE_NUMERIC =
  '(?<n1>\\d{1,4})\\s*(?<sep1>[/.\\-])\\s*(?<n2>\\d{1,2})' +
  '(?:\\s*(?<sep2>[/.\\-])\\s*(?<n3>\\d{2,4}))?'
const DATE_DAY_MONTH =
  '(?<dnum>\\d{1,2})\\s+(?<monname>' + MONTH_SOURCE + ')(?:\\s*,?\\s*(?<myear>\\d{2,4}))?'
const DATE_MONTH_DAY =
  '(?<mname>' + MONTH_SOURCE + ')\\s+(?<mday>\\d{1,2})\\s*,?\\s*(?<myear2>\\d{2,4})?'

const TIME_PART = '(?<hh>\\d{1,2}):(?<mi>\\d{2})(?::(?<ss>\\d{2}))?'

const TS_SOURCE =
  '^\\s*(?<core>\\[?\\s*(?:' +
  DATE_NUMERIC + '|' + DATE_DAY_MONTH + '|' + DATE_MONTH_DAY + ')' +
  '\\s*[,،，]?\\s+' + ampmPart('ampre') + TIME_PART + ampmPart('ampost') +
  '\\s*\\]?\\s*)(?:[-\\u2013]\\s*)?'

const TS_RE = new RegExp(TS_SOURCE, 'i')

function dateFormatInfo(pattern?: string): DateFormatInfo | null {
  if (!pattern) return null
  try {
    const cleaned = pattern.replace(/T(?=\s*[Hh])/i, ' ').trim()
    const m = cleaned.match(
      /^\s*([Dd]{1,2}|[Mm]{1,2}|[Yy]{2,4})\s*([/.\-])\s*([Dd]{1,2}|[Mm]{1,2}|[Yy]{2,4})\s*([/.\-])\s*([Dd]{1,2}|[Mm]{1,2}|[Yy]{2,4})/
    )
    if (!m) return null
    const tokens = [m[1].toLowerCase(), m[3].toLowerCase(), m[5].toLowerCase()]
    let order: Order = 'dmy'
    if (tokens[0].startsWith('y')) order = 'ymd'
    else if (tokens[0].startsWith('m')) order = 'mdy'
    const yearToken = tokens.find((token) => token.startsWith('y'))
    return {
      order,
      separator: m[2] as Separator,
      yearFormat: yearToken === 'yy' ? 'yy' : yearToken ? 'yyyy' : undefined,
    }
  } catch {
    return null
  }
}

function inferLocale(marker: string): string | null {
  if (/[\u0900-\u097F]/.test(marker)) return 'hi'
  if (/[\u0600-\u06FF]/.test(marker)) return 'ur'
  if (/[\u0B80-\u0BFF]/.test(marker)) return 'ta'
  if (/上午|下午/.test(marker)) return 'zh'
  if (/午前|午後/.test(marker)) return 'ja'
  if (/vorm|nachm|abends/i.test(marker)) return 'de'
  return null
}

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1)
}

function pickSeparator(counts: Map<string, number>): Separator {
  if (counts.size === 0) return 'unknown'
  if (counts.size > 1) return 'mixed'
  const only = [...counts.keys()][0]
  return only === '/' || only === '.' || only === '-' ? only : 'unknown'
}

function pickYearFormat(counts: { yyyy: number; yy: number; missing: number }) {
  const present = (['yyyy', 'yy', 'missing'] as const).filter((key) => counts[key] > 0)
  if (present.length === 0) return 'unknown' as const
  if (present.length === 1) return present[0]
  return 'mixed' as const
}

/** Inspect a whole transcript (or a sample of its lines) for timestamp shape. */
export function detectTimestampFormat(
  lines: string[],
  options: TimestampParseOptions = {}
): DetectedTimestampFormat {
  const detected: InternalFormat = {
    order: 'dmy',
    separator: 'unknown',
    clock: 'unknown',
    hasSeconds: false,
    yearFormat: 'unknown',
    timezone: options.timezone ?? null,
    locale: options.locale ?? null,
    ambiguousDates: 0,
    confidence: 'low',
    description: '',
  }

  try {
    const info = dateFormatInfo(options.dateFormat)
    const separators = new Map<string, number>()
    const years = { yyyy: 0, yy: 0, missing: 0 }
    let clock12 = 0
    let clock24 = 0
    let withSeconds = 0
    let ambiguous = 0
    let dmyVotes = 0
    let mdyVotes = 0
    let ymdVotes = 0
    let inferredYear: number | null = null
    let locale = options.locale ?? null

    for (const raw of lines) {
      const m = stripDirectionalMarks(normalizeUnicodeDigits(raw)).match(TS_RE)
      if (!m || !m.groups) continue
      const g = m.groups

      if (g.sep1) bump(separators, g.sep1)
      if (g.ss) withSeconds++

      const marker = (g.ampre || g.ampost || '').trim()
      if (marker) {
        clock12++
        if (!options.locale) locale = inferLocale(marker) ?? locale
      } else {
        clock24++
      }

      if (g.n1 !== undefined && g.sep1 !== undefined) {
        const first = Number(g.n1)
        const second = Number(g.n2)
        if (g.n3) {
          if (g.n3.length >= 4) {
            years.yyyy++
            if (inferredYear === null) inferredYear = Number(g.n3)
          } else {
            years.yy++
          }
          if (g.n1.length === 4 && second <= 12 && Number(g.n3) <= 31) ymdVotes++
          else if (first > 12) dmyVotes++
          else if (second > 12) mdyVotes++
          else ambiguous++
        } else {
          years.missing++
          if (first > 12) dmyVotes++
          else if (second > 12) mdyVotes++
          else ambiguous++
        }
      } else if (g.myear || g.myear2) {
        const y = g.myear || (g.myear2 as string)
        if (y.length >= 4) {
          years.yyyy++
          if (inferredYear === null) inferredYear = Number(y)
        } else {
          years.yy++
        }
      } else {
        years.missing++
      }

      if (g.dnum !== undefined) dmyVotes++
      else if (g.mname !== undefined) mdyVotes++
    }

    detected.separator = info ? info.separator : pickSeparator(separators)
    detected.clock = clock12 && clock24 ? 'mixed' : clock12 ? '12h' : clock24 ? '24h' : 'unknown'
    detected.hasSeconds = withSeconds > 0
    detected.yearFormat = info?.yearFormat ?? pickYearFormat(years)
    detected.locale = locale
    detected.ambiguousDates = ambiguous

    if (info) detected.order = info.order
    else if (typeof options.dayFirst === 'boolean') detected.order = options.dayFirst ? 'dmy' : 'mdy'
    else if (ymdVotes > 0 && ymdVotes >= dmyVotes && ymdVotes >= mdyVotes) detected.order = 'ymd'
    else if (mdyVotes > dmyVotes) detected.order = 'mdy'
    else detected.order = 'dmy'

    const decisive = dmyVotes + mdyVotes + ymdVotes > 0
    detected.confidence =
      info || typeof options.dayFirst === 'boolean' || decisive
        ? 'high'
        : ambiguous > 0
          ? 'medium'
          : 'low'

    if (inferredYear !== null) detected.__inferredYear = inferredYear
    detected.__dateFormat = options.dateFormat
    if (typeof options.dayFirst === 'boolean') detected.__dayFirst = options.dayFirst
  } catch {
    // Never throw on malformed input — keep the permissive defaults.
  }

  detected.description = describeTimestampFormat(detected)
  return detected
}

/** Short human-readable interpretation of a detected format. */
export function describeTimestampFormat(format: DetectedTimestampFormat): string {
  try {
    const separator =
      format.separator === 'mixed' || format.separator === 'unknown' ? '/' : format.separator
    const year =
      format.yearFormat === 'yy' ? 'YY' : format.yearFormat === 'missing' ? null : 'YYYY'
    const parts =
      format.order === 'ymd'
        ? ['YYYY', 'MM', 'DD']
        : format.order === 'mdy'
          ? ['MM', 'DD', year]
          : ['DD', 'MM', year]
    const clock = format.clock === '12h' ? '12h' : '24h'
    const zone = format.timezone || 'device time'
    return `${parts.filter(Boolean).join(separator)} · ${clock} · ${zone}`
  } catch {
    return 'DD/MM/YYYY · 24h · device time'
  }
}

// ---------------------------------------------------------------------------
// Timezone conversion
// ---------------------------------------------------------------------------

let cachedZone: string | null = null
let cachedFormatter: Intl.DateTimeFormat | null = null

function zonedParts(date: Date, timeZone: string): Wall | null {
  try {
    if (!cachedFormatter || cachedZone !== timeZone) {
      cachedFormatter = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
      cachedZone = timeZone
    }
    const parts = cachedFormatter.formatToParts(date)
    const value = (type: string): number => {
      const found = parts.find((part) => part.type === type)
      return found ? Number(found.value) : NaN
    }
    const hour = value('hour') === 24 ? 0 : value('hour')
    const result: Wall = {
      y: value('year'), m: value('month'), d: value('day'),
      h: hour, min: value('minute'), s: value('second'),
    }
    return Object.values(result).every(Number.isFinite) ? result : null
  } catch {
    return null
  }
}

function zoneOffsetMs(utcMs: number, timeZone: string): number | null {
  const parts = zonedParts(new Date(utcMs), timeZone)
  if (!parts) return null
  return (
    Date.UTC(parts.y, parts.m - 1, parts.d, parts.h, parts.min, parts.s) - utcMs
  )
}

function sameWall(a: Wall, b: Wall): boolean {
  return (
    a.y === b.y && a.m === b.m && a.d === b.d &&
    a.h === b.h && a.min === b.min && a.s === b.s
  )
}

/**
 * Interpret a wall-clock reading in `timeZone` and return the corresponding
 * instant. `null` timezone means device local time (legacy behaviour);
 * `assumeUtc` treats the reading as UTC.
 */
export function zonedTimeToUtc(
  wall: Wall,
  timeZone: string | null,
  assumeUtc = false
): Date | null {
  try {
    const { y, m, d, h, min, s } = wall
    if (![y, m, d, h, min, s].every(Number.isFinite)) return null

    const local = new Date(y, m - 1, d, h, min, s)
    if (
      Number.isNaN(local.getTime()) ||
      local.getFullYear() !== y || local.getMonth() !== m - 1 ||
      local.getDate() !== d || local.getHours() !== h ||
      local.getMinutes() !== min || local.getSeconds() !== s
    ) {
      return null
    }

    if (assumeUtc || !timeZone) {
      if (!assumeUtc) return local
      const utc = Date.UTC(y, m - 1, d, h, min, s)
      const utcDate = new Date(utc)
      if (
        utcDate.getUTCFullYear() !== y || utcDate.getUTCMonth() !== m - 1 ||
        utcDate.getUTCDate() !== d || utcDate.getUTCHours() !== h ||
        utcDate.getUTCMinutes() !== min || utcDate.getUTCSeconds() !== s
      ) {
        return null
      }
      return utcDate
    }

    const target = Date.UTC(y, m - 1, d, h, min, s)
    let guess = target
    for (let i = 0; i < 4; i++) {
      const offset = zoneOffsetMs(guess, timeZone)
      if (offset === null) return null
      const next = target - offset
      if (next === guess) break
      guess = next
    }

    if (!sameWall(zonedParts(new Date(guess), timeZone) ?? ({} as Wall), wall)) {
      // DST gap/overlap: probe nearby instants for a consistent reading.
      for (const delta of [3600000, -3600000, 86400000, -86400000]) {
        const offset = zoneOffsetMs(target + delta, timeZone)
        if (offset === null) continue
        const candidate = new Date(target - offset)
        if (sameWall(zonedParts(candidate, timeZone) ?? ({} as Wall), wall)) {
          return candidate
        }
      }
    }
    return new Date(guess)
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Single-line parsing
// ---------------------------------------------------------------------------

/** Parse one transcript line into a Date plus the remaining text. */
export function parseTimestampLine(
  line: string,
  format: DetectedTimestampFormat,
  options: TimestampParseOptions = {}
): ParsedTimestamp | null {
  try {
    const clean = stripDirectionalMarks(normalizeUnicodeDigits(line))
    const m = clean.match(TS_RE)
    if (!m || !m.groups) return null
    const g = m.groups
    const internal = format as InternalFormat
    const info = dateFormatInfo(options.dateFormat ?? internal.__dateFormat)

    let order: Order
    if (info) order = info.order
    else if (typeof options.dayFirst === 'boolean') order = options.dayFirst ? 'dmy' : 'mdy'
    else if (typeof internal.__dayFirst === 'boolean') order = internal.__dayFirst ? 'dmy' : 'mdy'
    else order = format.order || 'dmy'

    if (info && g.sep1 && g.sep1 !== info.separator) return null

    let day = NaN
    let month = NaN
    let yearText: string | undefined
    let namedMonth = false

    if (g.n1 !== undefined && g.sep1 !== undefined) {
      const first = Number(g.n1)
      const second = Number(g.n2)
      yearText = g.n3
      if (order === 'ymd' && g.n3 !== undefined) {
        yearText = g.n1
        month = second
        day = Number(g.n3)
      } else if (first > 12) {
        day = first
        month = second
      } else if (second > 12) {
        day = second
        month = first
      } else if (order === 'mdy') {
        day = second
        month = first
      } else {
        day = first
        month = second
      }
    } else if (g.dnum !== undefined && g.monname) {
      day = Number(g.dnum)
      month = monthNumber(g.monname)
      yearText = g.myear
      namedMonth = true
    } else if (g.mname && g.mday !== undefined) {
      month = monthNumber(g.mname)
      day = Number(g.mday)
      yearText = g.myear2
      namedMonth = true
    } else {
      return null
    }

    if (!Number.isFinite(day) || !Number.isFinite(month)) return null
    if (month < 1 || month > 12 || day < 1 || day > 31) return null

    let yearInferred = false
    let year: number
    if (yearText && yearText.length >= 2) {
      year = Number(yearText)
      if (yearText.length === 2) year += 2000
    } else {
      year = options.defaultYear ?? internal.__inferredYear ?? new Date().getFullYear()
      yearInferred = true
    }

    const hh = Number(g.hh)
    const mi = Number(g.mi)
    const ss = g.ss ? Number(g.ss) : 0
    if (!Number.isFinite(hh) || !Number.isFinite(mi) || hh > 23 || mi > 59 || ss > 59) {
      return null
    }

    const marker = (g.ampre || g.ampost || '').trim()
    let hours = hh
    if (marker) {
      const isPM = PM_RE.test(marker) || /^[Pp]/.test(marker)
      if (isPM && hours < 12) hours += 12
      if (!isPM && hours === 12) hours = 0
    }

    const timeZone = options.timezone !== undefined ? options.timezone : format.timezone
    const assumeUtc = options.assumeUtc ?? false
    const wall: Wall = { y: year, m: month, d: day, h: hours, min: mi, s: ss }
    let date = zonedTimeToUtc(wall, timeZone, assumeUtc)
    if (!date && timeZone && !assumeUtc) {
      // Unknown/invalid IANA zone: degrade to device local rather than drop a row.
      date = zonedTimeToUtc(wall, null, false)
    }
    if (!date) return null

    const ambiguous =
      !namedMonth &&
      order !== 'ymd' &&
      !info &&
      typeof options.dayFirst !== 'boolean' &&
      typeof internal.__dayFirst !== 'boolean' &&
      g.n1 !== undefined &&
      g.n2 !== undefined &&
      Number(g.n1) <= 12 &&
      Number(g.n2) <= 12

    return {
      date,
      rest: clean.slice(m[0].length),
      matched: (g.core || m[0]).trim(),
      ambiguous,
      yearInferred,
    }
  } catch {
    return null
  }
}
