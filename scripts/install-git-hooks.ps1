<#
.SYNOPSIS
    Install the optional local pre-commit secret scan for this repository.

.DESCRIPTION
    Sets core.hooksPath to .githooks (repository-local and reversible with
    `git config --unset core.hooksPath`) and checks that Gitleaks is available.

.EXAMPLE
    pwsh -File scripts/install-git-hooks.ps1
#>

$ErrorActionPreference = "Stop"

$root = (git rev-parse --show-toplevel).Trim()
Set-Location $root

if (-not (Test-Path ".githooks/pre-commit")) {
    Write-Error ".githooks/pre-commit is missing from this checkout."
    exit 1
}

git config core.hooksPath .githooks
if ($LASTEXITCODE -ne 0) {
    Write-Error "Failed to set core.hooksPath."
    exit 1
}

Write-Host "Installed: core.hooksPath=.githooks"
Write-Host "Pre-commit secret scan is now active for this clone."

$gitleaks = Get-Command gitleaks -ErrorAction SilentlyContinue
if ($gitleaks) {
    Write-Host "gitleaks: $(& gitleaks version)"
}
else {
    Write-Host ""
    Write-Host "gitleaks is not on PATH, so the hook will skip scanning and let commits through."
    Write-Host "Install the official release, then re-run this script:"
    Write-Host ""
    Write-Host "  https://github.com/gitleaks/gitleaks#installing"
    Write-Host ""
    Write-Host "  Expand-Archive gitleaks_<version>_windows_x64.zip -DestinationPath `"`$env:LOCALAPPDATA\Programs\gitleaks`""
    Write-Host "  # then add that folder to PATH"
}

Write-Host ""
Write-Host "To remove the hook later:"
Write-Host "  git config --unset core.hooksPath"
