# WA Archiver performance after additive indexes (v1.12)

Measured with `bun scripts/benchmark.ts` on 2026-12-03.
Synthetic SQLite data: mixed text/emoji/RTL messages, group senders, image,
document and voice-note metadata. Timings are medians of 5 warm runs in
milliseconds. "Cold start" / "warm start" and UI responsiveness require a real
device and are listed in the manual checklist, not inferred from these numbers.

| Messages | Chats | DB size | Generate | Hot queries (median ms) | Heap after |
|---:|---:|---:|---:|---|---:|
| 1,000 | 1 | 0.3 MB | 0 ms | chat list (LIMIT 50)=0.02 ms; open chat (first 200 messages)=0.56 ms; jump to date (chat + ts index)=0.45 ms; search LIKE across all chats=0.3 ms; search scoped to one chat=0.32 ms; search with no matches (full scan)=0.29 ms; participant filter=0.18 ms; starred filter=0.04 ms; stats aggregation=0.47 ms; storage count=0.1 ms | 2 MB |
| 10,000 | 5 | 2.4 MB | 0 ms | chat list (LIMIT 50)=0.03 ms; open chat (first 200 messages)=0.66 ms; jump to date (chat + ts index)=0.92 ms; search LIKE across all chats=0.62 ms; search scoped to one chat=0.54 ms; search with no matches (full scan)=1.83 ms; participant filter=0.3 ms; starred filter=0.11 ms; stats aggregation=2.38 ms; storage count=2.08 ms | 3 MB |
| 50,000 | 21 | 12.2 MB | 0 ms | chat list (LIMIT 50)=0.1 ms; open chat (first 200 messages)=0.79 ms; jump to date (chat + ts index)=0.95 ms; search LIKE across all chats=0.43 ms; search scoped to one chat=5.79 ms; search with no matches (full scan)=28.83 ms; participant filter=0.27 ms; starred filter=0.09 ms; stats aggregation=15.89 ms; storage count=16.15 ms | 5 MB |
| 100,000 | 41 | 25.2 MB | 0 ms | chat list (LIMIT 50)=0.24 ms; open chat (first 200 messages)=0.92 ms; jump to date (chat + ts index)=0.71 ms; search LIKE across all chats=0.27 ms; search scoped to one chat=5.49 ms; search with no matches (full scan)=51.42 ms; participant filter=0.23 ms; starred filter=0.09 ms; stats aggregation=25.49 ms; storage count=37.12 ms | 6 MB |
| 250,000 | 101 | 63.9 MB | 0 ms | chat list (LIMIT 50)=0.43 ms; open chat (first 200 messages)=1.04 ms; jump to date (chat + ts index)=0.79 ms; search LIKE across all chats=0.36 ms; search scoped to one chat=11.98 ms; search with no matches (full scan)=126.53 ms; participant filter=0.24 ms; starred filter=0.11 ms; stats aggregation=18.05 ms; storage count=101.16 ms | 7 MB |

Search query plan (1k dataset): see `benchmark-data/search-plan.json`.

Reproduce on the same machine: `bun scripts/benchmark.ts` (regenerates all
datasets) or `bun scripts/benchmark.ts --skip-generate` (reuse existing files).
