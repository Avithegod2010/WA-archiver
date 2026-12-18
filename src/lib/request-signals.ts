// Older Android WebViews may support AbortController but not the static helpers.
export function requestTimeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms)
  const controller = new AbortController()
  setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), ms)
  return controller.signal
}

export function combineAbortSignals(first: AbortSignal, second: AbortSignal): AbortSignal {
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([first, second])
  const controller = new AbortController()
  function abortFrom(signal: AbortSignal) {
    first.removeEventListener('abort', abortFirst)
    second.removeEventListener('abort', abortSecond)
    controller.abort(signal.reason)
  }
  const abortFirst = () => abortFrom(first)
  const abortSecond = () => abortFrom(second)
  if (first.aborted) abortFirst()
  else if (second.aborted) abortSecond()
  else {
    first.addEventListener('abort', abortFirst, { once: true })
    second.addEventListener('abort', abortSecond, { once: true })
  }
  return controller.signal
}
