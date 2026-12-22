# Security

GateCheck MCP is a read-only checker. It is designed so that pointing your
agent at an untrusted URL cannot turn into local code execution or an
internal-network probe.

- **Read-only GETs only.** It fetches `/`, `/llms.txt`, `/agents.md`, and
  `/robots.txt` from the origin you name. It never runs page JavaScript,
  never evals response bodies, and has no shell execution path.
- **SSRF guard.** Only `http:`/`https:` URLs. `localhost`, `.local`,
  `.internal`, and hosts resolving to private, loopback, link-local, or
  multicast IPs are blocked before any fetch.
  (`GATECHECK_ALLOW_PRIVATE=1` disables this for the local fixture tests —
  do not set it in production.)
- **Bounded fetch.** 8 second timeout and a 512 KB read cap per file.
- **No telemetry.** Nothing is sent anywhere except the four GETs to the
  site being checked. `diff_site` snapshots are JSON files on your disk.
- **Zero dependencies.** The server is plain Node ≥ 18 stdlib, so there is
  no supply chain to audit beyond Node itself.

Known limits: DNS is resolved for the SSRF check and again by `fetch`, so a
hostile DNS rebinding race is theoretically possible; run it in the same
sandbox you run other agent tools. Redirects are followed by `fetch`; the
final URL is reported in the evidence block.

Report issues via the repository issue tracker.
