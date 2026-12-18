import { expect, test } from 'bun:test'
import { combineAbortSignals, requestTimeoutSignal } from './request-signals'

test('legacy WebView signal fallback preserves both timeout and cancellation', async () => {
  const originalAny = Object.getOwnPropertyDescriptor(AbortSignal, 'any')
  const originalTimeout = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout')
  try {
    Object.defineProperty(AbortSignal, 'any', { configurable: true, value: undefined })
    Object.defineProperty(AbortSignal, 'timeout', { configurable: true, value: undefined })
    const job = new AbortController()
    const timed = combineAbortSignals(job.signal, requestTimeoutSignal(1))
    await new Promise<void>((resolve) => timed.addEventListener('abort', () => resolve(), { once: true }))
    expect(timed.reason.name).toBe('TimeoutError')

    const cancelled = combineAbortSignals(job.signal, requestTimeoutSignal(5))
    job.abort()
    expect(cancelled.aborted).toBe(true)
    expect(cancelled.reason.name).toBe('AbortError')
  } finally {
    if (originalAny) Object.defineProperty(AbortSignal, 'any', originalAny)
    else Reflect.deleteProperty(AbortSignal, 'any')
    if (originalTimeout) Object.defineProperty(AbortSignal, 'timeout', originalTimeout)
    else Reflect.deleteProperty(AbortSignal, 'timeout')
  }
})
