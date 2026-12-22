'use strict';
/* GateCheck core: llms.txt validation ported from gate llms-api.cjs validate(),
   AI-crawler list from crawler-check.cjs. Read-only fetch, no page code execution. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const dns = require('node:dns').promises;
const net = require('node:net');

const AI_BOTS = ['GPTBot','OAI-SearchBot','ChatGPT-User','ClaudeBot','Claude-User','PerplexityBot','CCBot','Google-Extended','Applebot-Extended','meta-externalagent','Amazonbot'];
const TIMEOUT_MS = 8000, MAX_BODY = 512 * 1024;

function validateLlms(text) {
  const lines = String(text).split('\n'), issues = [];
  let h1 = 0, summary = false, links = 0, sections = 0;
  if (!String(text).trim()) return [{ line: 0, level: 'fail', msg: 'The draft is empty.', fix: 'Start with "# Your Site Name".' }];
  lines.forEach((raw, i) => {
    const n = i + 1, l = raw.trim();
    if (/^#\s+/.test(l)) { h1++;
      if (h1 > 1) issues.push({ line: n, level: 'fail', msg: 'Second H1 title.', fix: 'Keep exactly one "# Title" at the top; use "## Section" below.' });
      if (n > 3) issues.push({ line: n, level: 'warn', msg: 'Title is not at the top.', fix: 'Move the "# Title" to line 1.' }); }
    if (/^>\s*\S/.test(l)) summary = true;
    if (/^##\s+/.test(l)) sections++;
    const m = l.match(/\[([^\]]*)\]\(([^)]*)\)/g);
    if (m) { links += m.length;
      m.forEach((link) => { const url = (link.match(/\(([^)]*)\)/) || [])[1] || '';
        if (!/^(https?:\/\/|mailto:)/.test(url)) issues.push({ line: n, level: 'fail', msg: 'Link "' + url + '" is not an absolute URL.', fix: 'Use the full https:// address so AI tools can follow it.' });
        if (/^\[\s*\]/.test(link)) issues.push({ line: n, level: 'warn', msg: 'Link with empty title.', fix: 'Give every link a human-readable title.' }); });
    } else if (/https?:\/\/\S+/.test(l) && !/^#/.test(l)) {
      issues.push({ line: n, level: 'warn', msg: 'Bare URL outside Markdown link format.', fix: 'Rewrite as - [Title](https://...): description.' }); }
    if (l.length > 300) issues.push({ line: n, level: 'warn', msg: 'Very long line (' + l.length + ' chars).', fix: 'Split into short lines; llms.txt is a map, not an article.' });
  });
  if (h1 === 0) issues.unshift({ line: 1, level: 'fail', msg: 'No H1 title.', fix: 'Line 1 must be "# Your Site Name".' });
  if (!summary) issues.push({ line: 0, level: 'fail', msg: 'No summary blockquote.', fix: 'Add "> One sentence: what you do, for whom." under the title.' });
  if (links === 0) issues.push({ line: 0, level: 'fail', msg: 'No Markdown links.', fix: 'List your key pages as - [Title](https://...): description.' });
  if (sections === 0 && links > 0) issues.push({ line: 0, level: 'warn', msg: 'No "## Section" headings.', fix: 'Group links under sections such as "## Main pages" and "## Optional".' });
  return issues;
}

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) { const p = ip.split('.').map(Number);
    return p[0] === 10 || p[0] === 127 || p[0] === 0 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) || (p[0] === 169 && p[1] === 254) || p[0] >= 224; }
  const s = ip.toLowerCase();
  return s === '::1' || s.startsWith('fe80:') || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('::ffff:127.') || s.startsWith('::ffff:10.') || s.startsWith('::ffff:192.168.');
}

async function assertPublicUrl(u) {
  const url = new URL(u);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http/https URLs are allowed.');
  if (process.env.GATECHECK_ALLOW_PRIVATE === '1') return url; // tests only
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) throw new Error('Private host blocked (SSRF guard).');
  if (net.isIP(host)) { if (isPrivateIp(host)) throw new Error('Private IP blocked (SSRF guard).'); return url; }
  const addrs = await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) throw new Error('Host resolves to a private IP (SSRF guard).');
  return url;
}

async function grab(url) {
  const t0 = Date.now();
  try {
    await assertPublicUrl(url);
    const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    const res = await fetch(url, { redirect: 'follow', signal: ctrl.signal,
      headers: { 'user-agent': 'GateCheckMCP/0.1 (+read-only checker)', accept: 'text/plain,text/html,*/*' } });
    clearTimeout(timer);
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, final_url: res.url, ms: Date.now() - t0,
      body: buf.subarray(0, MAX_BODY).toString('utf8'), bytes: buf.length, truncated: buf.length > MAX_BODY };
  } catch (e) { return { status: 0, final_url: url, ms: Date.now() - t0, body: '', bytes: 0, error: String(e && e.message || e) }; }
}

function parseRobots(text) {
  const groups = []; let cur = null;
  for (const raw of String(text).split('\n')) {
    const l = raw.replace(/#.*$/, '').trim(); if (!l) continue;
    const m = l.match(/^([^:]+):\s*(.*)$/); if (!m) continue;
    const k = m[1].trim().toLowerCase(), v = m[2].trim();
    if (k === 'user-agent') { if (!cur || cur.rules.length) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(v); }
    else if (cur && (k === 'disallow' || k === 'allow')) cur.rules.push({ type: k, path: v });
  }
  const blocked = [], allowed = [];
  for (const bot of AI_BOTS) {
    const g = groups.find(x => x.agents.some(a => a.toLowerCase() === bot.toLowerCase())) ||
              groups.find(x => x.agents.includes('*'));
    const dis = g && g.rules.some(r => r.type === 'disallow' && r.path === '/') &&
                !g.rules.some(r => r.type === 'allow' && r.path === '/');
    (dis ? blocked : allowed).push(bot);
  }
  return { blocked, allowed, groups: groups.length };
}

function jsonLdTypes(html) {
  const types = []; let blocks = 0, bad = 0;
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi; let m;
  while ((m = re.exec(html))) { blocks++;
    try { const j = JSON.parse(m[1].trim());
      const walk = o => { if (!o || typeof o !== 'object') return;
        if (o['@type']) types.push(...[].concat(o['@type']));
        Object.values(o).forEach(walk); };
      walk(j);
    } catch { bad++; } }
  return { blocks, bad, types: [...new Set(types)] };
}

async function checkSite(input) {
  const base = await assertPublicUrl(/^https?:\/\//i.test(input) ? input : 'https://' + input);
  const origin = base.origin;
  const [home, llms, agents, robots] = await Promise.all([
    grab(origin + '/'), grab(origin + '/llms.txt'), grab(origin + '/agents.md'), grab(origin + '/robots.txt')]);
  const findings = [];
  const add = (id, state, detail, fix) => findings.push({ id, state, detail, ...(fix ? { fix } : {}) });

  const llmsOk = llms.status === 200 && !/^\s*(<!doctype|<html)/i.test(llms.body);
  if (llmsOk) { const issues = validateLlms(llms.body);
    add('llms.txt', issues.some(i => i.level === 'fail') ? 'invalid' : 'present',
      '/llms.txt HTTP 200, ' + llms.bytes + ' bytes, ' + issues.length + ' issue(s).',
      issues.map(i => i.fix).join(' ') || undefined);
    findings[findings.length - 1].issues = issues;
  } else add('llms.txt', 'missing', '/llms.txt HTTP ' + (llms.status || 'no response') + (llms.error ? ' (' + llms.error + ')' : '') + '.',
    'Add /llms.txt: "# Name", "> summary", then "- [Page](https://...): description" lines.');

  add('agents.md', agents.status === 200 && !/^\s*(<!doctype|<html)/i.test(agents.body) ? 'present' : 'missing',
    '/agents.md HTTP ' + (agents.status || 'no response') + '.',
    agents.status === 200 ? undefined : 'Optional: add /agents.md with policies, shipping/returns links, and contact.');

  let robotsInfo = null;
  if (robots.status === 200 && !/^\s*(<!doctype|<html)/i.test(robots.body)) {
    robotsInfo = parseRobots(robots.body);
    add('robots_ai_crawlers', robotsInfo.blocked.length ? 'some_blocked' : 'allowed',
      robotsInfo.blocked.length ? 'Blocked for /: ' + robotsInfo.blocked.join(', ') + '.' : 'No AI crawler is disallowed from /.',
      robotsInfo.blocked.length ? 'If unintended, remove "Disallow: /" for those user-agents in robots.txt.' : undefined);
  } else if (robots.status === 404 || robots.status === 410) {
    add('robots_ai_crawlers', 'allowed', 'No robots.txt (HTTP ' + robots.status + '); nothing is blocked by rules.');
  } else add('robots_ai_crawlers', 'unverified', '/robots.txt HTTP ' + (robots.status || 'no response') + '.');

  const title = (home.body.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '';
  const desc = (home.body.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) || [])[1] || '';
  add('homepage', home.status === 200 ? 'present' : 'unverified',
    'Homepage HTTP ' + (home.status || 'no response') + (title ? ', title: ' + title.trim().slice(0, 120) : ', no <title>') + '.',
    home.status === 200 && !desc ? 'Add a meta description: one sentence an AI answer can quote.' : undefined);
  const ld = jsonLdTypes(home.body);
  add('json_ld', ld.blocks ? (ld.bad ? 'invalid' : 'present') : 'missing',
    ld.blocks ? ld.blocks + ' JSON-LD block(s), types: ' + (ld.types.join(', ') || 'none') + (ld.bad ? ', ' + ld.bad + ' unparseable' : '') + '.'
              : 'No JSON-LD on the homepage (product pages may still carry it).',
    ld.blocks ? undefined : 'Add Organization/WebSite JSON-LD with name and url on the homepage.');

  const weights = { 'llms.txt': 35, 'agents.md': 10, robots_ai_crawlers: 25, homepage: 15, json_ld: 15 };
  let score = 0;
  for (const f of findings) { const w = weights[f.id] || 0;
    if (['present', 'allowed'].includes(f.state)) score += w;
    else if (f.state === 'invalid' || f.state === 'some_blocked') score += Math.round(w / 2); }

  return { tool: 'check_site', url: origin + '/', checked_at: new Date().toISOString(), score, max_score: 100,
    findings, evidence: [home, llms, agents, robots].map(r => ({ url: r.final_url, http: r.status, bytes: r.bytes, ms: r.ms })),
    note: 'Read-only check of homepage + /llms.txt + /agents.md + /robots.txt. No JavaScript run, no page code executed. A score is not a promise that any AI answer will cite the site.' };
}

function snapshotDir() { return process.env.GATECHECK_SNAPSHOT_DIR || path.join(process.cwd(), '.gatecheck', 'snapshots'); }
function snapFile(origin) { return path.join(snapshotDir(), crypto.createHash('sha256').update(origin).digest('hex').slice(0, 16) + '.json'); }
function saveSnapshot(result) {
  fs.mkdirSync(snapshotDir(), { recursive: true });
  const slim = { url: result.url, checked_at: result.checked_at, score: result.score,
    states: Object.fromEntries(result.findings.map(f => [f.id, f.state])) };
  fs.writeFileSync(snapFile(result.url), JSON.stringify(slim, null, 2));
  return slim;
}
async function diffSite(input, since) {
  const now = await checkSite(input);
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(snapFile(now.url), 'utf8')); } catch {}
  const changes = [];
  if (prev) for (const f of now.findings) {
    const before = prev.states[f.id] || 'unknown';
    if (before !== f.state) changes.push({ id: f.id, before, after: f.state, detail: f.detail }); }
  const out = { tool: 'diff_site', url: now.url, checked_at: now.checked_at,
    since: since || (prev && prev.checked_at) || null,
    previous_score: prev ? prev.score : null, score: now.score,
    score_delta: prev ? now.score - prev.score : null, changes,
    note: prev ? (changes.length ? changes.length + ' finding(s) changed since the last snapshot.' : 'No finding changed since the last snapshot.')
               : 'No previous snapshot for this site; this run becomes the baseline. Run diff_site again later to see changes.' };
  saveSnapshot(now);
  return out;
}

module.exports = { checkSite, diffSite, validateLlms, parseRobots, jsonLdTypes, AI_BOTS };
