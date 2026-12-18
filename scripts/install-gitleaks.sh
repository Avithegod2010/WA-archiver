#!/usr/bin/env bash
# Used by release gates; fail if the pinned upstream asset cannot be verified.
set -euo pipefail
version="${GITLEAKS_VERSION:?Gitleaks version required}"
dir="${RUNNER_TEMP:?Runner temporary path required}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
asset="gitleaks_${version}_linux_x64.tar.gz"
base="https://github.com/gitleaks/gitleaks/releases/download/v${version}"
curl -fsSL -o "$dir/$asset" "$base/$asset"
curl -fsSL -o "$dir/gitleaks_checksums.txt" "$base/gitleaks_${version}_checksums.txt"
expected="$(awk -v filename="$asset" '$2 == filename { print $1 }' "$dir/gitleaks_checksums.txt")"
[[ "$expected" =~ ^[a-fA-F0-9]{64}$ ]] || { echo "::error::Missing unique Gitleaks checksum"; exit 1; }
printf '%s  %s\n' "$expected" "$dir/$asset" | sha256sum --check --status
tar -xzf "$dir/$asset" -C "$dir" gitleaks
chmod +x "$dir/gitleaks"
"$dir/gitleaks" version
