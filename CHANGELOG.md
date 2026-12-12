# Changelog

## 1.0.0 — 2026-12-12

First release.

- RSS 2.0, Atom, and JSON Feed parsing (CDATA, entities, categories, authors, dates)
- Deduplication by canonical URL (tracking parameters stripped) and normalized headline
- Same-story clustering across outlets by headline token overlap
- Transparent 0–100 signal score with per-cluster breakdown
  (recency, source diversity, corroboration, watchlist, categories)
- Weighted watchlists, time-window filter, keyword search, source/category stats
- Markdown morning briefing with top signals, watchlist hits, and rising terms
- OPML import/export
- Web dashboard (standalone page + `serve` with `/api/brief`, `/api/search`, `/api/brief.md`)
- MCP stdio server with 4 tools
- Per-feed failure reporting: one dead feed never kills a run
- 22 automated tests, zero dependencies, Node ≥ 18
