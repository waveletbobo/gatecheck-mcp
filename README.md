# GateCheck MCP

Your agent checks whether AI crawlers can read your site — `llms.txt`, `agents.md`,
robots.txt AI-crawler rules, homepage title/meta, and JSON-LD — with dated evidence.

Two tools only, on purpose (less context for your agent to carry):

| Tool | What it does |
| --- | --- |
| `check_site(url)` | Score 0–100, findings with concrete fixes, evidence URLs + HTTP status + fetch time |
| `diff_site(url, since?)` | Re-check and diff against the last local snapshot: score delta + changed findings. First run stores the baseline |

Zero dependencies. Node ≥ 18. Read-only: it fetches four public URLs, never runs
page code, and blocks private/loopback hosts (SSRF guard). Snapshots for `diff_site`
stay on your machine in `./.gatecheck/snapshots/` (override with `GATECHECK_SNAPSHOT_DIR`).

> A score is not a promise that any AI answer will cite your site. It tells you
> whether the machine-readable layer is present, valid, and not blocked by your
> own robots rules — the part you control.

## Install

Clone first (npm package not published yet):

```bash
git clone https://github.com/waveletbobo/gatecheck-mcp
cd gatecheck-mcp
npm test
```

### Claude Code

```bash
claude mcp add gatecheck -- node /absolute/path/to/gatecheck-mcp/bin/gatecheck-mcp.cjs
```

### Cursor

Add to `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "gatecheck": { "command": "node", "args": ["/absolute/path/to/gatecheck-mcp/bin/gatecheck-mcp.cjs"] }
  }
}
```

### Codex

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.gatecheck]
command = "node"
args = ["/absolute/path/to/gatecheck-mcp/bin/gatecheck-mcp.cjs"]
```

Stdio transport. No dependencies, Node >= 18.

## Example

Ask your agent: *"Use check_site on https://example.com and fix what it flags."*

```json
{
  "tool": "check_site",
  "url": "https://example.com/",
  "checked_at": "2026-12-22T11:40:00.000Z",
  "score": 65,
  "max_score": 100,
  "findings": [
    { "id": "llms.txt", "state": "missing",
      "detail": "/llms.txt HTTP 404.",
      "fix": "Add /llms.txt: \"# Name\", \"> summary\", then \"- [Page](https://...): description\" lines." },
    { "id": "robots_ai_crawlers", "state": "allowed",
      "detail": "No AI crawler is disallowed from /." }
  ],
  "evidence": [
    { "url": "https://example.com/", "http": 200, "bytes": 1256, "ms": 210 },
    { "url": "https://example.com/llms.txt", "http": 404, "bytes": 0, "ms": 180 }
  ]
}
```

Scoring: llms.txt 35 · robots AI-crawler rules 25 · homepage 15 · JSON-LD 15 ·
agents.md 10. Half credit for present-but-invalid.

## What it checks

- **`/llms.txt`** — present, plain text (not a soft-404 HTML page), exactly one
  `# Title`, `> summary` blockquote, `## Sections`, absolute Markdown links.
- **`/agents.md`** — present (optional, low weight).
- **`/robots.txt`** — whether GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot,
  Claude-User, PerplexityBot, CCBot, Google-Extended, Applebot-Extended,
  meta-externalagent, or Amazonbot is disallowed from `/` (named group wins
  over `*`, `Allow: /` overrides). Missing robots.txt = nothing blocked.
- **Homepage** — HTTP 200, `<title>`, meta description.
- **JSON-LD** — blocks parse, `@type`s listed (Organization/WebSite/Product…).

Not checked: product pages beyond the homepage, whether prices agree across
schema and page, and whether any AI answer actually mentions you.

## Security

See [SECURITY.md](SECURITY.md). Short version: read-only GETs, 8s timeout,
512 KB cap per file, http/https only, private IPs and localhost blocked,
no shell, no eval, no telemetry.

## Development

```bash
npm test   # 3 fixture sites (all-pass / missing llms / robots blocks AI) + MCP stdio handshake
```

## License

MIT — see [LICENSE](LICENSE).
