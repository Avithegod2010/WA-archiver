/// <reference types="bun-types" />

import { expect, test } from 'bun:test'
import { ImportDeadlineError, withinImportDeadline } from './import-deadline'

test('deadline releases an import wait and signals cancellation even when a body stalls', async () => {
  let signal: AbortSignal | undefined
  const wait = withinImportDeadline(async (controller) => {
    signal = controller
    await Promise.resolve() // headers available
    return new Promise<never>(() => {}) // body never arrives
  }, 10)
  await expect(wait).rejects.toBeInstanceOf(ImportDeadlineError)
  expect(signal?.aborted).toBe(true)
})

test('completed import waits preserve the response', async () => {
  expect(await withinImportDeadline(async () => 'complete', 100)).toBe('complete')
})
