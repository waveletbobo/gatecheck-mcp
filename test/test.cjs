'use strict';
/* Fixture tests: 3 local sites (all-pass / missing llms / robots blocks AI)
   + MCP stdio handshake + diff baseline/change. Run: npm test */
process.env.GATECHECK_ALLOW_PRIVATE = '1';
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
process.env.GATECHECK_SNAPSHOT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gatecheck-'));
const { checkSite, diffSite, validateLlms, parseRobots } = require('../lib/check.cjs');

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : ''));
  cond ? pass++ : fail++; };

const SITES = {
  good: { '/': '<html><head><title>Good Shop</title><meta name="description" content="Widgets for everyone.">' +
      '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Good Shop","url":"https://example.com"}</script></head><body>hi</body></html>',
    '/llms.txt': '# Good Shop\n\n> Widgets for everyone.\n\n## Main pages\n\n- [Home](https://example.com/): Start here\n- [Pricing](https://example.com/pricing): Plans\n',
    '/agents.md': '# Agents\n\nPolicies and contact.\n',
    '/robots.txt': 'User-agent: *\nAllow: /\n' },
  nollms: { '/': '<html><head><title>Bare</title></head><body>hi</body></html>',
    '/robots.txt': 'User-agent: *\nAllow: /\n' },
  blocked: { '/': '<html><head><title>Blocked</title><meta name="description" content="x"></head><body>hi</body></html>',
    '/llms.txt': '# Blocked\n\n> Summary.\n\n## Pages\n\n- [Home](https://example.com/): Home\n',
    '/robots.txt': 'User-agent: GPTBot\nDisallow: /\n\nUser-agent: ClaudeBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n' },
};
function serve(routes) { return new Promise(res => {
  const s = http.createServer((req, rsp) => {
    const body = routes[req.url];
    if (body === undefined) { rsp.writeHead(404, { 'content-type': 'text/plain' }); return rsp.end('not found'); }
    rsp.writeHead(200, { 'content-type': req.url.endsWith('.txt') || req.url.endsWith('.md') ? 'text/plain' : 'text/html' });
    rsp.end(body); });
  s.listen(0, '127.0.0.1', () => res({ s, url: 'http://127.0.0.1:' + s.address().port })); }); }

(async () => {
  ok('validateLlms catches missing H1', validateLlms('hello').some(i => i.level === 'fail'));
  ok('parseRobots blocks GPTBot', parseRobots(SITES.blocked['/robots.txt']).blocked.includes('GPTBot'));

  const good = await serve(SITES.good), bare = await serve(SITES.nollms), blocked = await serve(SITES.blocked);
  const g = await checkSite(good.url);
  ok('good site scores 100', g.score === 100, 'score=' + g.score);
  ok('good site llms present', g.findings.find(f => f.id === 'llms.txt').state === 'present');
  ok('good site JSON-LD Organization', g.findings.find(f => f.id === 'json_ld').detail.includes('Organization'));
  const b = await checkSite(bare.url);
  ok('missing llms flagged', b.findings.find(f => f.id === 'llms.txt').state === 'missing');
  ok('bare site scores below good', b.score < g.score, 'score=' + b.score);
  const k = await checkSite(blocked.url);
  const kr = k.findings.find(f => f.id === 'robots_ai_crawlers');
  ok('robots blocks named', kr.state === 'some_blocked' && kr.detail.includes('GPTBot') && kr.detail.includes('ClaudeBot'), kr.detail);

  const d1 = await diffSite(good.url);
  ok('diff first run is baseline', d1.previous_score === null && d1.changes.length === 0);
  const d2 = await diffSite(good.url);
  ok('diff second run no change', d2.score_delta === 0 && d2.changes.length === 0);

  // MCP stdio: initialize -> tools/list -> tools/call check_site
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'bin', 'gatecheck-mcp.cjs')],
    { env: { ...process.env }, stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = []; let buf = '';
  child.stdout.on('data', d => { buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  const rpc = o => child.stdin.write(JSON.stringify(o) + '\n');
  rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } });
  rpc({ jsonrpc: '2.0', method: 'notifications/initialized' });
  rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'check_site', arguments: { url: good.url } } });
  await new Promise(r => setTimeout(r, 2500)); child.kill();
  ok('MCP initialize', lines.some(l => l.id === 1 && l.result.serverInfo.name === 'gatecheck-mcp'));
  const tools = (lines.find(l => l.id === 2) || {}).result?.tools || [];
  ok('MCP lists exactly 2 tools', tools.length === 2 && tools[0].name === 'check_site' && tools[1].name === 'diff_site',
    tools.map(t => t.name).join(','));
  const call = lines.find(l => l.id === 3);
  ok('MCP check_site returns score', !!call && call.result.structuredContent.score === 100);

  [good, bare, blocked].forEach(x => x.s.close());
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
