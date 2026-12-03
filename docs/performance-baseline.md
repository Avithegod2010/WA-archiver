# WA Archiver performance baseline (v1.12)

Measured with `bun scripts/benchmark.ts` on 2026-12-03.
Synthetic SQLite data: mixed text/emoji/RTL messages, group senders, image,
document and voice-note metadata. Timings are medians of 5 warm runs in
milliseconds. "Cold start" / "warm start" and UI responsiveness require a real
device and are listed in the manual checklist, not inferred from these numbers.

| Messages | Chats | DB size | Generate | Hot queries (median ms) | Heap after |
|---:|---:|---:|---:|---|---:|
| 1,000 | 1 | 0.0 MB | 178 ms | chat list (LIMIT 50)=0.04 ms; open chat (first 200 messages)=1.26 ms; jump to date (chat + ts index)=0.4 ms; search LIKE across all chats=0.26 ms; search scoped to one chat=0.29 ms; search with no matches (full scan)=0.56 ms; participant filter=0.68 ms; starred filter=0.24 ms; stats aggregation=1.1 ms; storage count=0.17 ms | 3 MB |
| 10,000 | 5 | 0.0 MB | 147 ms | chat list (LIMIT 50)=0.05 ms; open chat (first 200 messages)=0.92 ms; jump to date (chat + ts index)=1.15 ms; search LIKE across all chats=0.35 ms; search scoped to one chat=0.65 ms; search with no matches (full scan)=3.04 ms; participant filter=5.64 ms; starred filter=1.96 ms; stats aggregation=4.16 ms; storage count=1.7 ms | 7 MB |
| 50,000 | 21 | 12.2 MB | 1025 ms | chat list (LIMIT 50)=0.07 ms; open chat (first 200 messages)=0.42 ms; jump to date (chat + ts index)=0.62 ms; search LIKE across all chats=0.46 ms; search scoped to one chat=7.87 ms; search with no matches (full scan)=19.45 ms; participant filter=27.27 ms; starred filter=20.91 ms; stats aggregation=14.02 ms; storage count=19.97 ms | 1 MB |
| 100,000 | 41 | 25.2 MB | 1631 ms | chat list (LIMIT 50)=0.08 ms; open chat (first 200 messages)=0.42 ms; jump to date (chat + ts index)=0.54 ms; search LIKE across all chats=0.25 ms; search scoped to one chat=8.08 ms; search with no matches (full scan)=73.26 ms; participant filter=72.77 ms; starred filter=26.03 ms; stats aggregation=20.92 ms; storage count=41.79 ms | 1 MB |
| 250,000 | 101 | 63.9 MB | 5339 ms | chat list (LIMIT 50)=0.21 ms; open chat (first 200 messages)=0.67 ms; jump to date (chat + ts index)=0.69 ms; search LIKE across all chats=0.39 ms; search scoped to one chat=8.03 ms; search with no matches (full scan)=140.43 ms; participant filter=171.35 ms; starred filter=30.88 ms; stats aggregation=38.8 ms; storage count=103.79 ms | 1 MB |

Search query plan (1k dataset): see `benchmark-data/search-plan.json`.

Reproduce on the same machine: `bun scripts/benchmark.ts` (regenerates all
datasets) or `bun scripts/benchmark.ts --skip-generate` (reuse existing files).
