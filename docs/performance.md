# Performance notes (v1.12)

## How to reproduce

```bash
bun scripts/benchmark.ts                        # regenerate + baseline
BENCH_EXTRA_INDEXES=1 bun scripts/benchmark.ts --skip-generate
```

Synthetic datasets are written to `benchmark-data/` (gitignored). They contain
mixed text, emoji, RTL text, group senders, photo/document/voice-note metadata,
1k–250k messages and up to 101 conversations. Results:

- `docs/performance-baseline.md`
- `docs/performance-after-indexes.md`

## What the measurements showed (250k messages, median of 5 warm runs)

| Query | Baseline | With additive indexes |
|---|---:|---:|
| Participant filter | 171 ms | 0.24 ms |
| Starred filter | 31 ms | 0.11 ms |
| Stats aggregation | 39 ms | 18 ms |
| Open chat (first 200 messages) | 0.67 ms | 1.04 ms |
| Full-scan search, no matches | 140 ms | 127 ms |
| Storage count | 104 ms | 101 ms |
| DB file size | 63.9 MB | 63.9 MB |

The existing `chatId, idx` and `chatId, ts` indexes already keep chat opening
and date jumps fast. The new indexes help participant/starred/type queries.
Full-text substring search remains a table scan; it was not made slower and is
not claimed to be faster.

## Changes made

- Prisma migration `20261203010000_perf_indexes` and on-device schema v2 add
  `Message(sender, ts DESC)`, `Message(starred, chatId)` and
  `Message(type, ts DESC)`. Both are additive; no rows are rewritten.
- Global search now returns hits first and fetches exact per-chat counts in a
  separate opt-in request (`?counts=1`). A no-match query no longer waits for a
  second full-table scan before showing results. Out-of-order responses are
  ignored by the existing sequence guard.
- A local-only diagnostics screen shows version, storage engine, database size
  estimate, message counts, cache/quota figures, last import/backup and recent
  task timings. Its exported JSON contains no message text, filenames,
  credentials or personal data.
- Import duration is recorded locally for the diagnostics screen.

## Not done (deliberately, not claimed)

- No FTS5/trigram index: substring and Unicode-aware full-text search still
  scan the table. This needs a separate migration and parser/query contract.
- No code-level virtualization change: the existing chat view already uses a
  windowed message list; I did not rewrite it without device measurements.
- No ZIP streaming extraction, thumbnail cache, service-worker rewrite or
  analytics worker. These require Android/WebView profiling before changes.
- Cold start, warm start, UI jank, low-memory recovery and media loading can
  only be measured on real hardware; see `docs/device-verification-v1.10.0.txt`
  and the v1.12 manual checklist in the release notes.

## Privacy

Benchmarks generate local synthetic files only. The diagnostics screen is
optional, stores timings in localStorage, and its export is sanitized. No
network service, account or tracking was added.
