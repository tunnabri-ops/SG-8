---
name: sg8-signal-board
description: Turn RSS/Atom/JSON feeds into a ranked, clustered signal briefing. Use when the user wants a news/feed briefing, asks what is happening across their feeds, wants duplicate reports of the same story merged, or wants watchlist monitoring over feeds. No API keys needed.
---

# SG-8 Signal Board

## When to use

- "Brief me on my feeds" / "what's the top story across these sources?"
- Merging many outlets' reports of the same event into one ranked signal
- Watching feeds for terms (with weights) and reporting hits
- Searching or summarising statistics over a feed list

## How

CLI (from the repo root):

```bash
node src/cli.js demo                                   # sample briefing, no setup
node src/cli.js brief --feeds feeds.json --watch "term:2,other" --hours 48
node src/cli.js brief --file feed.rss --file feed.atom
node src/cli.js search "query" --feeds feeds.json
node src/cli.js stats --feeds feeds.json
node src/cli.js serve --feeds feeds.json               # dashboard + JSON API
node src/cli.js opml-import subscriptions.opml         # -> feeds JSON
```

Or via the MCP server (`node src/mcp.js`): tools `signal_brief`,
`signal_clusters`, `signal_search`, `signal_stats`, each accepting `items`
or live `feeds` URLs.

## Rules

- Scores are heuristics (recency, source diversity, corroboration,
  watchlist, categories) — present them as ranking signals, never as
  verified importance or fact-checking.
- Report per-feed fetch failures honestly; a partial briefing must say
  which feeds failed.
- Only read feeds the user provides or approves; never scrape article
  pages or bypass paywalls.
