#!/usr/bin/env node
/**
 * Safe database migration runner (v1.9.2).
 *
 * Why this exists
 * ---------------
 * The old workflow was `prisma db push --accept-data-loss`, which silently
 * drops columns/tables when the schema changes. This runner never accepts
 * data loss:
 *
 *   1. copy the SQLite database to `<db dir>/backups/` (timestamped, keep 10);
 *   2. run `prisma migrate deploy` (versioned migrations only);
 *   3. if the database already has schema but no migration history, baseline
 *      it ONLY when `prisma migrate diff` proves the schema is identical —
 *      otherwise stop and ask a human to write a migration.
 *
 * Usage:
 *   node scripts/db-migrate.mjs               # backup + migrate
 *   node scripts/db-migrate.mjs --backup-only # just take a backup
 *   node scripts/db-migrate.mjs --dry-run     # print the plan, change nothing
 */

import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync,
} from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const SCHEMA = path.join('prisma', 'schema.prisma')
/**
 * Invoke Prisma through its local CLI entry rather than a shell wrapper
 * (`bunx`/`npx`), so arguments are never shell-interpolated.
 */
const PRISMA_CLI = path.resolve('node_modules', 'prisma', 'build', 'index.js')
const KEEP_BACKUPS = 10
const args = new Set(process.argv.slice(2))
const backupOnly = args.has('--backup-only')
const dryRun = args.has('--dry-run')

function fail(message) {
  console.error(`\n✖ ${message}\n`)
  process.exit(1)
}

function run(command, commandArgs, { allowFailure = false } = {}) {
  const label = [command === process.execPath ? 'prisma' : command, ...commandArgs]
    .join(' ')
  if (dryRun) {
    console.log(`  would run: ${label}`)
    return { status: 0, stdout: '', stderr: '' }
  }
  console.log(`  → ${label}`)
  const res = spawnSync(command, commandArgs, {
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  })
  if (res.stdout) process.stdout.write(indent(res.stdout))
  if (res.stderr) process.stderr.write(indent(res.stderr))
  if (res.status !== 0 && !allowFailure) {
    fail(`Command failed: ${label}`)
  }
  return res
}

function indent(text) {
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => `    ${line}\n`)
    .join('')
}

/** Resolve the SQLite file Prisma will use. */
function resolveDbFile() {
  const raw = process.env.DATABASE_URL ?? ''
  if (!raw) fail('DATABASE_URL is not set (see .env.example).')
  if (!raw.startsWith('file:')) {
    fail('This runner only covers SQLite `file:` databases.')
  }
  const p = raw.slice('file:'.length)
  // Prisma resolves a relative file: URL against the schema directory.
  return path.isAbsolute(p) ? p : path.resolve('prisma', p)
}

function backup(dbFile) {
  if (!existsSync(dbFile)) {
    console.log('  no existing database — nothing to back up')
    return null
  }
  const dir = path.join(path.dirname(dbFile), 'backups')
  mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const target = path.join(dir, `${path.basename(dbFile, '.db')}-${stamp}.db`)
  if (dryRun) {
    console.log(`  would copy ${dbFile} → ${target}`)
    return target
  }
  copyFileSync(dbFile, target)
  console.log(`  backup: ${target}`)

  const backups = readdirSync(dir)
    .filter((f) => f.endsWith('.db'))
    .map((f) => path.join(dir, f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  for (const old of backups.slice(KEEP_BACKUPS)) {
    unlinkSync(old)
    console.log(`  pruned old backup: ${old}`)
  }
  return target
}

console.log('WA Archiver — safe database migration')

const dbFile = resolveDbFile()
console.log(`database: ${dbFile}`)

if (!existsSync(path.join('prisma', 'migrations'))) {
  fail('prisma/migrations is missing — cannot run versioned migrations.')
}
if (!existsSync(PRISMA_CLI)) {
  fail(
    'The Prisma CLI is not installed (node_modules/prisma/build/index.js missing). ' +
      'Install dev dependencies (bun install) or run migrations from a release image that includes them.'
  )
}

const saved = backup(dbFile)
if (backupOnly) {
  console.log(saved ? '\n✔ Backup complete.' : '\n✔ Nothing to back up.')
  process.exit(0)
}

const deploy = run(process.execPath, [PRISMA_CLI, 'migrate', 'deploy'], {
  allowFailure: true,
})

if (deploy.status !== 0) {
  const output = `${deploy.stdout ?? ''}\n${deploy.stderr ?? ''}`
  const needsBaseline = /P3005|database schema is not empty/i.test(output)
  if (!needsBaseline) {
    fail(
      `Migration failed. The database backup is at ${saved ?? '(none — fresh database)'}. Restore it if needed.`
    )
  }

  console.log(
    '\nExisting schema without migration history — checking whether it matches the baseline…'
  )
  const diff = run(
    process.execPath,
    [
      PRISMA_CLI,
      'migrate',
      'diff',
      '--from-url',
      process.env.DATABASE_URL,
      '--to-schema-datamodel',
      SCHEMA,
      '--exit-code',
    ],
    { allowFailure: true }
  )
  // 0 = no difference (safe to baseline); 2 = differences (a human must write
  // the migration); anything else = could not compare.
  if (diff.status !== 0) {
    fail(
      'The existing database does not exactly match the baseline schema. Nothing was changed. ' +
        'Write a proper migration (prisma migrate dev) against a copy, review it, then run this script again. ' +
        `Backup: ${saved}`
    )
  }
  run(process.execPath, [
    PRISMA_CLI,
    'migrate',
    'resolve',
    '--applied',
    '20261203000000_init',
  ])
  run(process.execPath, [
    PRISMA_CLI, 'migrate', 'deploy'])
}

console.log('\n✔ Database is up to date.')
if (saved) console.log(`  Backup kept at: ${saved}`)
