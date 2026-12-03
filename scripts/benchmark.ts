/**
 * Reproducible performance baseline for WA Archiver (v1.12).
 *
 * Usage:  bun scripts/benchmark.ts [--skip-generate]
 *
 * Generates synthetic SQLite databases with 1k/10k/50k/100k/250k messages
 * across multiple conversations and measures the hot queries used by the app.
 * Output is written to docs/performance-baseline.md so results can be compared
 * before and after optimizations on the same machine.
 *
 * No network, no accounts, no dependencies beyond bun:sqlite.
 */

import { Database } from 'bun:sqlite'
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const OUT_DIR = join(process.cwd(), 'benchmark-data')
const EXTRA = process.env.BENCH_EXTRA_INDEXES === '1'
const REPORT = join(
  process.cwd(),
  'docs',
  EXTRA ? 'performance-after-indexes.md' : 'performance-baseline.md',
)
const SIZES = [1_000, 10_000, 50_000, 100_000, 250_000]
const SKIP_GENERATE = process.argv.includes('--skip-generate')

const SCHEMA = `
CREATE TABLE IF NOT EXISTS "Chat" (
  "id" TEXT NOT NULL PRIMARY KEY, "title" TEXT NOT NULL DEFAULT '',
  "isGroup" INTEGER NOT NULL DEFAULT 0, "messageCount" INTEGER NOT NULL DEFAULT 0,
  "mediaCount" INTEGER NOT NULL DEFAULT 0, "firstAt" TEXT, "lastAt" TEXT,
  "lastPreview" TEXT NOT NULL DEFAULT '', "lastSender" TEXT,
  "lastType" TEXT NOT NULL DEFAULT 'text', "sourceFile" TEXT NOT NULL DEFAULT '',
  "pinned" INTEGER NOT NULL DEFAULT 0, "archived" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS "Message" (
  "id" TEXT NOT NULL PRIMARY KEY, "chatId" TEXT NOT NULL, "idx" INTEGER NOT NULL,
  "ts" TEXT NOT NULL, "sender" TEXT, "body" TEXT NOT NULL DEFAULT '',
  "type" TEXT NOT NULL DEFAULT 'text', "mediaPath" TEXT, "mediaName" TEXT,
  "starred" INTEGER NOT NULL DEFAULT 0, "edited" INTEGER NOT NULL DEFAULT 0,
  "forwardedFrom" TEXT, "pollOptions" TEXT, "pinned" INTEGER NOT NULL DEFAULT 0,
  "reactions" TEXT, "replyToId" TEXT,
  FOREIGN KEY ("chatId") REFERENCES "Chat" ("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "Message_chatId_idx_idx" ON "Message"("chatId", "idx");
CREATE INDEX IF NOT EXISTS "Message_chatId_ts_idx" ON "Message"("chatId", "ts");
`

// Deterministic PRNG so every run uses the same corpus.
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 0x100000000
  }
}

const BODIES = [
  ' नमस्ते, how are you doing today?',
  'Sending the photos from the trip 📸',
  'Contract update attached — please review before Friday.',
  ' voice note about tomorrow’s plan',
  'This is a much longer message with a link https://example.com/some/path and a few more words to exercise wrapping and measurement 🙏',
  '_ok_',
  'صباح الخير، كيف حالك؟',
  'Project meeting moved to 4 PM',
]

const SENDERS = ['Alice', 'Bob', 'Carol', 'You', 'Dev', 'अनिश', 'آپ']
const TYPES = ['text', 'text', 'text', 'text', 'image', 'document', 'audio', 'system']

function generate(file: string, total: number, chatCount: number) {
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(`${file}${suffix}`, { force: true })
  }
  const db = new Database(file)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF;')
  db.exec(SCHEMA)
  const random = rng(total)

  const insertChat = db.prepare(
    `INSERT INTO Chat (id,title,isGroup,messageCount,mediaCount,firstAt,lastAt,lastPreview,lastSender,lastType,sourceFile,createdAt)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
  )
  const insertMsg = db.prepare(
    `INSERT INTO Message (id,chatId,idx,ts,sender,body,type,mediaPath,mediaName,starred,edited)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  )
  const now = Date.now()
  const chats = Array.from({ length: chatCount }, (_, i) => ({
    id: `chat-${total}-${i}`,
    title: i === 0 ? 'Family' : `Work group ${i}`,
    isGroup: i % 3 === 0 ? 1 : 0,
  }))
  const baseTs = now - total * 60_000

  const write = db.transaction(() => {
    chats.forEach((c, i) => {
      insertChat.run(
        c.id, c.title, c.isGroup, Math.ceil(total / chatCount), 0,
        new Date(baseTs).toISOString(), new Date(now).toISOString(),
        'last message', 'Alice', 'text', `export-${i}.txt`, new Date(baseTs).toISOString(),
      )
    })
    for (let i = 0; i < total; i += 1) {
      const chat = chats[i % chatCount]
      const type = TYPES[Math.floor(random() * TYPES.length)]
      const media = type === 'image' || type === 'document' || type === 'audio'
      const name = media ? `IMG_${i}.${type === 'audio' ? 'opus' : type === 'document' ? 'pdf' : 'jpg'}` : null
      const ts = new Date(baseTs + i * 60_000).toISOString()
      insertMsg.run(
        `m-${total}-${i}`, chat.id, i, ts,
        type === 'system' ? null : SENDERS[Math.floor(random() * SENDERS.length)],
        BODIES[Math.floor(random() * BODIES.length)], type,
        name ? `media/${chat.id}/${name}` : null, name,
        random() < 0.02 ? 1 : 0, 0,
      )
    }
  })
  const t0 = performance.now()
  write()
  const generateMs = performance.now() - t0
  db.exec('ANALYZE;')
  db.close()
  return generateMs
}

function bench(label: string, fn: () => unknown): { label: string; ms: number; rows?: number } {
  // warm the page cache / prepared statement
  for (let i = 0; i < 2; i += 1) fn()
  const times: number[] = []
  let rows = 0
  for (let i = 0; i < 5; i += 1) {
    const t = performance.now()
    const result = fn()
    times.push(performance.now() - t)
    if (Array.isArray(result)) rows = result.length
  }
  times.sort((a, b) => a - b)
  return { label, ms: Math.round(times[2] * 100) / 100, rows }
}

function measure(file: string, total: number, chatCount: number) {
  const db = new Database(file, { readonly: !EXTRA })
  if (EXTRA) {
    db.exec(`
      CREATE INDEX IF NOT EXISTS "Message_sender_ts_idx" ON "Message"("sender", "ts" DESC);
      CREATE INDEX IF NOT EXISTS "Message_starred_chat_idx" ON "Message"("starred", "chatId");
      CREATE INDEX IF NOT EXISTS "Message_type_ts_idx" ON "Message"("type", "ts" DESC);
      ANALYZE;
    `)
  }
  const results = [
    bench('chat list (LIMIT 50)', () => db.query('SELECT * FROM Chat ORDER BY lastAt DESC LIMIT 50').all()),
    bench('open chat (first 200 messages)', () => db.query('SELECT * FROM Message WHERE chatId = ? ORDER BY idx ASC LIMIT 200').all(`chat-${total}-0`)),
    bench('jump to date (chat + ts index)', () => db.query('SELECT * FROM Message WHERE chatId = ? AND ts >= ? ORDER BY ts ASC LIMIT 200').all(`chat-${total}-0`, new Date(Date.now() - total * 30_000).toISOString())),
    bench('search LIKE across all chats', () => db.query('SELECT chatId, idx, ts, sender, body FROM Message WHERE body LIKE ? LIMIT 100').all('%meeting%')),
    bench('search scoped to one chat', () => db.query('SELECT idx, ts, sender, body FROM Message WHERE chatId = ? AND body LIKE ? LIMIT 100').all(`chat-${total}-0`, '%meeting%')),
    bench('search with no matches (full scan)', () => db.query('SELECT chatId, idx, ts, sender, body FROM Message WHERE body LIKE ?').all('%zzzz-not-present-zzzz%')),
    bench('participant filter', () => db.query('SELECT chatId, idx, ts, body FROM Message WHERE sender = ? ORDER BY ts DESC LIMIT 200').all('Alice')),
    bench('starred filter', () => db.query('SELECT * FROM Message WHERE chatId = ? AND starred = 1 LIMIT 100').all(`chat-${total}-0`)),
    bench('stats aggregation', () => db.query('SELECT sender, COUNT(*) AS n, MIN(ts) AS first, MAX(ts) AS last FROM Message WHERE chatId = ? GROUP BY sender').all(`chat-${total}-0`)),
    bench('storage count', () => db.query('SELECT COUNT(*) AS total, SUM(mediaPath IS NOT NULL) AS media FROM Message').get()),
  ]
  const plan = db.query('EXPLAIN QUERY PLAN SELECT * FROM Message WHERE body LIKE ? LIMIT 100').all('%meeting%')
  db.close()
  return { results, plan: JSON.stringify(plan) }
}

function fmtCell(v: string | number) {
  return String(v).replace(/\|/g, '\\|')
}

mkdirSync(OUT_DIR, { recursive: true })
const rows: string[] = []
const started = performance.now()

for (const total of SIZES) {
  const file = join(OUT_DIR, `archive-${total}.db`)
  const chatCount = Math.max(1, Math.round(total / 1000 / 2.5) + 1)
  let generateMs = 0
  if (!SKIP_GENERATE || !statSync(file, { throwIfNoEntry: false })) {
    generateMs = generate(file, total, chatCount)
  }
  const bytes = statSync(file).size
  const { results, plan } = measure(file, total, chatCount)
  const heapMb = Math.round(process.memoryUsage().heapUsed / 1024 / 1024)
  rows.push(
    `| ${total.toLocaleString()} | ${chatCount} | ${(bytes / 1024 / 1024).toFixed(1)} MB | ${generateMs.toFixed(0)} ms | ${results.map((r) => `${r.label}=${r.ms} ms`).join('; ')} | ${heapMb} MB |`,
  )
  console.log(`${total.toLocaleString()} messages: DB ${(bytes / 1024 / 1024).toFixed(1)} MB, search ${results[3].ms} ms, open ${results[1].ms} ms`)
  if (total === SIZES[0]) writeFileSync(join(OUT_DIR, 'search-plan.json'), plan)
}

const report = `# WA Archiver performance ${EXTRA ? 'after additive indexes' : 'baseline'} (v1.12)

Measured with \`bun scripts/benchmark.ts\` on ${new Date().toISOString().slice(0, 10)}.
Synthetic SQLite data: mixed text/emoji/RTL messages, group senders, image,
document and voice-note metadata. Timings are medians of 5 warm runs in
milliseconds. "Cold start" / "warm start" and UI responsiveness require a real
device and are listed in the manual checklist, not inferred from these numbers.

| Messages | Chats | DB size | Generate | Hot queries (median ms) | Heap after |
|---:|---:|---:|---:|---|---:|
${rows.join('\n')}

Search query plan (1k dataset): see \`benchmark-data/search-plan.json\`.

Reproduce on the same machine: \`bun scripts/benchmark.ts\` (regenerates all
datasets) or \`bun scripts/benchmark.ts --skip-generate\` (reuse existing files).
`

writeFileSync(REPORT, report)
console.log(`\nReport written to ${REPORT} in ${((performance.now() - started) / 1000).toFixed(1)}s`)
