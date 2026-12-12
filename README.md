# SG-8 — Signal Board

**Your feeds, clustered by story and ranked by signal — not by who shouted last.**

Point SG-8 at the RSS, Atom, or JSON feeds you already follow. It removes
duplicates, groups different outlets' reports of the *same story* into one
cluster, scores every cluster 0–100 with a fully transparent breakdown, and
hands you a short Markdown briefing: top signals, watchlist hits, rising
terms, and per-source counts. No account, no API key, no tracking, zero
dependencies.

![Node](https://img.shields.io/badge/node-%3E%3D18-brightgreen)
![Dependencies](https://img.shields.io/badge/dependencies-0-blue)
![License](https://img.shields.io/badge/license-MIT-lightgrey)
![Tests](https://img.shields.io/badge/tests-22%2F22-brightgreen)

## Quick start

```bash
git clone https://github.com/tunnabri-ops/SG-8.git
cd SG-8
node src/cli.js demo            # briefing from built-in sample stories
```

With your own feeds:

```bash
# examples/feeds.json is a starter list — edit it with your feeds
node src/cli.js brief --feeds examples/feeds.json --watch "earthquake,ai:2" --hours 48

# or from feed files you already have
node src/cli.js brief --file examples/sample.rss --file examples/sample.atom

node src/cli.js serve --feeds examples/feeds.json   # dashboard at http://127.0.0.1:4178
```

## What it does

- **Parses RSS 2.0, Atom, and JSON Feed** — CDATA, HTML entities, categories,
  authors, and dates included; also accepts plain JSON arrays of items.
- **Deduplicates** by canonical URL (tracking parameters like `utm_*` are
  stripped) and by normalized headline.
- **Clusters the same story** across outlets using headline token overlap, so
  five rewrites of one event become one signal with five sources.
- **Scores every cluster 0–100, transparently**: recency (40), source
  diversity (25), corroboration (15), watchlist matches (15), category
  spread (5). Every score ships with its breakdown — hover it in the
  dashboard, read it in `--json`.
- **Watchlists** with weights: `--watch "flood:2,rates,launch"` boosts and
  flags matching clusters and adds a dedicated briefing section.
- **Morning briefing** in Markdown: top signals with source links, watchlist
  hits, rising terms, and source counts. Save it, mail it, commit it.
- **Search** across stories (title matches first), **stats** per source and
  category, and a **time window** filter (`--hours`).
- **OPML import/export**, so your existing reader's subscription list moves
  in and out freely.
- **Web dashboard** (`web/index.html`, also served by `serve`): paste a feed
  or use the sample, filter, set a watchlist, download the briefing. The
  standalone page runs entirely in your browser.
- **MCP server** (`src/mcp.js`, 4 tools) so an AI agent can ask for your
  briefing, clusters, search, or stats.
- **One dead feed never kills the run** — failures are reported per feed and
  everything else still briefs.

## Commands

```text
node src/cli.js demo [--json]                  Sample briefing
node src/cli.js brief [feed options]           Ranked Markdown briefing
node src/cli.js clusters [feed options]        Ranked clusters (--json for data)
node src/cli.js search "<query>" [options]     Search stories
node src/cli.js stats [feed options]           Source/category/term statistics
node src/cli.js opml-import <file.opml>        OPML -> feeds JSON
node src/cli.js opml-export <feeds.json>       Feeds JSON -> OPML
node src/cli.js serve [--port 4178] [options]  Dashboard + /api/brief, /api/search, /api/brief.md

Feed options: --feeds <file.json>  --file <feed.xml> (repeatable)
              --watch "a,b:2"      --hours <n>   --limit <n>   --json
```

A feeds file is just a list:

```json
[
  { "name": "BBC World", "url": "https://feeds.bbci.co.uk/news/world/rss.xml", "category": "world" },
  { "name": "Hacker News", "url": "https://hnrss.org/frontpage", "category": "tech" }
]
```

## Use it as a library

```js
const sg8 = require('./src/sg8');

const { items, errors } = await sg8.fetchFeeds([
  { name: 'BBC World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
]);
console.log(sg8.briefing(items, { watch: 'climate:2', hours: 24 }));
```

## MCP

```json
{
  "mcpServers": {
    "sg8": { "command": "node", "args": ["/path/to/SG-8/src/mcp.js"] }
  }
}
```

Tools: `signal_brief`, `signal_clusters`, `signal_search`, `signal_stats`.
Each accepts `items` (already-fetched stories) or `feeds` (URLs to fetch
live); with neither, the sample stories are used.

## Honest limits

- Scores are **heuristics, not importance judgements**. A story scores high
  because it is fresh, widely reported, and on your watchlist — SG-8 does not
  verify facts, detect bias, or know what matters to you beyond your terms.
- Clustering is headline-overlap based. Two outlets wording the same event
  very differently may stay separate; two different events with similar
  headlines may merge. The threshold is tunable in `rankClusters`.
- Only feeds are read — no scraping of article pages, no paywall bypass.
  If a feed is truncated, the summary is truncated too.
- Live fetching needs network access and feeds that allow it; per-feed
  failures are reported, never hidden.
- The sample stories are illustrative, with fresh timestamps so `demo`
  always shows a living board.

## Tests

```bash
npm test   # 22 tests: parsers, dedupe, clustering, scoring, watchlist,
           # search, stats, briefing, OPML, live-fetch failure handling,
           # CLI, dashboard API, MCP
```

## Inspired by

The idea of one screen that turns hundreds of feeds into a ranked signal
picture — popularised by [koala73/worldmonitor](https://github.com/koala73/worldmonitor).
SG-8 is an original, dependency-free implementation focused on your own feed
list, transparent scoring, and briefings you can keep. No code, name, or
assets were copied.

## License

MIT — see [LICENSE](LICENSE).
