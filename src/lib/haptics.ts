/**
 * Haptics with graceful fallback (v1.14).
 *
 * Uses the platform Vibration API where supported (Android WebView / browsers).
 * iOS Safari does not expose vibration to web content, and no native haptics
 * plugin is bundled, so every call is a safe no-op there. Nothing here uses
 * the network or requires permission.
 */

type Pattern = number | number[]

let enabled = true

export function setHapticsEnabled(value: boolean): void {
  enabled = value
}

export function hapticsSupported(): boolean {
  if (typeof navigator === 'undefined') return false
  return typeof (navigator as Navigator & { vibrate?: (p: Pattern) => boolean }).vibrate === 'function'
}

export function vibrate(pattern: Pattern): boolean {
  if (!enabled || !hapticsSupported()) return false
  try {
    const nav = navigator as Navigator & { vibrate?: (p: Pattern) => boolean }
    return nav.vibrate?.(pattern) ?? false
  } catch {
    return false
  }
}

export const haptic = {
  /** Light tick for toggles, tab changes and selections. */
  tap: () => vibrate(12),
  /** Confirmation for successful import/send/unlock. */
  success: () => vibrate([18, 40, 28]),
  /** Warning for destructive confirmation or failed validation. */
  warning: () => vibrate([40, 60, 40]),
  /** Distinct double-tap for a vault switch. */
  vault: () => vibrate([20, 60, 20]),
}
