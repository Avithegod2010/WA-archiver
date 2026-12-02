#!/usr/bin/env node
/**
 * Cross-platform production start for the standalone Next server.
 *
 * The previous script was `NODE_ENV=production bun .next/standalone/server.js
 * | tee server.log`, which only works in a POSIX shell. This launcher sets
 * NODE_ENV itself, streams output to the console and mirrors it to server.log.
 */
import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'

const out = createWriteStream('server.log', { flags: 'a' })
const child = spawn(process.execPath, ['.next/standalone/server.js'], {
  stdio: ['inherit', 'pipe', 'pipe'],
  env: { ...process.env, NODE_ENV: 'production' },
})

for (const stream of [child.stdout, child.stderr]) {
  stream.on('data', (chunk) => {
    process.stdout.write(chunk)
    out.write(chunk)
  })
}

child.on('exit', (code, signal) => {
  out.end()
  if (signal) process.kill(process.pid, signal)
  else process.exit(code ?? 1)
})
