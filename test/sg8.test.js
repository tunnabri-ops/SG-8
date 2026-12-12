'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const sg8 = require('../src/sg8');
const { sampleItems, createServer } = require('../src/cli');

const root = path.join(__dirname, '..');
let passed = 0;
const pending = [];
function test(name, fn) {
  const run = async () => { await fn(); passed++; console.log('ok - ' + name); };
  pending.push(run().catch((err) => { console.error('FAIL - ' + name); throw err; }));
}
const NOW = '2026-12-12T09:00:00.000Z';

test('parses RSS items with categories, dates and CDATA', () => {
  const { source, items } = sg8.parseFeed(fs.readFileSync(path.join(root, 'examples/sample.rss'), 'utf8'));
  assert.strictEqual(source, 'Example Wire');
  assert.strictEqual(items.length, 2);
  assert.strictEqual(items[0].categories[0], 'transport');
  assert.strictEqual(items[0].publishedAt, '2026-12-08T08:00:00.000Z');
  assert.ok(items[0].summary.includes('reopened to traffic'));
});

test('parses Atom entries with alternate links and author', () => {
  const { items } = sg8.parseFeed(fs.readFileSync(path.join(root, 'examples/sample.atom'), 'utf8'));
  assert.strictEqual(items.length, 2);
  assert.strictEqual(items[0].url, 'https://example.org/bridge-reopens');
  assert.strictEqual(items[0].author, 'A. Reporter');
  assert.deepStrictEqual(items[0].categories, ['transport']);
});

test('decodes entities and strips HTML', () => {
  assert.strictEqual(sg8.stripHtml('<p>Fish &amp; Chips &#8212; &quot;best&quot;</p>'), 'Fish & Chips — "best"');
});

test('canonical URL drops tracking params and www', () => {
  assert.strictEqual(
    sg8.canonicalUrl('https://www.Example.com/story/?utm_source=x&id=7#top'),
    'https://example.com/story?id=7');
});

test('parses JSON Feed and plain arrays', () => {
  const feed = sg8.parseJsonFeed({ title: 'JF', items: [{ id: '1', title: 'Hello', url: 'https://e.com/1', date_published: NOW, tags: ['a'] }] });
  assert.strictEqual(feed.items[0].source, 'JF');
  assert.deepStrictEqual(feed.items[0].categories, ['a']);
  assert.strictEqual(sg8.parseJsonFeed([{ title: 'Solo' }]).items.length, 1);
});

test('dedupe removes same URL and same normalized title', () => {
  const items = [
    sg8.normalizeItem({ title: 'Big story breaks', url: 'https://e.com/1?utm_source=x' }, 'A'),
    sg8.normalizeItem({ title: 'Big story breaks!', url: 'https://e.com/1' }, 'B'),
    sg8.normalizeItem({ title: 'Another story entirely', url: 'https://e.com/2' }, 'A'),
  ];
  const { items: unique, removed } = sg8.dedupe(items);
  assert.strictEqual(unique.length, 2);
  assert.strictEqual(removed, 1);
});

test('clusters the same story from different sources', () => {
  const ranked = sg8.rankClusters(sampleItems(new Date(NOW).getTime()), { now: NOW });
  const bank = ranked.clusters.find((c) => c.headline.toLowerCase().includes('central bank'));
  assert.ok(bank, 'central bank cluster exists');
  assert.strictEqual(bank.items.length, 3);
  assert.strictEqual(bank.sources.length, 3);
});

test('does not cluster unrelated stories together', () => {
  const ranked = sg8.rankClusters(sampleItems(new Date(NOW).getTime()), { now: NOW });
  assert.ok(ranked.clusters.length >= 5);
  for (const c of ranked.clusters) {
    const titles = c.items.map((i) => i.title.toLowerCase()).join(' ');
    assert.ok(!(titles.includes('bus') && titles.includes('telescope')));
  }
});

test('score is 0-100 with a breakdown that sums to it', () => {
  const ranked = sg8.rankClusters(sampleItems(new Date(NOW).getTime()), { now: NOW, watch: 'inflation' });
  for (const c of ranked.clusters) {
    assert.ok(c.score >= 0 && c.score <= 100);
    const sum = Object.values(c.breakdown).reduce((a, b) => a + b, 0);
    assert.strictEqual(Math.min(100, sum), c.score);
  }
  assert.ok(ranked.clusters[0].score >= ranked.clusters[ranked.clusters.length - 1].score);
});

test('watchlist boosts and tags matching clusters', () => {
  const plain = sg8.rankClusters(sampleItems(new Date(NOW).getTime()), { now: NOW });
  const watched = sg8.rankClusters(sampleItems(new Date(NOW).getTime()), { now: NOW, watch: 'telescope:2' });
  const find = (r) => r.clusters.find((c) => c.headline.toLowerCase().includes('telescope'));
  assert.ok(find(watched).score > find(plain).score);
  assert.deepStrictEqual(find(watched).watchHits, ['telescope']);
});

test('recency: fresher cluster outscores an identical stale one', () => {
  const mk = (iso) => sg8.normalizeItem({ title: 'Harbour bridge reopens after repairs', publishedAt: iso }, 'A');
  const fresh = sg8.scoreCluster(sg8.clusterItems([mk(NOW)])[0], { now: NOW });
  const stale = sg8.scoreCluster(sg8.clusterItems([mk('2026-12-01T09:00:00.000Z')])[0], { now: NOW });
  assert.ok(fresh.score > stale.score);
});

test('hours window filters old stories', () => {
  const ranked = sg8.rankClusters(sampleItems(new Date(NOW).getTime()), { now: NOW, hours: 3 });
  assert.ok(ranked.inWindow < ranked.uniqueItems);
  assert.ok(ranked.clusters.every((c) => c.ageHours <= 3.1));
});

test('search ranks title matches first', () => {
  const results = sg8.searchItems(sampleItems(new Date(NOW).getTime()), 'telescope array');
  assert.ok(results.length >= 2);
  assert.ok(results[0].item.title.toLowerCase().includes('telescope'));
  assert.strictEqual(sg8.searchItems(sampleItems(), 'zzzznope').length, 0);
});

test('stats counts sources, categories and rising terms', () => {
  const s = sg8.stats(sampleItems(new Date(NOW).getTime()), { now: NOW });
  assert.strictEqual(s.items, 12);
  assert.ok(s.sources >= 8);
  assert.ok(s.byCategory.economy >= 3);
  assert.ok(s.topTerms.some((t) => t.term === 'bank'));
  assert.strictEqual(s.last24h, 12);
});

test('briefing is Markdown with top signals and watchlist section', () => {
  const md = sg8.briefing(sampleItems(new Date(NOW).getTime()), { now: NOW, watch: 'river' });
  assert.ok(md.startsWith('# Signal briefing — 2026-12-12'));
  assert.ok(md.includes('## Top signals'));
  assert.ok(md.includes('## Watchlist hits'));
  assert.ok(md.includes('## Rising terms'));
});

test('OPML round-trips feed lists', () => {
  const feeds = [{ name: 'BBC', url: 'https://example.com/bbc.xml', category: 'world' },
                 { name: 'HN', url: 'https://example.com/hn.xml', category: '' }];
  const parsed = sg8.parseOpml(sg8.toOpml(feeds));
  assert.strictEqual(parsed.length, 2);
  assert.strictEqual(parsed[0].name, 'BBC');
  assert.strictEqual(parsed[0].url, 'https://example.com/bbc.xml');
  const nested = sg8.parseOpml('<opml><body><outline text="Tech"><outline text="HN" xmlUrl="https://e.com/hn"/></outline></body></opml>');
  assert.strictEqual(nested[0].category, 'Tech');
});

test('validateFeeds rejects bad configs', () => {
  assert.throws(() => sg8.validateFeeds([]));
  assert.throws(() => sg8.validateFeeds([{ url: 'ftp://x' }]));
  assert.strictEqual(sg8.validateFeeds(['https://example.com/feed'])[0].name, 'example.com');
});

test('fetchFeeds survives a dead feed and reports it', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/rss') { res.end(fs.readFileSync(path.join(root, 'examples/sample.rss'))); }
    else { res.statusCode = 500; res.end('boom'); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    const out = await sg8.fetchFeeds([
      { name: 'Good', url: `http://127.0.0.1:${port}/rss` },
      { name: 'Bad', url: `http://127.0.0.1:${port}/dead` },
    ]);
    assert.strictEqual(out.items.length, 2);
    assert.strictEqual(out.errors.length, 1);
    assert.strictEqual(out.errors[0].name, 'Bad');
  } finally { server.close(); }
});

test('CLI demo prints a briefing', () => {
  const out = execFileSync(process.execPath, [path.join(root, 'src/cli.js'), 'demo'], { encoding: 'utf8' });
  assert.ok(out.includes('# Signal briefing'));
  assert.ok(out.includes('## Top signals'));
});

test('CLI brief reads local feed files', () => {
  const out = execFileSync(process.execPath, [
    path.join(root, 'src/cli.js'), 'clusters', '--json',
    '--file', path.join(root, 'examples/sample.rss'),
    '--file', path.join(root, 'examples/sample.atom'),
  ], { encoding: 'utf8' });
  const ranked = JSON.parse(out);
  const bridge = ranked.clusters.find((c) => c.headline.toLowerCase().includes('bridge'));
  assert.ok(bridge && bridge.items.length === 2, 'bridge story clustered across RSS+Atom');
});

test('web dashboard serves page and API', async () => {
  const server = createServer(async () => ({ items: sampleItems(), errors: [] }), {});
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    const page = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    assert.ok(page.includes('SG<span>-8</span> Signal Board'));
    const api = await (await fetch(`http://127.0.0.1:${port}/api/brief`)).json();
    assert.ok(api.clusters.length >= 5);
    assert.ok(api.stats.items === 12);
    const md = await (await fetch(`http://127.0.0.1:${port}/api/brief.md`)).text();
    assert.ok(md.startsWith('# Signal briefing'));
  } finally { server.close(); }
});

test('MCP server lists tools and answers a brief call', async () => {
  const child = spawn(process.execPath, [path.join(root, 'src/mcp.js')], { stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = '';
  const lines = [];
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => { buf += d; });
  const waitFor = async (n) => {
    for (let i = 0; i < 100 && buf.trim().split('\n').filter(Boolean).length < n; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    return buf.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  };
  try {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'signal_brief', arguments: { watch: 'river' } } }) + '\n');
    const replies = await waitFor(3);
    assert.strictEqual(replies[0].result.serverInfo.name, 'sg8');
    assert.strictEqual(replies[1].result.tools.length, 4);
    assert.ok(replies[2].result.content[0].text.includes('# Signal briefing'));
  } finally { child.kill(); }
});

(async () => {
  await Promise.all(pending);
  console.log(`\n${passed}/${pending.length} tests passed`);
  if (passed !== pending.length) process.exitCode = 1;
})().catch((err) => { console.error(err); process.exitCode = 1; });
