/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import {
  buildPreview,
  guessTitleFromFilename,
  isMediaFilename,
  parseWhatsAppText,
  typeFromFilename,
} from '../whatsapp-parser'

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

const ANDROID = [
  '12/03/2024, 14:23 - John Doe: hello',
  '13/03/2024, 14:24 - Jane Doe: a multiline',
  'second line of the message',
  '15/06/2024, 9:05 PM - John Doe: evening',
].join('\n')

describe('parseWhatsAppText — backward compatibility', () => {
  test('legacy Android/iOS fixtures keep their exact output', () => {
    const result = parseWhatsAppText(ANDROID)
    expect(result.messages.map((m) => [m.sender, m.body, m.type])).toEqual([
      ['John Doe', 'hello', 'text'],
      ['Jane Doe', 'a multiline\nsecond line of the message', 'text'],
      ['John Doe', 'evening', 'text'],
    ])
    expect(result.messages.map((m) => m.ts.toISOString())).toEqual([
      localIso(2024, 3, 12, 14, 23),
      localIso(2024, 3, 13, 14, 24),
      localIso(2024, 6, 15, 21, 5),
    ])
    expect(result.participants).toEqual(['John Doe', 'Jane Doe'])
    expect(result.isGroup).toBe(false)
    expect(result.dateOrder).toBe('dmy')
    expect(result.detectedFormat.order).toBe('dmy')
  })

  test('iOS bracketed timestamps with seconds still parse', () => {
    const result = parseWhatsAppText('[12/03/2024, 14:23:11] Alice: hi there')
    expect(result.messages).toHaveLength(1)
    expect(result.messages[0].sender).toBe('Alice')
    expect(result.messages[0].body).toBe('hi there')
    expect(result.messages[0].ts.toISOString()).toBe(localIso(2024, 3, 12, 14, 23, 11))
    expect(result.detectedFormat.hasSeconds).toBe(true)
  })

  test('system rows, reactions, replies, polls and media classification intact', () => {
    const text = [
      '12/03/2024, 14:23 - John: original body',
      '12/03/2024, 14:24 - Jane: reacted 👍 to "original body"',
      '12/03/2024, 14:25 - John: [Replied to Jane: quoted text] answer',
      '12/03/2024, 14:26 - John: poll: lunch?',
      'Pizza: 3 votes',
      'Salad: 1 vote',
      '12/03/2024, 14:27 - Jane: photo.jpg (file attached)',
      '12/03/2024, 14:28 - John left the group',
    ].join('\n')
    const result = parseWhatsAppText(text)
    const msgs = result.messages

    const original = msgs.find((m) => m.body === 'original body')
    expect(original?.reactions).toEqual({ '👍': ['Jane'] })
    expect(msgs.some((m) => m.body === 'reacted 👍 to "original body"')).toBe(false)

    const reply = msgs.find((m) => m.body === 'answer')
    expect(reply?.replyQuote).toEqual({ sender: 'Jane', body: 'quoted text' })

    const poll = msgs.find((m) => m.type === 'poll')
    expect(poll?.body).toBe('lunch?')
    expect(poll?.pollOptions).toEqual(['Pizza', 'Salad'])

    const photo = msgs.find((m) => m.mediaName === 'photo.jpg')
    expect(photo?.type).toBe('image')

    const system = msgs.find((m) => m.type === 'system')
    expect(system?.body).toContain('left the group')
    expect(result.isGroup).toBe(true)
  })

  test('helper exports used by the UI are unchanged', () => {
    expect(typeFromFilename('voice.opus')).toBe('audio')
    expect(isMediaFilename('doc.pdf')).toBe(true)
    expect(buildPreview({ body: 'a\nb', type: 'text' })).toBe('a b')
    expect(buildPreview({ body: '', type: 'image' })).toBe('Photo')
    expect(guessTitleFromFilename('WhatsApp Chat with X/Foo.txt')).toBe('Foo')
  })
})

describe('parseWhatsAppText — datetime overrides', () => {
  test('ambiguous DMY vs MDY and explicit dateFormat override', () => {
    const ambiguous = parseWhatsAppText('03/04/2024, 10:00 - A: x')
    expect(ambiguous.dateOrder).toBe('dmy')
    expect(ambiguous.ambiguousDates).toBe(1)
    expect(ambiguous.messages[0].ts.toISOString()).toBe(localIso(2024, 4, 3, 10, 0))
    expect(ambiguous.warnings.some((w) => w.code === 'date.ambiguous')).toBe(true)

    const mdy = parseWhatsAppText('03/04/2024, 10:00 - A: x', {
      dateFormat: 'MM/DD/YYYY',
    })
    expect(mdy.dateOrder).toBe('mdy')
    expect(mdy.ambiguousDates).toBe(0)
    expect(mdy.messages[0].ts.toISOString()).toBe(localIso(2024, 3, 4, 10, 0))
    expect(mdy.warnings.some((w) => w.code === 'date.ambiguous')).toBe(false)

    const forced = parseWhatsAppText('03/04/2024, 10:00 - A: x', { dayFirst: false })
    expect(forced.messages[0].ts.toISOString()).toBe(localIso(2024, 3, 4, 10, 0))

    const decisive = parseWhatsAppText('04/25/2024, 10:00 - A: x')
    expect(decisive.dateOrder).toBe('mdy')
    expect(decisive.messages[0].ts.toISOString()).toBe(localIso(2024, 4, 25, 10, 0))
  })

  test('two-digit years, Unicode digits and RTL marks', () => {
    const shortYear = parseWhatsAppText('12/03/24, 14:23 - A: x')
    expect(shortYear.messages[0].ts.toISOString()).toBe(localIso(2024, 3, 12, 14, 23))

    const unicode = parseWhatsAppText(
      '\u200E١٢/٠٣/٢٠٢٤، ١٤:٢٣\u200F - علي: مرحبا'
    )
    expect(unicode.messages[0].sender).toBe('علي')
    expect(unicode.messages[0].body).toBe('مرحبا')
    expect(unicode.messages[0].ts.toISOString()).toBe(localIso(2024, 3, 12, 14, 23))
  })

  test('separators, month names and yearless lines with defaultYear', () => {
    for (const line of [
      '12.03.2024, 14:23 - A: x',
      '12-03-2024, 14:23 - A: x',
      '12 March 2024, 14:23 - A: x',
      'March 12, 2024, 14:23 - A: x',
    ]) {
      const result = parseWhatsAppText(line)
      expect(result.messages, line).toHaveLength(1)
      expect(result.messages[0].ts.toISOString()).toBe(localIso(2024, 3, 12, 14, 23))
    }

    const yearless = parseWhatsAppText('12/03, 14:23 - A: x', { defaultYear: 2018 })
    expect(yearless.messages[0].ts.toISOString()).toBe(localIso(2018, 3, 12, 14, 23))
    expect(yearless.warnings.some((w) => w.code === 'date.year-inferred')).toBe(true)

    const neighbour = parseWhatsAppText(
      ['12/03, 14:23 - A: x', '15/03/2022, 10:00 - B: y'].join('\n')
    )
    expect(neighbour.messages[0].ts.toISOString()).toBe(localIso(2022, 3, 12, 14, 23))
  })

  test('localized AM/PM words yield the right hour', () => {
    const lines = [
      '[15/06/2024, 9:05 सुबह] A: x',
      '[15/06/2024, 9:05 शाम] A: x',
      '[15/06/2024, 9:05 شام] A: x',
      '[15/06/2024, 9:05 மாலை] A: x',
      '[15/06/2024, 9:05 nachm.] A: x',
      '[15/06/2024, 9:05 午後] A: x',
    ]
    const result = parseWhatsAppText(lines.join('\n'))
    expect(result.messages.map((m) => m.ts.getHours())).toEqual([9, 21, 21, 21, 21, 21])
    expect(result.detectedFormat.clock).toBe('12h')
  })

  test('timezone and assumeUtc options change the produced instant', () => {
    const text = '12/03/2024, 14:23 - A: x'
    expect(parseWhatsAppText(text).messages[0].ts.toISOString()).toBe(
      localIso(2024, 3, 12, 14, 23)
    )
    expect(
      parseWhatsAppText(text, { timezone: 'America/New_York' }).messages[0].ts.toISOString()
    ).toBe('2024-03-12T18:23:00.000Z')
    expect(
      parseWhatsAppText(text, { assumeUtc: true }).messages[0].ts.toISOString()
    ).toBe('2024-03-12T14:23:00.000Z')
    expect(parseWhatsAppText(text, { timezone: 'Asia/Kolkata' }).detectedFormat.description).toBe(
      'DD/MM/YYYY · 24h · Asia/Kolkata'
    )
  })

  test('timezone override stays correct across DST', () => {
    const result = parseWhatsAppText(
      ['12/01/2024, 12:00 - A: winter', '12/07/2024, 12:00 - A: summer'].join('\n'),
      { timezone: 'America/New_York' }
    )
    expect(result.messages.map((m) => m.ts.toISOString())).toEqual([
      '2024-01-12T17:00:00.000Z',
      '2024-07-12T16:00:00.000Z',
    ])
  })
})

describe('parseWhatsAppText — preserved lines and warnings', () => {
  test('header / noise / invalid lines are retained verbatim and never become messages', () => {
    const raw = [
      'WhatsApp Chat with Test',
      '',
      '\uFEFF12/03/2024, 14:23 - A: hello',
      '31/02/2024, 10:00 - B: impossible',
      'unattached noise after a valid message',
    ].join('\n')
    const result = parseWhatsAppText(raw)
    expect(result.messages).toHaveLength(1)
    expect(result.messages[0].body).toBe('hello\nunattached noise after a valid message')
    expect(result.unparsedLines).toEqual([
      'WhatsApp Chat with Test',
      '31/02/2024, 10:00 - B: impossible',
    ])
    const codes = result.warnings.map((w) => w.code)
    expect(codes).toContain('line.unparsed')
    expect(codes).toContain('date.invalid')
    expect(result.warnings.find((w) => w.code === 'line.unparsed')?.line).toBe(1)
    expect(result.warnings.find((w) => w.code === 'date.invalid')?.line).toBe(4)
  })

  test('warnings carry 1-based line numbers for ambiguity and inferred years', () => {
    const result = parseWhatsAppText(
      ['03/04/2024, 10:00 - A: x', '12/03, 11:00 - B: y'].join('\n'),
      { defaultYear: 2020 }
    )
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'date.ambiguous', line: 1 }),
        expect.objectContaining({ code: 'date.year-inferred', line: 2 }),
      ])
    )
    expect(result.ambiguousDates).toBe(2)
  })

  test('preserveUnparsed: false suppresses retained lines but keeps diagnostics', () => {
    const result = parseWhatsAppText('Header\n12/03/2024, 14:23 - A: x', {
      preserveUnparsed: false,
    })
    expect(result.unparsedLines).toEqual([])
    expect(result.warnings.some((w) => w.code === 'line.unparsed')).toBe(true)
    expect(result.messages).toHaveLength(1)
  })
})

describe('parseWhatsAppText — localized group notices', () => {
  test.each([
    'Alice created group "Test"',
    'Alice joined using this group invite link',
    'Alice changed the subject to "News"',
    'Alice ने ग्रुप बनाया "टेस्ट"',
    'Ali نے گروپ بنایا "ٹیسٹ"',
    'अलिस ने विषय बदला "News"',
    'அலிச் குழு உருவாக்கப்பட்டது "டெஸ்ட்"',
    'Alice hat die Gruppe erstellt',
  ])('system notice "%s" marks the chat as a group', (notice) => {
    const result = parseWhatsAppText(`12/03/2024, 14:23 - ${notice}`)
    expect(result.messages[0].type).toBe('system')
    expect(result.messages[0].sender).toBeNull()
    expect(result.isGroup).toBe(true)
  })

  test('a single sender with no notice is not a group', () => {
    const result = parseWhatsAppText('12/03/2024, 14:23 - Alice: hi')
    expect(result.isGroup).toBe(false)
  })
})
