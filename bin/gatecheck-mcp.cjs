#!/usr/bin/env node
'use strict';
/* GateCheck MCP server: zero-dependency stdio JSON-RPC (MCP 2024-11-05 shape).
   Two tools only, by design: check_site and diff_site. */
const readline = require('node:readline');
const { checkSite, diffSite } = require('../lib/check.cjs');

const TOOLS = [
  { name: 'check_site',
    description: 'Check whether AI crawlers can read a site: /llms.txt validity, /agents.md, robots.txt AI-crawler rules, homepage title/meta, JSON-LD. Returns a 0-100 score, findings with fixes, and dated evidence URLs. Read-only.',
    inputSchema: { type: 'object', properties: { url: { type: 'string', description: 'Site URL or bare domain, e.g. https://example.com' } }, required: ['url'] } },
  { name: 'diff_site',
    description: 'Re-check a site and diff findings against the last local snapshot (score delta + changed findings). First run stores the baseline. Read-only fetch; snapshot stays on this machine.',
    inputSchema: { type: 'object', properties: {
      url: { type: 'string', description: 'Site URL or bare domain' },
      since: { type: 'string', description: 'Optional ISO date label for the baseline you are comparing against' } }, required: ['url'] } },
];

function send(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }
async function handle(msg) {
  const { id, method, params } = msg;
  if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: {
    protocolVersion: (params && params.protocolVersion) || '2024-11-05',
    capabilities: { tools: {} },
    serverInfo: { name: 'gatecheck-mcp', version: '0.1.0' } } });
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return;
  if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  if (method === 'tools/call') {
    const name = params && params.name, args = (params && params.arguments) || {};
    try {
      let result;
      if (name === 'check_site' || name === 'check') result = await checkSite(String(args.url || ''));
      else if (name === 'diff_site' || name === 'diff') result = await diffSite(String(args.url || ''), args.since);
      else throw new Error('Unknown tool: ' + name);
      return send({ jsonrpc: '2.0', id, result: {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        structuredContent: result, isError: false } });
    } catch (e) {
      return send({ jsonrpc: '2.0', id, result: {
        content: [{ type: 'text', text: 'Error: ' + String(e && e.message || e) }], isError: true } });
    }
  }
  if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + method } });
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', line => { line = line.trim(); if (!line) return;
  let msg; try { msg = JSON.parse(line); } catch { return; }
  handle(msg).catch(e => process.stderr.write('gatecheck-mcp: ' + (e && e.stack || e) + '\n')); });
