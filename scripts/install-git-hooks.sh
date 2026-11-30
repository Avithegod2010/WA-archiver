#!/usr/bin/env bash
# Install the optional local pre-commit secret scan for this repository.
#
#   scripts/install-git-hooks.sh
#
# Sets core.hooksPath to .githooks (repository-local, reversible with
# `git config --unset core.hooksPath`) and checks that Gitleaks is available.

set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

if [ ! -f .githooks/pre-commit ]; then
  echo "error: .githooks/pre-commit is missing from this checkout." >&2
  exit 1
fi

chmod +x .githooks/pre-commit 2>/dev/null || true
git config core.hooksPath .githooks

echo "Installed: core.hooksPath=.githooks"
echo "Pre-commit secret scan is now active for this clone."

if command -v gitleaks >/dev/null 2>&1; then
  echo "gitleaks: $(gitleaks version)"
else
  cat <<'EOF'

gitleaks is not on PATH, so the hook will skip scanning and let commits through.
Install the official release, then re-run this script:

  https://github.com/gitleaks/gitleaks#installing

Windows (PowerShell), after downloading gitleaks_<version>_windows_x64.zip:
  Expand-Archive gitleaks_<version>_windows_x64.zip -DestinationPath "$env:LOCALAPPDATA\Programs\gitleaks"
  # then add that folder to PATH

macOS:  brew install gitleaks
Linux:  download the linux_x64 tarball from the release page and place it on PATH
EOF
fi

cat <<'EOF'

To remove the hook later:
  git config --unset core.hooksPath
EOF
