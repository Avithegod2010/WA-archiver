import type { CapacitorConfig } from '@capacitor/cli'

/**
 * Android app configuration for WA Archiver — STANDALONE (Phase 3).
 *
 * The APK bundles the entire built frontend (scripts/build-capacitor.mjs →
 * capacitor-web/) and runs the on-device transport exclusively: SQLite WASM
 * in the WebView (OPFS persistence), client-side import, direct Gemini AI
 * with the user's own key. No hosted URL, no server, works fully offline.
 *
 * ⚠️ NOTHING TO EDIT ANYMORE: the old `server.url` line is gone on purpose.
 * GitHub Actions builds a fresh standalone APK on every push to main.
 */
const config: CapacitorConfig = {
  appId: 'io.github.avithegod2010.waarchiver',
  appName: 'WA Archiver',
  webDir: 'capacitor-web',
  plugins: {
    // v1.14 — keep edge-to-edge, but expose the status-bar inset to CSS and
    // use light icons on the dark app bar so system glyphs never overlap.
    SystemBars: {
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
      style: 'DARK',
    },
  },
}

export default config
