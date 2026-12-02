import { NextRequest, NextResponse } from 'next/server'
import { lookup } from 'node:dns/promises'
import { assertAppUnlocked } from '@/lib/server-lock'

export const runtime = 'nodejs'

/**
 * GET /api/link-preview?url=<encoded>
 *
 * Server-side Open Graph scraper for the gallery's Links tab.
 * Contract:
 *  - 200 { ok: true, preview: { url, title, description?, siteName?, image? } }
 *    when the target returned parseable HTML.
 *  - 200 { ok: true, preview: null } for ANY failure (unreachable, timeout,
 *    non-HTML, oversized) — an unreachable site must never 5xx.
 *  - 400 { ok: false, error } only for a missing/invalid ?url= parameter.
 * Results (including negative ones) are cached in memory for 6h, max 300.
 */

const TIMEOUT_MS = 4000
/** Overall budget for the whole redirect chain (not per hop). */
const TOTAL_TIMEOUT_MS = 8000
const MAX_BODY_BYTES = 1024 * 1024 // ~1MB is plenty for <head>
const CACHE_TTL_MS = 6 * 60 * 60 * 1000 // 6 hours
const CACHE_MAX_ENTRIES = 300

export interface LinkPreview {
  url: string
  title: string
  description?: string
  siteName?: string
  image?: string
}

interface CacheEntry {
  preview: LinkPreview | null
  ts: number
}

/** Module-level cache shared by all requests in this server process. */
const cache = new Map<string, CacheEntry>()

function cacheGet(url: string): LinkPreview | null | undefined {
  const entry = cache.get(url)
  if (!entry) return undefined
  if (Date.now() - entry.ts > CACHE_TTL_MS) {
    cache.delete(url)
    return undefined
  }
  return entry.preview
}

function cacheSet(url: string, preview: LinkPreview | null) {
  // Evict expired entries first, then oldest-inserted (Map keeps order).
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const now = Date.now()
    for (const [key, entry] of cache) {
      if (now - entry.ts > CACHE_TTL_MS) cache.delete(key)
      if (cache.size < CACHE_MAX_ENTRIES) break
    }
  }
  while (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
  cache.set(url, { preview, ts: Date.now() })
}

function decodeEntities(input: string): string {
  return input
    .replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, code: string) => {
      if (code[0] !== '#') {
        const named: Record<string, string> = {
          amp: '&',
          lt: '<',
          gt: '>',
          quot: '"',
          apos: "'",
          nbsp: ' ',
        }
        return named[code] ?? m
      }
      const num =
        code[1] === 'x' || code[1] === 'X'
          ? parseInt(code.slice(2), 16)
          : parseInt(code.slice(1), 10)
      const ch = Number.isFinite(num) ? String.fromCodePoint(num) : ''
      return ch || m
    })
    .trim()
}

/** Pull og:/twitter: meta content out of raw HTML with plain regexes. */
function extractMeta(html: string): {
  ogTitle?: string
  ogDescription?: string
  ogImage?: string
  ogSiteName?: string
  titleTag?: string
} {
  const out: {
    ogTitle?: string
    ogDescription?: string
    ogImage?: string
    ogSiteName?: string
    titleTag?: string
  } = {}

  const metaTags = html.match(/<meta\b[^>]*>/gi) ?? []
  for (const tag of metaTags) {
    const key = tag.match(
      /(?:property|name)\s*=\s*["']\s*(og:title|og:description|og:image|og:image:secure_url|og:site_name|twitter:title|twitter:description|twitter:image)\s*["']/i
    )
    if (!key) continue
    const content = tag.match(/content\s*=\s*["']([^"']*)["']/i)
    if (!content) continue
    const value = decodeEntities(content[1])
    if (!value) continue
    const k = key[1].toLowerCase()
    if (!out.ogTitle && (k === 'og:title' || k === 'twitter:title')) out.ogTitle = value
    else if (!out.ogDescription && (k === 'og:description' || k === 'twitter:description'))
      out.ogDescription = value
    else if (
      !out.ogImage &&
      (k === 'og:image' || k === 'og:image:secure_url' || k === 'twitter:image')
    )
      out.ogImage = value
    else if (!out.ogSiteName && k === 'og:site_name') out.ogSiteName = value
  }

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  if (titleMatch) out.titleTag = decodeEntities(titleMatch[1])

  return out
}

function truncate(s: string, max: number): string {
  const t = s.trim()
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`
}

/**
 * SSRF guard: refuse hostnames that are loopback / private / link-local /
 * cloud-metadata targets. Covers IP-literal forms (v4, v6, decimal/octal/hex
 * integer encodings) and obvious localhost spellings. Redirects are followed
 * manually (max 5) and every hop is re-validated.
 */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true
  }
  // IPv6 literals are wrapped in brackets in URL.hostname
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
  // Integer forms (decimal/hex/octal) like 2130706433 / 0x7f000001
  if (/^0x[0-9a-f]+$/i.test(bare) || /^\d{8,}$/.test(bare)) return true
  // IPv4 (possibly shortened forms like 127.1)
  const parts = bare.split('.')
  if (parts.length >= 1 && parts.length <= 4 && parts.every((p) => /^\d+$/.test(p))) {
    const nums = parts.map((p) => parseInt(p, 10))
    if (nums.some((n) => n > 255)) return true // weird numeric host, be safe
    let ip: number[]
    if (nums.length === 4) {
      ip = nums
    } else if (nums.length === 1) {
      ip = [(nums[0] >>> 24) & 255, (nums[0] >>> 16) & 255, (nums[0] >>> 8) & 255, nums[0] & 255]
    } else {
      // 127.1 / 10.1 style: last part covers the remaining bytes
      ip = [...nums.slice(0, -1)]
      let last = nums[nums.length - 1]
      while (ip.length < 3) {
        ip.push((last >>> 8) & 255) // order: high byte of last part fills left
        last = last & 255
      }
      ip.push(last)
      ip = ip.slice(0, 4)
    }
    const [a, b] = ip
    if (a === 127 || a === 10 || a === 0) return true
    if (a === 169 && b === 254) return true // link-local incl. cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 192 && b === 0) return true // 192.0.0.0/24 (IETF protocol)
    if (a === 100 && b >= 64 && b <= 127) return true // CGNAT
    if (a >= 224) return true // multicast + reserved
  }
  if (bare.includes(':')) {
    // IPv6 — expand to 8 hextets so mapped/compatible/NAT64 forms cannot
    // hide an IPv4 address. WHATWG URL normalises `::ffff:127.0.0.1` to
    // `::ffff:7f00:1`, which the old dotted regex missed (v1.9.2 fix).
    const groups = expandIpv6(bare)
    if (!groups) return true // unparseable "IPv6" — refuse
    if (groups.every((g) => g === 0)) return true // ::
    if (groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1) return true // ::1
    if ((groups[0] & 0xfe00) === 0xfc00) return true // fc00::/7 unique-local
    if ((groups[0] & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
    if ((groups[0] & 0xff00) === 0xff00) return true // ff00::/8 multicast
    if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true // documentation
    const embedded = ipv4FromIpv6(groups)
    if (embedded) return isPrivateHost(embedded) // mapped / compatible / NAT64 / 6to4
  }
  return false
}

/** Expand a compressed IPv6 literal to 8 hextets; null when unparseable. */
function expandIpv6(input: string): number[] | null {
  let s = input
  // Zone id (`fe80::1%eth0`) — irrelevant for SSRF but parseable.
  const zone = s.indexOf('%')
  if (zone >= 0) s = s.slice(0, zone)
  // Embedded dotted IPv4 at the tail → convert to two hextets.
  const v4 = s.match(/(?:^|:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/)
  if (v4) {
    const octets = v4[1].split('.').map((n) => parseInt(n, 10))
    if (octets.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return null
    s =
      s.slice(0, s.length - v4[1].length) +
      `${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`
  }  const halves = s.split('::')
  if (halves.length > 2) return null
  const parse = (part: string): number[] =>
    part
      .split(':')
      .filter(Boolean)
      .map((h) => parseInt(h, 16))
  const head = parse(halves[0] ?? '')
  const tail = halves.length === 2 ? parse(halves[1] ?? '') : []
  if (head.some((n) => !Number.isFinite(n) || n < 0 || n > 0xffff)) return null
  if (tail.some((n) => !Number.isFinite(n) || n < 0 || n > 0xffff)) return null
  const total = head.length + tail.length
  if (halves.length === 1) {
    return total === 8 ? head : null
  }
  if (total > 7) return null
  return [...head, ...new Array(8 - total).fill(0), ...tail]
}

/**
 * IPv4 embedded in an IPv6 address: IPv4-mapped (::ffff:0:0/96),
 * IPv4-compatible (::/96), NAT64 (64:ff9b::/96) and 6to4 (2002::/16).
 */
function ipv4FromIpv6(g: number[]): string | null {
  const last32 = `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`
  const firstFiveZero = g.slice(0, 5).every((h) => h === 0)
  if (firstFiveZero && g[5] === 0xffff) return last32 // mapped
  if (firstFiveZero && g[5] === 0) return last32 // compatible (includes ::1, handled)
  if (g[0] === 0x0064 && g[1] === 0xff9b && g.slice(2, 6).every((h) => h === 0)) {
    return last32 // NAT64
  }
  if (g[0] === 0x2002) return `${g[1] >> 8}.${g[1] & 255}.${g[2] >> 8}.${g[2] & 255}` // 6to4
  return null
}

/**
 * Resolve the hostname and require every address to be public. Blocks the
 * "public hostname → 127.0.0.1" DNS-rebinding variant that a string-only
 * check cannot see. Fail closed on resolver errors.
 */
async function resolvesPublic(
  hostname: string,
  timeoutMs = TIMEOUT_MS
): Promise<boolean> {
  const host =
    hostname.startsWith('[') && hostname.endsWith(']')
      ? hostname.slice(1, -1)
      : hostname
  // IP literals were already validated by isPrivateHost above.
  if (/^[\d.]+$/.test(host) || host.includes(':')) return true
  try {
    const addrs = await Promise.race([
      lookup(host, { all: true, verbatim: true }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('dns timeout')), Math.max(1, timeoutMs))
      ),
    ])
    if (addrs.length === 0) return false
    return addrs.every((a) => !isPrivateHost(a.address))
  } catch {
    return false
  }
}

async function fetchWithGuards(target: URL): Promise<Response | null> {
  let current = target
  const deadline = Date.now() + TOTAL_TIMEOUT_MS
  for (let hop = 0; hop < 5; hop++) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) return null
    if (current.protocol !== 'http:' && current.protocol !== 'https:') return null
    if (isPrivateHost(current.hostname)) return null
    // DNS-level guard: a public-looking hostname can resolve to loopback or
    // a private/metadata address (DNS rebinding class). Validate EVERY
    // resolved address before connecting. A rebinding race between this
    // lookup and fetch() remains a documented residual risk.
    if (!(await resolvesPublic(current.hostname, remaining))) return null
    const controller = new AbortController()
    const timer = setTimeout(
      () => controller.abort(),
      Math.max(1, Math.min(TIMEOUT_MS, deadline - Date.now()))
    )
    try {
      const res = await fetch(current.toString(), {
        signal: controller.signal,
        redirect: 'manual',
        headers: {
          // A real browser-ish UA: many sites refuse requests without one.
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      })
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location')
        if (!loc) return null
        try {
          current = new URL(loc, current)
        } catch {
          return null
        }
        continue
      }
      return res
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }
  return null // too many redirects
}

async function scrape(rawUrl: string): Promise<LinkPreview | null> {
  let target: URL
  try {
    target = new URL(rawUrl)
  } catch {
    return null
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return null
  if (isPrivateHost(target.hostname)) return null

  try {
    const res = await fetchWithGuards(target)
    if (!res) return null

    const contentType = res.headers.get('content-type') ?? ''
    if (!contentType.includes('text/html')) return null

    // Read at most ~1MB — <head> with OG tags is always near the top.
    const reader = res.body?.getReader()
    if (!reader) return null
    const chunks: Uint8Array[] = []
    let received = 0
    const readDeadline = Date.now() + TOTAL_TIMEOUT_MS
    for (;;) {
      if (Date.now() > readDeadline) {
        try {
          await reader.cancel()
        } catch {
          /* already closing */
        }
        return null
      }
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        chunks.push(value)
        received += value.byteLength
        if (received >= MAX_BODY_BYTES) {
          try {
            await reader.cancel()
          } catch {
            /* already closing */
          }
          break
        }
      }
    }

    let encoding = 'utf-8'
    const charsetMatch = contentType.match(/charset=([\w-]+)/i)
    if (charsetMatch) encoding = charsetMatch[1]
    let decoder: TextDecoder
    try {
      decoder = new TextDecoder(encoding)
    } catch {
      decoder = new TextDecoder('utf-8')
    }
    const html = decoder.decode(Buffer.concat(chunks as unknown as Buffer[])) || ''

    const meta = extractMeta(html)
    const finalUrl = res.url || target.toString()
    const title = truncate(meta.ogTitle || meta.titleTag || '', 300)

    let image: string | undefined
    if (
      meta.ogImage &&
      meta.ogImage.length <= 2000 &&
      !meta.ogImage.startsWith('data:')
    ) {
      try {
        const resolved = new URL(meta.ogImage, finalUrl)
        // Only http(s) image URLs are safe to hand to the client — anything
        // else (javascript:, vbscript:, …) must never reach an <img src>.
        if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
          image = resolved.toString()
        }
      } catch {
        image = undefined
      }
    }

    const preview: LinkPreview = {
      url: finalUrl,
      title: title || target.hostname,
      ...(meta.ogDescription ? { description: truncate(meta.ogDescription, 500) } : {}),
      ...(meta.ogSiteName ? { siteName: truncate(meta.ogSiteName, 100) } : {}),
      ...(image ? { image } : {}),
    }
    return preview
  } catch {
    // Unreachable, aborted, DNS failure… all get the same graceful null.
    return null
  }
}

export async function GET(req: NextRequest) {
  const denied = await assertAppUnlocked(req)
  if (denied) return denied

  // Operator-requested offline mode (self-hosted installs) and the app's own
  // hard switch: the server must not fetch third-party pages at all.
  if (process.env.WA_OFFLINE === '1') {
    return NextResponse.json(
      { ok: true, preview: null, disabled: true },
      { status: 200 }
    )
  }

  const raw = req.nextUrl.searchParams.get('url')
  if (!raw) {
    return NextResponse.json(
      { ok: false, error: 'Missing url parameter' },
      { status: 400 }
    )
  }
  let candidate: URL
  try {
    candidate = new URL(raw)
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Invalid url parameter' },
      { status: 400 }
    )
  }
  if (candidate.protocol !== 'http:' && candidate.protocol !== 'https:') {
    return NextResponse.json(
      { ok: false, error: 'Only http/https urls are supported' },
      { status: 400 }
    )
  }
  if (isPrivateHost(candidate.hostname)) {
    return NextResponse.json(
      { ok: false, error: 'This url is not allowed' },
      { status: 400 }
    )
  }

  const key = candidate.toString()
  const cached = cacheGet(key)
  if (cached !== undefined) {
    return NextResponse.json({ ok: true, preview: cached })
  }

  const preview = await scrape(key)
  cacheSet(key, preview)
  return NextResponse.json({ ok: true, preview })
}
