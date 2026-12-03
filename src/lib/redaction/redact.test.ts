/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_REPLACEMENT,
  MAX_REDACTION_INPUT,
  buildRedactionPlan,
  markRedacted,
  redactExportJson,
  redactText,
  type RedactionRule,
} from './redact'

describe('redaction previews', () => {
  test('phone and email patterns are conservative and counted', () => {
    const text = 'Call +1 (415) 555-0123 or write to alice@example.com. Meeting 14:23.'
    const out = redactText(text, [{ kind: 'phone' }, { kind: 'email' }])
    expect(out.text).not.toContain('415')
    expect(out.text).not.toContain('example.com')
    expect(out.text).toContain('Meeting 14:23.')
    expect(out.redactedCount).toBe(2)
    expect(out.changes.map((c) => c.kind)).toEqual(['phone', 'email'])
    expect(out.changes[0].originalLength).toBe('+1 (415) 555-0123'.length)
    expect(out.changes[0].replacementLength).toBe('[REDACTED_PHONE]'.length)
  })

  test('explicit values match case-insensitively for names', () => {
    const out = redactText('Alice met alice and ALICE.', [{ kind: 'name', value: 'Alice' }])
    expect(out.text).toBe('[REDACTED_NAME] met [REDACTED_NAME] and [REDACTED_NAME].')
    expect(out.redactedCount).toBe(3)
    const labelled = redactText('Name: Alice Smith', [{ kind: 'name' }])
    expect(labelled.text).toBe('Name: [REDACTED_NAME]')
    const custom = redactText('Alice', [{ kind: 'name', value: 'Alice', replacement: 'X' }])
    expect(custom.text).toBe('X')
    expect(custom.changes[0].replacementLength).toBe(1)
  })

  test('message and attachment rules replace exact strings only', () => {
    const rule: RedactionRule = { kind: 'message', value: 'hunter2' }
    expect(redactText('pass hunter2, not HUNTER2', [rule]).text)
      .toBe('pass [REDACTED_MESSAGE], not HUNTER2')
    expect(redactText('a.jpg and a.jpg', [{ kind: 'attachment', value: 'a.jpg' }]).text)
      .toBe('[REDACTED_ATTACHMENT] and [REDACTED_ATTACHMENT]')
    expect(redactText('nothing here', [rule]).redactedCount).toBe(0)
  })

  test('does not mutate input text or rules', () => {
    const source = '{"name":"Alice","phone":"1234567"}'
    const rules: RedactionRule[] = [{ kind: 'name', value: 'Alice' }, { kind: 'phone' }]
    const snapshot = JSON.parse(source)
    const ruleSnapshot = rules.map((r) => ({ ...r }))
    const result = redactText(source, rules)
    const json = redactExportJson(source, rules)
    expect(source).toBe(JSON.stringify(snapshot))
    expect(JSON.parse(source)).toEqual(snapshot)
    expect(rules).toEqual(ruleSnapshot)
    expect(result.text).not.toBe(source)
    expect(JSON.parse(json).name).toBe('[REDACTED_NAME]')
  })

  test('nested JSON keeps its structure and non-string values', () => {
    const json = JSON.stringify({
      chats: [{
        title: 'Alice',
        messages: [
          { text: 'call 1234567', attachment: { name: 'photo.jpg', note: 'Alice' } },
        ],
      }],
      count: 2,
      ok: true,
      nothing: null,
    })
    const out = redactExportJson(json, [{ kind: 'name', value: 'Alice' }, { kind: 'phone' }])
    const parsed = JSON.parse(out)
    expect(parsed.chats[0].title).toBe('[REDACTED_NAME]')
    expect(parsed.chats[0].messages[0].text).toBe('call [REDACTED_PHONE]')
    expect(parsed.chats[0].messages[0].attachment.name).toBe('photo.jpg')
    expect(parsed.chats[0].messages[0].attachment.note).toBe('[REDACTED_NAME]')
    expect(parsed.count).toBe(2)
    expect(parsed.ok).toBe(true)
    expect(parsed.nothing).toBeNull()
  })

  test('invalid JSON and hostile keys are handled without throwing', () => {
    const broken = '{not json'
    expect(redactExportJson(broken, [{ kind: 'email' }])).toBe(broken)
    const hostile = '{"__proto__":{"polluted":"yes"},"text":"a@b.co"}'
    const out = redactExportJson(hostile, [{ kind: 'email' }])
    expect(JSON.parse(out).text).toBe('[REDACTED_EMAIL]')
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  test('input is capped and plans estimate the same count', () => {
    const huge = `${'x'.repeat(MAX_REDACTION_INPUT + 10)} alice@example.com`
    const out = redactText(huge, [{ kind: 'email' }])
    expect(out.text.length).toBe(MAX_REDACTION_INPUT)
    expect(out.redactedCount).toBe(0)

    const text = 'alice@example.com and bob@example.com'
    const rules: RedactionRule[] = [{ kind: 'email' }, { kind: 'bogus' as 'email' }]
    const plan = buildRedactionPlan(text, rules)
    expect(plan.estimatedRedactions).toBe(2)
    expect(plan.rules).toHaveLength(1)
    expect(plan.rules).not.toBe(rules)
    expect(plan.rules[0]).toEqual(rules[0])
  })

  test('markers prefix a preview name without double-prefixing', () => {
    expect(markRedacted('chat.txt')).toBe('redacted-chat.txt')
    expect(markRedacted('C:\\exports\\chat.txt')).toBe('redacted-chat.txt')
    expect(markRedacted('redacted-chat.txt')).toBe('redacted-chat.txt')
    expect(markRedacted('')).toBe('redacted-export')
    expect(DEFAULT_REPLACEMENT).toBe('[REDACTED]')
  })
})
