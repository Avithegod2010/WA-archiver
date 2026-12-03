/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import {
  describeTimestampFormat,
  detectTimestampFormat,
  normalizeUnicodeDigits,
  parseTimestampLine,
  stripDirectionalMarks,
  zonedTimeToUtc,
} from './datetime'
import type { DetectedTimestampFormat, TimestampParseOptions } from './types'

function localIso(
  y: number,
  m: number,
  d: number,
  h: number,
  min: number,
  s = 0
): string {
  return new Date(y, m - 1, d, h, min, s).toISOString()
}

function parsed(line: string, options: TimestampParseOptions = {}) {
  const format = detectTimestampFormat([line], options)
  return { format, value: parseTimestampLine(line, format, options) }
}

describe('normalizeUnicodeDigits', () => {
  test('converts the specific digit scripts called out in the spec', () => {
    expect(normalizeUnicodeDigits('١٢/٠٣/٢٠٢٤')).toBe('12/03/2024') // Arabic-Indic
    expect(normalizeUnicodeDigits('۱۲/۰۳/۲۰۲۴')).toBe('12/03/2024') // Extended Arabic
    expect(normalizeUnicodeDigits('१२/०३/२०२४')).toBe('12/03/2024') // Devanagari
    expect(normalizeUnicodeDigits('１２/０３/２０２４')).toBe('12/03/2024') // fullwidth
  })

  test('handles mixed scripts and general Nd blocks via property escapes', () => {
    expect(normalizeUnicodeDigits('١2/0३/20٢٤')).toBe('12/03/2024')
    expect(normalizeUnicodeDigits('௧௨/௦௩')).toBe('12/03')
    expect(normalizeUnicodeDigits('𝟙𝟚')).toBe('12')
    expect(normalizeUnicodeDigits('')).toBe('')
  })

  test('leaves ASCII and non-digits untouched', () => {
    expect(normalizeUnicodeDigits('12/03/2024, 14:23 - John: hi 👍')).toBe(
      '12/03/2024, 14:23 - John: hi 👍'
    )
  })
})

describe('stripDirectionalMarks', () => {
  test('removes every invisible bidi mark WhatsApp injects', () => {
    const input =
      '\uFEFF\u061C\u200E[12/03/2024, 14:23]\u200F\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069 John'
    expect(stripDirectionalMarks(input)).toBe('[12/03/2024, 14:23] John')
  })

  test('does not alter visible text', () => {
    expect(stripDirectionalMarks('مرحبا שלום hello')).toBe('مرحبا שלום hello')
  })
})

describe('detectTimestampFormat', () => {
  test('Android DMY numeric format', () => {
    const format = detectTimestampFormat(['12/03/2024, 14:23 - John: hi'])
    expect(format.order).toBe('dmy')
    expect(format.separator).toBe('/')
    expect(format.clock).toBe('24h')
    expect(format.hasSeconds).toBe(false)
    expect(format.yearFormat).toBe('yyyy')
    expect(format.description).toBe('DD/MM/YYYY · 24h · device time')
  })

  test('unambiguous day > 12 gives high confidence DMY', () => {
    const format = detectTimestampFormat(['25/03/2024, 14:23 - John: hi'])
    expect(format.order).toBe('dmy')
    expect(format.confidence).toBe('high')
    expect(format.ambiguousDates).toBe(0)
  })

  test('unambiguous month > 12 gives MDY', () => {
    const format = detectTimestampFormat(['03/25/2024, 14:23 - John: hi'])
    expect(format.order).toBe('mdy')
    expect(format.description).toBe('MM/DD/YYYY · 24h · device time')
    expect(format.confidence).toBe('high')
  })

  test('iOS seconds and 12h markers are recorded', () => {
    const ios = detectTimestampFormat(['[12/03/2024, 14:23:11] John: hi'])
    expect(ios.hasSeconds).toBe(true)
    expect(ios.clock).toBe('24h')
    const twelve = detectTimestampFormat(['[15/06/2024, 9:05 PM] John: hi'])
    expect(twelve.clock).toBe('12h')
    expect(twelve.description).toBe('DD/MM/YYYY · 12h · device time')
  })

  test('separator detection covers / . - and mixed', () => {
    expect(detectTimestampFormat(['12.03.2024, 14:23 - A: x']).separator).toBe('.')
    expect(detectTimestampFormat(['12-03-2024, 14:23 - A: x']).separator).toBe('-')
    expect(
      detectTimestampFormat([
        '12/03/2024, 14:23 - A: x',
        '13.03.2024, 14:23 - A: y',
      ]).separator
    ).toBe('mixed')
  })

  test('YYYY-MM-DD is detected as ymd', () => {
    const format = detectTimestampFormat(['2024-03-12, 14:23 - A: x'])
    expect(format.order).toBe('ymd')
    expect(format.description).toBe('YYYY-MM-DD · 24h · device time')
  })

  test('counts ambiguous dates and reports medium confidence', () => {
    const format = detectTimestampFormat([
      '12/03/2024, 14:23 - A: x',
      '03/04/2024, 14:23 - A: y',
      '04/05/2024, 14:23 - A: z',
    ])
    expect(format.ambiguousDates).toBe(3)
    expect(format.confidence).toBe('medium')
  })

  test('dayFirst / dateFormat / timezone overrides are reflected', () => {
    const line = '03/04/2024, 14:23 - A: x'
    expect(detectTimestampFormat([line], { dayFirst: false }).order).toBe('mdy')
    expect(detectTimestampFormat([line], { dateFormat: 'MM/DD/YYYY' }).order).toBe(
      'mdy'
    )
    expect(detectTimestampFormat([line], { dateFormat: 'DD/MM/YYYY' }).order).toBe(
      'dmy'
    )
    const zoned = detectTimestampFormat([line], { timezone: 'Asia/Kolkata' })
    expect(zoned.timezone).toBe('Asia/Kolkata')
    expect(zoned.description).toBe('DD/MM/YYYY · 24h · Asia/Kolkata')
  })

  test('empty / malformed input never throws and stays permissive', () => {
    const empty = detectTimestampFormat([])
    expect(empty.separator).toBe('unknown')
    expect(empty.clock).toBe('unknown')
    expect(empty.yearFormat).toBe('unknown')
    expect(empty.confidence).toBe('low')
    const junk = detectTimestampFormat(['hello world', '', 'not a timestamp'])
    expect(junk.description).toBe('DD/MM/YYYY · 24h · device time')
  })
})

describe('parseTimestampLine', () => {
  test('Android and iOS shapes produce local dates and the correct rest', () => {
    const android = parsed('12/03/2024, 14:23 - John Doe: hello')
    expect(android.value?.matched).toBe('12/03/2024, 14:23')
    expect(android.value?.rest).toBe('John Doe: hello')
    expect(android.value?.date.toISOString()).toBe(localIso(2024, 3, 12, 14, 23))

    const ios = parsed('[12/03/2024, 14:23:11] John Doe: hi')
    expect(ios.value?.matched).toBe('[12/03/2024, 14:23:11]')
    expect(ios.value?.rest).toBe('John Doe: hi')
    expect(ios.value?.date.toISOString()).toBe(localIso(2024, 3, 12, 14, 23, 11))
  })

  test('English 12-hour clocks handle noon and midnight', () => {
    expect(parsed('[15/06/2024, 9:05 AM] A: x').value?.date.toISOString()).toBe(
      localIso(2024, 6, 15, 9, 5)
    )
    expect(parsed('[15/06/2024, 9:05 PM] A: x').value?.date.toISOString()).toBe(
      localIso(2024, 6, 15, 21, 5)
    )
    expect(parsed('[15/06/2024, 12:00 AM] A: x').value?.date.toISOString()).toBe(
      localIso(2024, 6, 15, 0, 0)
    )
    expect(parsed('[15/06/2024, 12:30 PM] A: x').value?.date.toISOString()).toBe(
      localIso(2024, 6, 15, 12, 30)
    )
    expect(parsed('[15/06/2024, 9:05 p.m.] A: x').value?.date.toISOString()).toBe(
      localIso(2024, 6, 15, 21, 5)
    )
  })

  test('localized AM/PM words across hi, ur, mr, ta, de, zh and ja', () => {
    const amMarkers = [
      'सुबह', 'प्रात:', 'صبح', 'सकाळी', 'காலை', 'vorm.', '上午', '午前',
    ]
    const pmMarkers = [
      'सायं', 'शाम', 'شام', 'सायंकाळी', 'மாலை', 'nachm.', '下午', '午後',
    ]
    for (const marker of amMarkers) {
      const line = `[15/06/2024, 9:05 ${marker}] A: x`
      expect(parsed(line).value?.date.toISOString(), `AM ${marker}`).toBe(
        localIso(2024, 6, 15, 9, 5)
      )
    }
    for (const marker of pmMarkers) {
      const line = `[15/06/2024, 9:05 ${marker}] A: x`
      expect(parsed(line).value?.date.toISOString(), `PM ${marker}`).toBe(
        localIso(2024, 6, 15, 21, 5)
      )
    }
  })

  test('Unicode digits plus RTL marks are normalized before matching', () => {
    const line = '\u200E١٢/٠٣/٢٠٢٤، ١٤:٢٣\u200F - Ali: مرحبا'
    const value = parsed(line).value
    expect(value?.date.toISOString()).toBe(localIso(2024, 3, 12, 14, 23))
    expect(value?.rest).toBe('Ali: مرحبا')
  })

  test('all three separators parse identically', () => {
    for (const line of [
      '12/03/2024, 14:23 - A: x',
      '12.03.2024, 14:23 - A: x',
      '12-03-2024, 14:23 - A: x',
    ]) {
      expect(parsed(line).value?.date.toISOString()).toBe(
        localIso(2024, 3, 12, 14, 23)
      )
    }
  })

  test('full and abbreviated English month names parse', () => {
    for (const line of [
      '12 March 2024, 14:23 - A: x',
      '12 Mar 2024, 14:23 - A: x',
      'March 12, 2024, 14:23 - A: x',
      'Mar 12 2024, 14:23 - A: x',
      '10 September 2024, 08:00 - A: x',
    ]) {
      const value = parsed(line).value
      expect(value, line).not.toBeNull()
      expect(value?.ambiguous).toBe(false)
    }
    expect(parsed('12 March 2024, 14:23 - A: x').value?.date.toISOString()).toBe(
      localIso(2024, 3, 12, 14, 23)
    )
    expect(parsed('March 12, 2024, 14:23 - A: x').value?.date.toISOString()).toBe(
      localIso(2024, 3, 12, 14, 23)
    )
    expect(parsed('10 September 2024, 08:00 - A: x').value?.date.toISOString()).toBe(
      localIso(2024, 9, 10, 8, 0)
    )
  })

  test('two-digit years map to 20xx exactly like the legacy parser', () => {
    const value = parsed('12/03/24, 14:23 - A: x')
    expect(value.value?.date.toISOString()).toBe(localIso(2024, 3, 12, 14, 23))
    expect(value.format.yearFormat).toBe('yy')
  })

  test('missing years use defaultYear or a neighbouring dated line', () => {
    const line = '12/03, 14:23 - A: x'
    const value = parsed(line, { defaultYear: 2020 })
    expect(value.value?.date.toISOString()).toBe(localIso(2020, 3, 12, 14, 23))
    expect(value.value?.yearInferred).toBe(true)

    const lines = ['12/03, 14:23 - A: x', '15/03/2023, 10:00 - B: y']
    const format = detectTimestampFormat(lines)
    const inferred = parseTimestampLine(lines[0], format, { defaultYear: 2019 })
    expect(inferred?.date.toISOString()).toBe(localIso(2019, 3, 12, 14, 23))
    const neighbour = parseTimestampLine(lines[0], format)
    expect(neighbour?.date.toISOString()).toBe(localIso(2023, 3, 12, 14, 23))
  })

  test('explicit dateFormat and dayFirst overrides take effect', () => {
    const line = '03/04/2024, 14:23 - A: x'
    expect(parsed(line, { dateFormat: 'MM/DD/YYYY' }).value?.date.toISOString()).toBe(
      localIso(2024, 3, 4, 14, 23)
    )
    expect(parsed(line, { dateFormat: 'DD/MM/YYYY' }).value?.date.toISOString()).toBe(
      localIso(2024, 4, 3, 14, 23)
    )
    expect(parsed(line, { dayFirst: false }).value?.date.toISOString()).toBe(
      localIso(2024, 3, 4, 14, 23)
    )
    expect(parsed(line, { dayFirst: true }).value?.date.toISOString()).toBe(
      localIso(2024, 4, 3, 14, 23)
    )
    const iso = '2024-03-12, 14:23 - A: x'
    expect(parsed(iso, { dateFormat: 'YYYY-MM-DD' }).value?.date.toISOString()).toBe(
      localIso(2024, 3, 12, 14, 23)
    )
  })

  test('IANA timezone override applies the correct DST offset', () => {
    const winter = parsed('03/01/2024, 12:00 - A: x', {
      timezone: 'America/New_York',
    })
    expect(winter.value?.date.toISOString()).toBe('2024-01-03T17:00:00.000Z')
    const summer = parsed('03/07/2024, 12:00 - A: x', {
      timezone: 'America/New_York',
    })
    expect(summer.value?.date.toISOString()).toBe('2024-07-03T16:00:00.000Z')
    const kolkata = parsed('12/03/2024, 12:00 - A: x', {
      timezone: 'Asia/Kolkata',
    })
    expect(kolkata.value?.date.toISOString()).toBe('2024-03-12T06:30:00.000Z')
  })

  test('assumeUtc overrides device local time and any timezone', () => {
    expect(
      parsed('12/03/2024, 14:23 - A: x', { assumeUtc: true }).value?.date.toISOString()
    ).toBe('2024-03-12T14:23:00.000Z')
    expect(
      parsed('12/03/2024, 14:23 - A: x', {
        assumeUtc: true,
        timezone: 'America/New_York',
      }).value?.date.toISOString()
    ).toBe('2024-03-12T14:23:00.000Z')
  })

  test('ambiguity flag follows the resolved order', () => {
    expect(parsed('12/03/2024, 14:23 - A: x').value?.ambiguous).toBe(true)
    expect(parsed('25/03/2024, 14:23 - A: x').value?.ambiguous).toBe(false)
    expect(
      parsed('12/03/2024, 14:23 - A: x', { dayFirst: false }).value?.ambiguous
    ).toBe(false)
    expect(
      parsed('12/03/2024, 14:23 - A: x', { dateFormat: 'DD/MM/YYYY' }).value?.ambiguous
    ).toBe(false)
  })

  test('malformed and impossible timestamps return null without throwing', () => {
    expect(parsed('31/02/2024, 14:23 - A: x').value).toBeNull()
    expect(parsed('13/13/2024, 14:23 - A: x').value).toBeNull()
    expect(parsed('12/03/2024, 25:00 - A: x').value).toBeNull()
    expect(parsed('12/03/2024, 14:99 - A: x').value).toBeNull()
    expect(parsed('not a timestamp').value).toBeNull()
    expect(parsed('').value).toBeNull()
  })
})

describe('zonedTimeToUtc', () => {
  test('null timezone keeps the legacy device-local interpretation', () => {
    const date = zonedTimeToUtc(
      { y: 2024, m: 3, d: 12, h: 14, min: 23, s: 0 },
      null
    )
    expect(date?.toISOString()).toBe(localIso(2024, 3, 12, 14, 23))
  })

  test('assumeUtc interprets the wall clock as UTC', () => {
    expect(
      zonedTimeToUtc({ y: 2024, m: 3, d: 12, h: 14, min: 23, s: 0 }, null, true)?.toISOString()
    ).toBe('2024-03-12T14:23:00.000Z')
  })

  test('IANA zones are correct on both sides of a DST change', () => {
    expect(
      zonedTimeToUtc({ y: 2024, m: 1, d: 15, h: 12, min: 0, s: 0 }, 'America/New_York')?.toISOString()
    ).toBe('2024-01-15T17:00:00.000Z')
    expect(
      zonedTimeToUtc({ y: 2024, m: 7, d: 15, h: 12, min: 0, s: 0 }, 'America/New_York')?.toISOString()
    ).toBe('2024-07-15T16:00:00.000Z')
    expect(
      zonedTimeToUtc({ y: 2024, m: 1, d: 15, h: 12, min: 0, s: 0 }, 'Asia/Tokyo')?.toISOString()
    ).toBe('2024-01-15T03:00:00.000Z')
  })

  test('invalid zone or impossible wall time returns null', () => {
    expect(
      zonedTimeToUtc({ y: 2024, m: 1, d: 15, h: 12, min: 0, s: 0 }, 'Not/AZone')
    ).toBeNull()
    expect(
      zonedTimeToUtc({ y: 2024, m: 2, d: 30, h: 12, min: 0, s: 0 }, null)
    ).toBeNull()
    expect(
      zonedTimeToUtc({ y: 2024, m: 1, d: 15, h: 25, min: 0, s: 0 }, 'UTC')
    ).toBeNull()
  })
})

describe('describeTimestampFormat', () => {
  test('renders a short human-readable description', () => {
    const make = (overrides: Partial<DetectedTimestampFormat>): DetectedTimestampFormat => ({
      order: 'dmy',
      separator: '/',
      clock: '24h',
      hasSeconds: false,
      yearFormat: 'yyyy',
      timezone: null,
      locale: null,
      ambiguousDates: 0,
      confidence: 'high',
      description: '',
      ...overrides,
    })
    expect(describeTimestampFormat(make({}))).toBe('DD/MM/YYYY · 24h · device time')
    expect(
      describeTimestampFormat(make({ order: 'mdy', separator: '-', clock: '12h' }))
    ).toBe('MM-DD-YYYY · 12h · device time')
    expect(
      describeTimestampFormat(make({ order: 'ymd', separator: '-', timezone: 'UTC' }))
    ).toBe('YYYY-MM-DD · 24h · UTC')
    expect(
      describeTimestampFormat(make({ yearFormat: 'missing', separator: '.' }))
    ).toBe('DD.MM · 24h · device time')
  })
})
