# Secret scanning

This repository is covered by two free layers of credential protection.

| Layer | Where it runs | What it catches |
| --- | --- | --- |
| GitHub secret scanning + push protection | GitHub, on every push | Provider-recognised credentials (GitHub, Google, Slack, Telegram, AWS, …) |
| Gitleaks | CI on every push/PR, weekly, and optionally on `git commit` | Full git history, the working tree, and project-specific credential shapes |

Nothing here requires a paid GitHub plan, a credit card, or an external service.

## What CI does

`.github/workflows/secret-scan.yml` runs on every push, every pull request, weekly,
and on demand. It:

1. checks out the repository with full history and fetches **every branch and tag**;
2. installs the pinned Gitleaks release (`GITLEAKS_VERSION` in the workflow) and
   verifies the download against the release's published `checksums.txt`;
3. scans the **complete git history** with `gitleaks git --log-opts="--all"`;
4. scans the **working tree** with `gitleaks dir`, so untracked files and build
   output are covered too.

The job runs with `permissions: contents: read`, redacts secret values in all
output, and never uploads a report anywhere. There is no public scan dashboard
and no PR comment with findings — a failing check plus redacted log lines is the
entire signal.

`.github/workflows/release-artifact-scan.yml` runs when a release is published. It
downloads the published assets, unpacks APK/AAB/ZIP/JAR payloads, scans the text
assets with the same rules, and greps binary payloads for credential shapes. This
is how environment values, API keys and private signing material are caught before
they ship to users.

## Rules

`.gitleaks.toml` extends the upstream default rule set and adds rules for the
credential families this project can realistically touch:

- **Telegram** — bot tokens, MTProto `api_hash`, Telethon/Pyrogram session strings.
- **Research and model providers** — Perplexity, Firecrawl, Exa, Tavily, Anthropic,
  Brave Search, Serper.
- **Android signing** — keystore/key passwords as literals or in `*.properties`,
  signing secrets passed through the environment, base64 JKS/BKS blobs, Expo
  `credentials.json`.
- **SSH/ADB** — OpenSSH, RSA, EC, DSA and PGP private key blocks, and inline ADB key
  material.
- **Local-only configuration** — secret-bearing `KEY=value` lines and TDLib
  `api_hash` values.

Allowlisted on purpose: lockfiles, vendored dependencies, minified bundles and
source maps, binary media, Android `res/values*/` translation XML, template
placeholders (`change-me`, `your-key`, `dummy`, `redacted`), environment-variable
references such as `process.env.X` and `${{ secrets.X }}`, and certificate
fingerprints (public identifiers, not secrets).

## Handling a finding

1. **Decide what it is.** Real credential, test fixture, public identifier
   (fingerprint, certificate hash, key prefix), or an intentional documented
   example.
2. **Real credential.** Revoke and rotate it at the provider first — a commit
   cannot un-leak a secret that was already pushed. Then remove it from the code.
   Rewriting git history is a separate decision that requires explicit owner
   approval; it is not done automatically.
3. **Reviewed false positive.** Add its exact fingerprint to `.gitleaksignore`
   with a one-line justification, in the same pull request. Fingerprints are
   `commit:path:rule:line`, so a finding reappears if the code moves — which is
   the point: it forces a fresh look.

```text
# .gitleaksignore — one reviewed exception per line
3a9cdcd09046117babb696c536361921642abfd2:path/to/Fixture.kt:generic-api-key:18
```

## Optional local pre-commit scan

The hook is committed at `.githooks/pre-commit`. Git does not run it until you
opt in, so install it once per clone:

```bash
scripts/install-git-hooks.sh          # macOS / Linux / Git Bash
pwsh -File scripts/install-git-hooks.ps1   # Windows PowerShell
```

That sets `core.hooksPath=.githooks` for this repository only. The hook scans
staged changes with `gitleaks git --pre-commit --staged` and takes well under a
second. If Gitleaks is not installed it prints a reminder and allows the commit —
CI remains the authoritative gate.

Remove it with `git config --unset core.hooksPath`.

### Installing Gitleaks

Only the official distribution is supported:

- Releases and checksums: <https://github.com/gitleaks/gitleaks/releases>
- Instructions: <https://github.com/gitleaks/gitleaks#installing>

Verify the download against `gitleaks_<version>_checksums.txt` before use. CI does
this automatically.

## Scanning release artifacts locally

Before tagging a release:

```bash
scripts/scan-release-artifacts.sh dist/ build/app-release.apk
```

It unpacks archives, runs the full rule set over text assets, and greps binary
payloads for credential shapes. Exit status is non-zero on a finding; matches are
truncated so nothing sensitive reaches a terminal log or a ticket.
