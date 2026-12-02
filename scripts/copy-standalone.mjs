#!/usr/bin/env node
/**
 * Copy the assets the Next standalone server expects into `.next/standalone`
 * (equivalent to the old Unix-only `cp -r` tail of `bun run build`).
 *
 * Keeping this in Node makes `bun run build` work on Windows, macOS and Linux
 * with the same command (v1.9.2).
 */
import { cpSync, existsSync } from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const standalone = path.join(root, '.next', 'standalone')

function copy(from, to) {
  if (!existsSync(from)) {
    console.error(`[copy-standalone] missing ${path.relative(root, from)}`)
    process.exit(1)
  }
  cpSync(from, to, { recursive: true })
  console.log(`[copy-standalone] ${path.relative(root, from)} → ${path.relative(root, to)}`)
}

copy(path.join(root, '.next', 'static'), path.join(standalone, '.next', 'static'))
copy(path.join(root, 'public'), path.join(standalone, 'public'))
console.log('[copy-standalone] done')
