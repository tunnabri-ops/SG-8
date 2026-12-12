#!/usr/bin/env node
'use strict';
/** SG-8 MCP stdio server: lets an AI agent ask for a signal briefing. */
const sg8 = require('./sg8');
const { sampleItems } = require('./cli');

const TOOLS = [
  {
    name: 'signal_brief',
    description: 'Ranked Markdown briefing from feed items, feed URLs, or the built-in sample. Clusters duplicate reports of the same story and scores each cluster 0-100 with a transparent breakdown.',
    inputSchema: {
      type: 'object',
      properties: {
        items: { type: 'array', description: 'Items: [{title, url, summary, source, categories, publishedAt}]' },
        feeds: { type: 'array', description: 'Feed URLs or [{name, url}] to fetch live (RSS/Atom/JSON Feed)' },
        watch: { type: 'string', description: 'Comma-separated watchlist terms, optional :weight' },
        hours: { type: 'number', description: 'Only stories from the last n hours' },
        limit: { type: 'number', description: 'Max clusters (default 10)' },
      },
    },
  },
  {
    name: 'signal_clusters',
    description: 'Same input as signal_brief, returns ranked clusters as JSON with score breakdowns.',
    inputSchema: {
      type: 'object',
      properties: {
        items: { type: 'array' }, feeds: { type: 'array' },
        watch: { type: 'string' }, hours: { type: 'number' }, limit: { type: 'number' },
      },
    },
  },
  {
    name: 'signal_search',
    description: 'Keyword search over feed items or live feeds, title matches first.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' }, items: { type: 'array' }, feeds: { type: 'array' },
      },
      required: ['query'],
    },
  },
  {
    name: 'signal_stats',
    description: 'Source, category, freshness and rising-term statistics for feed items or live feeds.',
    inputSchema: {
      type: 'object',
      properties: { items: { type: 'array' }, feeds: { type: 'array' } },
    },
  },
];

async function itemsFrom(args) {
  const items = [];
  if (Array.isArray(args.items) && args.items.length) {
    items.push(...args.items.map((it) => sg8.normalizeItem(it, it.source)));
  }
  if (Array.isArray(args.feeds) && args.feeds.length) {
    const fetched = await sg8.fetchFeeds(args.feeds);
    items.push(...fetched.items);
  }
  if (!items.length) items.push(...sampleItems());
  return items;
}

async function callTool(name, args = {}) {
  const items = await itemsFrom(args);
  const options = { watch: args.watch, hours: args.hours, limit: args.limit || 10 };
  if (name === 'signal_brief') return sg8.briefing(items, options);
  if (name === 'signal_clusters') return JSON.stringify(sg8.rankClusters(items, options), null, 2);
  if (name === 'signal_search') return JSON.stringify(sg8.searchItems(items, args.query || ''), null, 2);
  if (name === 'signal_stats') return JSON.stringify(sg8.stats(items), null, 2);
  throw new Error('unknown tool: ' + name);
}

function send(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', async (chunk) => {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.method === 'initialize') {
      send({ jsonrpc: '2.0', id: msg.id, result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'sg8', version: '1.0.0' },
      } });
    } else if (msg.method === 'tools/list') {
      send({ jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS } });
    } else if (msg.method === 'tools/call') {
      try {
        const text = await callTool(msg.params.name, msg.params.arguments || {});
        send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text }] } });
      } catch (err) {
        send({ jsonrpc: '2.0', id: msg.id, result: { isError: true, content: [{ type: 'text', text: String(err && err.message || err) }] } });
      }
    } else if (msg.id !== undefined && !String(msg.method || '').startsWith('notifications/')) {
      send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'method not found' } });
    }
  }
});
