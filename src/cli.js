#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const sg8 = require('./sg8');

const HELP = `SG-8 — a signal board for your feeds. No API keys, no account.

Usage:
  node src/cli.js demo [--json]                 Briefing from built-in sample stories
  node src/cli.js brief [options]               Ranked briefing (Markdown)
  node src/cli.js clusters [options]            Ranked story clusters (JSON with --json)
  node src/cli.js search "<query>" [options]    Search stories
  node src/cli.js stats [options]               Source/category/term statistics
  node src/cli.js opml-import <file.opml>       OPML -> feeds JSON
  node src/cli.js opml-export <feeds.json>      Feeds JSON -> OPML
  node src/cli.js serve [--port 4178] [options] Web dashboard + /api/brief

Feed options (brief/clusters/search/stats/serve):
  --feeds <file.json>    Feed list to fetch live: [{name, url, category}]
  --file <feed.xml>      Local RSS/Atom/JSON feed file (repeatable)
  --watch "a,b:2"        Watchlist terms, optional :weight
  --hours <n>            Only stories from the last n hours
  --limit <n>            Max clusters/results (default 10)
  --json                 Machine-readable output

With no --feeds/--file, the built-in sample stories are used.
`;

function parseArgs(argv) {
  const args = { _: [], file: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.json = true;
    else if (a === '--file') args.file.push(argv[++i]);
    else if (a.startsWith('--')) args[a.slice(2)] = argv[++i];
    else args._.push(a);
  }
  return args;
}

/** Sample stories with fresh timestamps, so `demo` always looks alive. */
function sampleItems(now = Date.now()) {
  const h = 3600000;
  const mk = (title, source, hoursAgo, categories, summary) => sg8.normalizeItem({
    title, source, categories, summary,
    url: 'https://example.com/' + title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    publishedAt: new Date(now - hoursAgo * h).toISOString(),
  }, source);
  return [
    mk('Central bank holds rates steady as inflation cools for third month', 'Wire Service', 2, ['economy'], 'Policymakers kept the benchmark rate unchanged, citing cooling inflation and steady jobs growth.'),
    mk('Central bank keeps rates unchanged, inflation cools again', 'Market Daily', 3, ['economy', 'markets'], 'The central bank held rates steady for a third month as inflation cooled.'),
    mk('Inflation cools, central bank holds rates steady', 'Global Post', 5, ['economy'], 'Inflation cooled again and the central bank left rates where they were.'),
    mk('Open-source model tops coding benchmark with half the parameters', 'Tech Review', 4, ['ai', 'open source'], 'A community-trained model beat larger rivals on a public coding benchmark.'),
    mk('Community model beats giants on coding benchmark', 'Dev Weekly', 6, ['ai'], 'The open-source release topped the coding benchmark despite its small size.'),
    mk('River levels rise after week of heavy rain, towns prepare sandbags', 'Regional News', 1, ['weather'], 'Emergency crews warned rivers could burst banks after a week of rain.'),
    mk('Towns sandbag as river levels keep rising', 'Wire Service', 2, ['weather', 'climate'], 'River levels rose again overnight; towns prepared sandbags.'),
    mk('City council approves night bus network after two-year campaign', 'City Gazette', 9, ['transport'], 'The night bus network starts in spring with twelve routes.'),
    mk('Championship final goes to last over in thriller', 'Sports Desk', 7, ['sport'], 'A last-over finish decided the championship final.'),
    mk('New telescope array releases first deep-field images', 'Science Journal', 12, ['science', 'space'], 'Astronomers published the first images from the new telescope array.'),
    mk('Deep-field images from new telescope array stun astronomers', 'Global Post', 14, ['science'], 'The telescope array deep-field images show galaxies never seen before.'),
    mk('Farmers trial drought-resistant rice in three districts', 'Agri Times', 20, ['agriculture', 'climate'], 'Field trials of drought-resistant rice began in three districts.'),
  ];
}

async function loadItems(args) {
  const items = [];
  const errors = [];
  if (args.feeds) {
    const config = JSON.parse(fs.readFileSync(args.feeds, 'utf8'));
    const fetched = await sg8.fetchFeeds(config);
    items.push(...fetched.items);
    errors.push(...fetched.errors);
  }
  for (const file of args.file) {
    const body = fs.readFileSync(file, 'utf8');
    const parsed = body.trimStart().startsWith('{') || body.trimStart().startsWith('[')
      ? sg8.parseJsonFeed(body, path.basename(file))
      : sg8.parseFeed(body, path.basename(file));
    items.push(...parsed.items);
  }
  if (!args.feeds && !args.file.length) items.push(...sampleItems());
  return { items, errors };
}

function optionsFrom(args) {
  return {
    watch: args.watch,
    hours: args.hours ? Number(args.hours) : undefined,
    limit: args.limit ? Number(args.limit) : 10,
  };
}

function createServer(getItems, options = {}) {
  const webFile = path.join(__dirname, '..', 'web', 'index.html');
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/' || url.pathname === '/index.html') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(fs.readFileSync(webFile, 'utf8'));
      } else if (url.pathname === '/api/brief') {
        const { items, errors } = await getItems();
        const ranked = sg8.rankClusters(items, { ...options, watch: url.searchParams.get('watch') || options.watch });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ clusters: ranked.clusters.slice(0, 25), stats: sg8.stats(items), errors }, null, 2));
      } else if (url.pathname === '/api/search') {
        const { items } = await getItems();
        const results = sg8.searchItems(items, url.searchParams.get('q') || '');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(results, null, 2));
      } else if (url.pathname === '/api/brief.md') {
        const { items } = await getItems();
        res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8' });
        res.end(sg8.briefing(items, options));
      } else {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not found');
      }
    } catch (err) {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(String(err && err.message || err));
    }
  });
}

async function main(argv) {
  const args = parseArgs(argv);
  const cmd = args._[0] || 'help';

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') { console.log(HELP); return; }

  if (cmd === 'demo') {
    const items = sampleItems();
    if (args.json) console.log(JSON.stringify(sg8.rankClusters(items, optionsFrom(args)), null, 2));
    else console.log(sg8.briefing(items, optionsFrom(args)));
    return;
  }

  if (cmd === 'opml-import') {
    const feeds = sg8.parseOpml(fs.readFileSync(args._[1], 'utf8'));
    console.log(JSON.stringify(feeds, null, 2));
    return;
  }
  if (cmd === 'opml-export') {
    const feeds = sg8.validateFeeds(JSON.parse(fs.readFileSync(args._[1], 'utf8')));
    console.log(sg8.toOpml(feeds));
    return;
  }

  if (cmd === 'serve') {
    const port = Number(args.port) || 4178;
    const server = createServer(() => loadItems(args), optionsFrom(args));
    await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
    console.log(`SG-8 dashboard: http://127.0.0.1:${port}  (API: /api/brief, /api/search?q=, /api/brief.md)`);
    return;
  }

  const { items, errors } = await loadItems(args);
  for (const e of errors) console.error(`warning: feed "${e.name}" failed: ${e.error}`);

  if (cmd === 'brief') {
    if (args.json) console.log(JSON.stringify(sg8.rankClusters(items, optionsFrom(args)), null, 2));
    else console.log(sg8.briefing(items, optionsFrom(args)));
  } else if (cmd === 'clusters') {
    const ranked = sg8.rankClusters(items, optionsFrom(args));
    if (args.json) console.log(JSON.stringify(ranked, null, 2));
    else for (const c of ranked.clusters.slice(0, optionsFrom(args).limit)) {
      console.log(`[${String(c.score).padStart(3)}] ${c.headline}  (${c.sources.join(', ')})`);
    }
  } else if (cmd === 'search') {
    const results = sg8.searchItems(items, args._.slice(1).join(' '), optionsFrom(args).limit);
    if (args.json) console.log(JSON.stringify(results, null, 2));
    else for (const r of results) console.log(`[${r.score}] [${r.item.source}] ${r.item.title}${r.item.url ? ' — ' + r.item.url : ''}`);
    if (!results.length) console.log('No matches.');
  } else if (cmd === 'stats') {
    console.log(JSON.stringify(sg8.stats(items), null, 2));
  } else {
    console.error('Unknown command: ' + cmd + '\n');
    console.log(HELP);
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error('error: ' + (err && err.message || err));
    process.exitCode = 1;
  });
}

module.exports = { sampleItems, loadItems, createServer, parseArgs };
