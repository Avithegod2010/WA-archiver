#!/usr/bin/env bash
# Scan release artifacts (APK/AAB/ZIP/JAR/JS bundles) for credentials and
# private signing material before they are published.
#
# Usage:
#   scripts/scan-release-artifacts.sh dist/ app-release.apk bundle.js
#
# Requires Gitleaks on PATH (or GITLEAKS_BIN=/path/to/gitleaks).
# Exit status is non-zero when credential-like material is found.
#
# Output never includes a full secret value: matches are truncated.

set -euo pipefail

GITLEAKS_BIN="${GITLEAKS_BIN:-gitleaks}"
GITLEAKS_CONFIG="${GITLEAKS_CONFIG:-.gitleaks.toml}"

if ! command -v "$GITLEAKS_BIN" >/dev/null 2>&1; then
  echo "error: gitleaks not found. Install it, or set GITLEAKS_BIN." >&2
  exit 2
fi

if [ ! -f "$GITLEAKS_CONFIG" ]; then
  echo "error: $GITLEAKS_CONFIG not found. Run this from the repository root," >&2
  echo "       or set GITLEAKS_CONFIG to the config path." >&2
  exit 2
fi

# Shapes that should never ship inside a binary artifact.
FAIL_PATTERNS='(pplx-[A-Za-z0-9]{40,}|sk-ant-[A-Za-z0-9_-]{80,}|tvly-[A-Za-z0-9]{32,}|exa_[A-Za-z0-9]{32,}|fc-[A-Za-z0-9]{32,}|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{82}|[0-9]{8,10}:[A-Za-z0-9_-]{35}|-----BEGIN [A-Z ]*PRIVATE KEY-----)'

# Shapes that are often legitimate in a shipped app but worth a human look.
WARN_PATTERNS='(AIza[0-9A-Za-z_-]{35}|sk-[A-Za-z0-9]{32,})'

if (( $# == 0 )); then
  echo "error: at least one release artifact is required" >&2
  exit 2
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

status=0
warned=0

scan_one() {
  local artifact="$1"
  local dest="$work/$(basename "$artifact")"

  if [ ! -e "$artifact" ]; then
    echo "::error::Release artifact is missing: $artifact"
    status=1
    return 0
  fi

  echo "::group::Scanning $artifact"
  mkdir -p "$dest"

  case "$artifact" in
    *.apk|*.aab|*.zip|*.jar)
      unzip -qq -o "$artifact" -d "$dest" || status=1
      ;;
    *.tar.gz|*.tgz)
      tar -xzf "$artifact" -C "$dest" || status=1
      ;;
    *)
      cp -R "$artifact" "$dest/" 2>/dev/null || status=1
      ;;
  esac

  # Text assets (JS bundles, JSON, XML, resources) go through the full rule set.
  if "$GITLEAKS_BIN" dir "$dest" \
      --config "$GITLEAKS_CONFIG" \
      --redact \
      --no-banner \
      --exit-code 1 \
      --max-target-megabytes 10 \
      --report-format json \
      --report-path "$work/report.json"; then
    echo "gitleaks: clean"
  else
    echo "::error::gitleaks found credential-like material in $artifact"
    status=1
  fi

  # Binary payloads: list only the files that contain high-signal shapes, so no
  # matched value can ever reach the log.
  local hits
  hits="$(grep -rlaE "$FAIL_PATTERNS" "$dest" 2>/dev/null | sed "s#$dest#<artifact>#" | sort -u || true)"
  if [ -n "$hits" ]; then
    echo "::error::credential-shaped strings inside $artifact:"
    printf '%s\n' "$hits" | head -n 20
    status=1
  fi

  local warn
  warn="$(grep -rlaE "$WARN_PATTERNS" "$dest" 2>/dev/null | sed "s#$dest#<artifact>#" | sort -u || true)"
  if [ -n "$warn" ]; then
    echo "::warning::review these (may be an intentional embedded key):"
    printf '%s\n' "$warn" | head -n 20
    warned=1
  fi

  echo "::endgroup::"
}

for target in "$@"; do
  scan_one "$target"
done

if [ "$warned" -eq 1 ] && [ "$status" -eq 0 ]; then
  echo "Review warnings above; they do not fail the scan."
fi

exit "$status"
