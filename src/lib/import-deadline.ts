export class ImportDeadlineError extends Error {}

/** Bound the whole wait, including reading the response body. */
export async function withinImportDeadline<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  milliseconds: number
): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const cutoff = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ImportDeadlineError('Import request timed out'))
      controller.abort()
    }, milliseconds)
  })
  try {
    return await Promise.race([operation(controller.signal), cutoff])
  } finally {
    clearTimeout(timer)
  }
}
