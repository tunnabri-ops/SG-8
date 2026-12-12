'use strict';
/**
 * SG-8 core — turn a pile of RSS/Atom/JSON feeds into a ranked signal board.
 * Pure functions, zero dependencies. Node >= 18 (global fetch for live feeds).
 */

const STOPWORDS = new Set(('the a an and or of to in on for with at by from as is are was were be been ' +
  'it its this that these those after before over under into about says said will would can could ' +
  'new more than then them they their there here what when where which while who whom how all any ' +
  'not no yes if but so such only also just out up down off again further once during each other').split(' '));

const TRACKING_PARAMS = /^(utm_|fbclid$|gclid$|mc_cid$|mc_eid$|ref$|source$)/i;

function decodeEntities(s) {
  if (!s) return '';
  return String(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function stripHtml(s) {
  return decodeEntities(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function tagText(block, names) {
  for (const name of names) {
    const re = new RegExp('<' + name.replace(':', '\\:') + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name.replace(':', '\\:') + '>', 'i');
    const m = block.match(re);
    if (m) return stripHtml(m[1]);
  }
  return '';
}

function tagAttr(block, name, attr) {
  const re = new RegExp('<' + name + '\\b[^>]*\\b' + attr + '\\s*=\\s*"([^"]*)"', 'i');
  const m = block.match(re);
  return m ? decodeEntities(m[1]).trim() : '';
}

function allTagText(block, name) {
  const re = new RegExp('<' + name.replace(':', '\\:') + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name.replace(':', '\\:') + '>', 'gi');
  const out = [];
  let m;
  while ((m = re.exec(block)) !== null) {
    const v = stripHtml(m[1]);
    if (v) out.push(v);
  }
  return out;
}

function parseDate(v) {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

function canonicalUrl(url) {
  if (!url) return '';
  try {
    const u = new URL(String(url).trim());
    u.hash = '';
    for (const key of [...u.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(key)) u.searchParams.delete(key);
    }
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) u.pathname = u.pathname.slice(0, -1);
    return u.toString();
  } catch {
    return String(url).trim();
  }
}

function normalizeItem(raw, source) {
  const title = stripHtml(raw.title || '').slice(0, 300);
  const url = canonicalUrl(raw.url || raw.link || '');
  return {
    id: raw.id || url || title.toLowerCase(),
    title,
    url,
    summary: stripHtml(raw.summary || raw.description || '').slice(0, 1000),
    author: stripHtml(raw.author || ''),
    categories: [...new Set((raw.categories || []).map((c) => stripHtml(c)).filter(Boolean))],
    publishedAt: parseDate(raw.publishedAt || raw.date || raw.pubDate),
    source: source || raw.source || 'unknown',
  };
}

/** Parse an RSS 2.0, Atom, or RDF feed document into normalized items. */
function parseFeed(xml, source) {
  const text = String(xml || '');
  const feedTitle = tagText(text.split(/<item[\s>]/i)[0].split(/<entry[\s>]/i)[0], ['title']);
  const src = source || feedTitle || 'feed';
  const items = [];

  const itemBlocks = text.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) || [];
  for (const block of itemBlocks) {
    items.push(normalizeItem({
      id: tagText(block, ['guid']),
      title: tagText(block, ['title']),
      url: tagText(block, ['link']) || tagAttr(block, 'link', 'href'),
      summary: tagText(block, ['description', 'content:encoded', 'summary']),
      author: tagText(block, ['author', 'dc:creator']),
      categories: allTagText(block, 'category'),
      publishedAt: tagText(block, ['pubDate', 'dc:date', 'date']),
    }, src));
  }

  const entryBlocks = text.match(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi) || [];
  for (const block of entryBlocks) {
    const links = block.match(/<link\b[^>]*>/gi) || [];
    let url = '';
    for (const l of links) {
      const rel = (l.match(/\brel\s*=\s*"([^"]*)"/i) || [])[1];
      const href = (l.match(/\bhref\s*=\s*"([^"]*)"/i) || [])[1];
      if (href && (!rel || rel === 'alternate')) { url = decodeEntities(href); break; }
      if (href && !url) url = decodeEntities(href);
    }
    const cats = [];
    for (const c of block.match(/<category\b[^>]*>/gi) || []) {
      const term = (c.match(/\bterm\s*=\s*"([^"]*)"/i) || [])[1];
      if (term) cats.push(decodeEntities(term));
    }
    items.push(normalizeItem({
      id: tagText(block, ['id']),
      title: tagText(block, ['title']),
      url,
      summary: tagText(block, ['summary', 'content']),
      author: tagText(block, ['name']),
      categories: cats.length ? cats : allTagText(block, 'category'),
      publishedAt: tagText(block, ['published', 'updated']),
    }, src));
  }

  return { source: src, title: feedTitle, items: items.filter((i) => i.title || i.url) };
}

/** Parse a JSON Feed (jsonfeed.org) document or a plain array of items. */
function parseJsonFeed(json, source) {
  const data = typeof json === 'string' ? JSON.parse(json) : json;
  const list = Array.isArray(data) ? data : (data.items || []);
  const src = source || (data && data.title) || 'json-feed';
  const items = list.map((it) => normalizeItem({
    id: it.id,
    title: it.title,
    url: it.url || it.external_url || it.link,
    summary: it.summary || it.content_text || it.content_html || it.description,
    author: (it.author && it.author.name) || it.author || '',
    categories: it.tags || it.categories || [],
    publishedAt: it.date_published || it.publishedAt || it.date,
    source: it.source,
  }, it.source || src));
  return { source: src, title: (data && data.title) || src, items: items.filter((i) => i.title || i.url) };
}

function tokenize(text) {
  return stripHtml(text || '')
    .toLowerCase()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
}

function titleKey(title) {
  return tokenize(title).sort().join(' ');
}

/** Remove duplicates by canonical URL first, then by normalized title. */
function dedupe(items) {
  const seenUrl = new Set();
  const seenTitle = new Set();
  const out = [];
  let removed = 0;
  for (const item of items) {
    const tk = titleKey(item.title);
    if ((item.url && seenUrl.has(item.url)) || (tk && seenTitle.has(tk))) { removed++; continue; }
    if (item.url) seenUrl.add(item.url);
    if (tk) seenTitle.add(tk);
    out.push(item);
  }
  return { items: out, removed };
}

function similarity(aTokens, bTokens) {
  if (!aTokens.size || !bTokens.size) return 0;
  let inter = 0;
  for (const t of aTokens) if (bTokens.has(t)) inter++;
  // Overlap coefficient: tolerant of one headline being a longer rewrite.
  return inter / Math.min(aTokens.size, bTokens.size);
}

/**
 * Cluster items that report the same story. Union-find over title+summary
 * token overlap; threshold is the overlap coefficient (0..1).
 */
function clusterItems(items, threshold = 0.5) {
  // Headlines carry the story identity; summaries only help short titles.
  const tokenSets = items.map((i) => {
    const title = new Set(tokenize(i.title));
    return title.size >= 3 ? title : new Set(tokenize(i.title + ' ' + i.summary.slice(0, 200)));
  });
  const parent = items.map((_, i) => i);
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (similarity(tokenSets[i], tokenSets[j]) >= threshold) {
        parent[find(i)] = find(j);
      }
    }
  }
  const groups = new Map();
  items.forEach((item, i) => {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(item);
  });
  return [...groups.values()].map((group) => {
    const sorted = [...group].sort((a, b) =>
      String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')));
    return {
      headline: sorted[0].title,
      items: sorted,
      sources: [...new Set(group.map((i) => i.source))],
      categories: [...new Set(group.flatMap((i) => i.categories))],
      latestAt: sorted[0].publishedAt,
      firstAt: sorted[sorted.length - 1].publishedAt,
    };
  });
}

function parseWatchlist(watch) {
  if (!watch) return [];
  const list = Array.isArray(watch) ? watch : String(watch).split(',');
  return list.map((w) => {
    if (w && typeof w === 'object') return { term: String(w.term || '').trim().toLowerCase(), weight: Number(w.weight) || 1 };
    const [term, weight] = String(w).split(':');
    return { term: term.trim().toLowerCase(), weight: Number(weight) || 1 };
  }).filter((w) => w.term);
}

function watchHits(cluster, watchlist) {
  const hay = cluster.items.map((i) => (i.title + ' ' + i.summary + ' ' + i.categories.join(' ')).toLowerCase()).join('\n');
  return watchlist.filter((w) => hay.includes(w.term));
}

/**
 * Transparent 0-100 signal score. Every point is explained in `breakdown`:
 * recency (40), source diversity (25), corroboration (15),
 * watchlist (15), category spread (5).
 */
function scoreCluster(cluster, options = {}) {
  const now = options.now ? new Date(options.now).getTime() : Date.now();
  const watchlist = parseWatchlist(options.watch);
  const latest = cluster.latestAt ? new Date(cluster.latestAt).getTime() : null;
  const ageHours = latest === null ? 72 : Math.max(0, (now - latest) / 3600000);
  const recency = Math.round(40 * Math.exp(-ageHours / 36));
  const diversity = Math.min(25, cluster.sources.length * 8);
  const corroboration = Math.min(15, Math.max(0, cluster.items.length - 1) * 5);
  const hits = watchHits(cluster, watchlist);
  const watchScore = Math.min(15, hits.reduce((sum, h) => sum + 6 * h.weight, 0));
  const categoryScore = Math.min(5, cluster.categories.length * 2);
  const score = Math.min(100, recency + diversity + corroboration + watchScore + categoryScore);
  return {
    ...cluster,
    score,
    ageHours: Math.round(ageHours * 10) / 10,
    watchHits: hits.map((h) => h.term),
    breakdown: { recency, diversity, corroboration, watchlist: watchScore, categories: categoryScore },
  };
}

function rankClusters(items, options = {}) {
  const { items: unique, removed } = dedupe(items);
  const hours = options.hours ? Number(options.hours) : null;
  const now = options.now ? new Date(options.now).getTime() : Date.now();
  const inWindow = hours
    ? unique.filter((i) => !i.publishedAt || now - new Date(i.publishedAt).getTime() <= hours * 3600000)
    : unique;
  const clusters = clusterItems(inWindow, options.threshold)
    .map((c) => scoreCluster(c, options))
    .sort((a, b) => b.score - a.score || String(b.latestAt || '').localeCompare(String(a.latestAt || '')));
  return { clusters, totalItems: items.length, uniqueItems: unique.length, duplicatesRemoved: removed, inWindow: inWindow.length };
}

function topTerms(items, limit = 15) {
  const counts = new Map();
  const docFreq = new Map();
  for (const item of items) {
    const tokens = tokenize(item.title + ' ' + item.summary);
    for (const t of tokens) counts.set(t, (counts.get(t) || 0) + 1);
    for (const t of new Set(tokens)) docFreq.set(t, (docFreq.get(t) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([term, count]) => ({ term, count, documents: docFreq.get(term) }))
    .sort((a, b) => b.documents - a.documents || b.count - a.count)
    .slice(0, limit);
}

function stats(items, options = {}) {
  const now = options.now ? new Date(options.now).getTime() : Date.now();
  const bySource = {};
  const byCategory = {};
  let last24h = 0;
  let undated = 0;
  for (const item of items) {
    bySource[item.source] = (bySource[item.source] || 0) + 1;
    for (const c of item.categories) byCategory[c] = (byCategory[c] || 0) + 1;
    if (!item.publishedAt) undated++;
    else if (now - new Date(item.publishedAt).getTime() <= 24 * 3600000) last24h++;
  }
  const sortObj = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));
  return {
    items: items.length,
    sources: Object.keys(bySource).length,
    categories: Object.keys(byCategory).length,
    last24h,
    undated,
    bySource: sortObj(bySource),
    byCategory: sortObj(byCategory),
    topTerms: topTerms(items, 12),
  };
}

/** Ranked keyword search over items (title matches weigh 3x). */
function searchItems(items, query, limit = 20) {
  const terms = tokenize(query);
  if (!terms.length) return [];
  const phrase = String(query).trim().toLowerCase();
  return items.map((item) => {
    const title = item.title.toLowerCase();
    const body = (item.summary + ' ' + item.categories.join(' ')).toLowerCase();
    let score = 0;
    for (const t of terms) {
      if (title.includes(t)) score += 3;
      if (body.includes(t)) score += 1;
    }
    if (phrase.length > 2 && title.includes(phrase)) score += 5;
    return { item, score };
  }).filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || String(b.item.publishedAt || '').localeCompare(String(a.item.publishedAt || '')))
    .slice(0, limit);
}

function fmtTime(iso) {
  if (!iso) return 'undated';
  return iso.replace('T', ' ').slice(0, 16) + ' UTC';
}

/** Markdown morning briefing from ranked clusters. */
function briefing(items, options = {}) {
  const limit = options.limit || 10;
  const ranked = rankClusters(items, options);
  const s = stats(items, options);
  const now = options.now ? new Date(options.now) : new Date();
  const lines = [];
  lines.push('# Signal briefing — ' + now.toISOString().slice(0, 10));
  lines.push('');
  lines.push(`_${ranked.uniqueItems} stories from ${s.sources} sources (${ranked.duplicatesRemoved} duplicates removed, ${s.last24h} in the last 24h). Scores are transparent heuristics, not importance judgements._`);
  lines.push('');
  lines.push('## Top signals');
  lines.push('');
  ranked.clusters.slice(0, limit).forEach((c, i) => {
    const watch = c.watchHits.length ? ` · watch: ${c.watchHits.join(', ')}` : '';
    lines.push(`${i + 1}. **[${c.score}] ${c.headline}**`);
    lines.push(`   ${c.sources.length} source${c.sources.length === 1 ? '' : 's'} (${c.sources.join(', ')}) · ${c.items.length} report${c.items.length === 1 ? '' : 's'} · latest ${fmtTime(c.latestAt)}${watch}`);
    for (const item of c.items.slice(0, 3)) {
      lines.push(`   - [${item.source}] ${item.title}${item.url ? ` — ${item.url}` : ''}`);
    }
    lines.push('');
  });
  const watched = ranked.clusters.filter((c) => c.watchHits.length);
  if (watched.length) {
    lines.push('## Watchlist hits');
    lines.push('');
    for (const c of watched) lines.push(`- [${c.score}] ${c.headline} (${c.watchHits.join(', ')})`);
    lines.push('');
  }
  if (s.topTerms.length) {
    lines.push('## Rising terms');
    lines.push('');
    lines.push(s.topTerms.map((t) => `\`${t.term}\` ×${t.documents}`).join(' · '));
    lines.push('');
  }
  lines.push('## Sources');
  lines.push('');
  for (const [source, count] of Object.entries(s.bySource)) lines.push(`- ${source}: ${count}`);
  lines.push('');
  return lines.join('\n');
}

/** Parse an OPML subscription list into [{name, url, category}]. */
function parseOpml(xml) {
  const feeds = [];
  const stack = [];
  const re = /<outline\b([^>]*?)(\/?)>|<\/outline>/gi;
  let m;
  while ((m = re.exec(String(xml))) !== null) {
    if (m[0].startsWith('</')) { stack.pop(); continue; }
    const attrs = m[1] || '';
    const get = (name) => {
      const a = attrs.match(new RegExp('\\b' + name + '\\s*=\\s*"([^"]*)"', 'i'));
      return a ? decodeEntities(a[1]) : '';
    };
    const url = get('xmlUrl');
    const name = get('title') || get('text');
    if (url) feeds.push({ name: name || url, url, category: stack[stack.length - 1] || '' });
    if (m[2] !== '/') stack.push(name);
  }
  return feeds;
}

function toOpml(feeds, title = 'SG-8 feeds') {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<opml version="2.0">',
    `  <head><title>${esc(title)}</title></head>`, '  <body>'];
  for (const f of feeds) {
    lines.push(`    <outline text="${esc(f.name || f.url)}" title="${esc(f.name || f.url)}" type="rss" xmlUrl="${esc(f.url)}"${f.category ? ` category="${esc(f.category)}"` : ''}/>`);
  }
  lines.push('  </body>', '</opml>', '');
  return lines.join('\n');
}

/** Validate a feeds config: [{name?, url, category?}] or {feeds:[...]}. */
function validateFeeds(config) {
  const list = Array.isArray(config) ? config : (config && config.feeds);
  if (!Array.isArray(list) || !list.length) throw new Error('feeds config must be a non-empty array or {feeds:[...]}');
  return list.map((f, i) => {
    const url = typeof f === 'string' ? f : f && f.url;
    if (!url || !/^https?:\/\//i.test(url)) throw new Error(`feed #${i + 1} needs an http(s) url`);
    return { name: (f && f.name) || new URL(url).hostname, url, category: (f && f.category) || '' };
  });
}

/**
 * Fetch feeds live. One dead feed never kills the run: failures are
 * returned in `errors` with the reason.
 */
async function fetchFeeds(feeds, options = {}) {
  const timeoutMs = options.timeoutMs || 10000;
  const fetchImpl = options.fetch || globalThis.fetch;
  const results = await Promise.all(validateFeeds(feeds).map(async (feed) => {
    try {
      const res = await fetchImpl(feed.url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'user-agent': 'SG-8/1.0 (+https://github.com/tunnabri-ops/SG-8)', accept: 'application/rss+xml, application/atom+xml, application/json, text/xml, */*' },
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const body = await res.text();
      const parsed = body.trimStart().startsWith('{') || body.trimStart().startsWith('[')
        ? parseJsonFeed(body, feed.name)
        : parseFeed(body, feed.name);
      for (const item of parsed.items) {
        if (feed.category && !item.categories.includes(feed.category)) item.categories.push(feed.category);
      }
      return { feed, items: parsed.items, error: null };
    } catch (err) {
      return { feed, items: [], error: String(err && err.message || err) };
    }
  }));
  return {
    items: results.flatMap((r) => r.items),
    errors: results.filter((r) => r.error).map((r) => ({ name: r.feed.name, url: r.feed.url, error: r.error })),
    perFeed: results.map((r) => ({ name: r.feed.name, url: r.feed.url, items: r.items.length, error: r.error })),
  };
}

module.exports = {
  decodeEntities, stripHtml, canonicalUrl, normalizeItem,
  parseFeed, parseJsonFeed, tokenize, titleKey, dedupe, similarity,
  clusterItems, parseWatchlist, scoreCluster, rankClusters,
  topTerms, stats, searchItems, briefing, parseOpml, toOpml,
  validateFeeds, fetchFeeds,
};
