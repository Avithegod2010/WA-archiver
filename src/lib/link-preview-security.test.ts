/**
 * Link-preview SSRF guard tests (v1.9.2).
 *
 * The guard must reject private/loopback/metadata targets in every encoding
 * the WHATWG URL parser can produce — including IPv4-mapped IPv6 literals,
 * which a dotted-only regex missed.
 */

/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import { isPrivateHost } from '@/app/api/link-preview/route'

describe('private / reserved targets are rejected', () => {
  const blocked = [
    'localhost',
    'app.localhost',
    'foo.internal',
    '127.0.0.1',
    '127.1',
    '10.0.0.1',
    '172.16.5.4',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '0x7f000001',
    '2130706433',
    '::1',
    '::',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '[::ffff:7f00:1]',
    '::ffff:a9fe:a9fe',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
    'fd00::1',
    'fe80::1',
    'ff02::1',
  ]

  for (const host of blocked) {
    test(`blocks ${host}`, () => {
      expect(isPrivateHost(host)).toBe(true)
    })
  }
})

describe('public targets are allowed', () => {
  const allowed = [
    'example.com',
    'sub.example.co.uk',
    '8.8.8.8',
    '1.1.1.1',
    '2606:4700:4700::1111',
    '::ffff:8.8.8.8',
    '::ffff:808:808',
  ]

  for (const host of allowed) {
    test(`allows ${host}`, () => {
      expect(isPrivateHost(host)).toBe(false)
    })
  }
})
