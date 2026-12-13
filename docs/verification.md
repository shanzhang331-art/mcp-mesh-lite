# Runtime verification — 2026-12-13

## Test environment

Linux x86-64 cloud host, Node.js 22.23.3, Docker Engine 29.8.2, Docker Compose v5.6.0. The public main branch was cloned at commit `34f2f09a81204148fe7d3951290c1d1ec8234fe7` (v0.2.0). Test services used isolated temporary directories, loopback-published ports, independent generated credentials and temporary CA certificates. No production network configuration was required.

| Check | Observed result |
|---|---|
| Clean clone, npm ci, syntax checks | Pass; 0 npm vulnerabilities reported |
| Original automated suite | 18/18 passed |
| Docker image build and authenticated endpoint smoke | Pass; anonymous status HTTP 401, tool discovery and echo successful |
| SQLite persistence | Completed read job retained after actual Docker container restart using a named volume |
| Docker Compose and Caddy TLS | Compose config validated; stack healthy; certificate verified using temporary local CA; authenticated MCP call passed; anonymous status HTTP 401 |
| Constrained Docker launcher | Actual MCP stdio call passed; UID 65532, read-only root, writable tmpfs, zero effective capabilities, no-new-privileges and blocked external TCP checked |
| Real OAuth authorization server | Keycloak 26.4.7 issued client-credentials access tokens; HTTPS RFC 7662 introspection passed; protected-resource metadata and authorized tool call passed; invalid and mismatched tokens denied |
| Official MCP SDK | SDK 1.32.2 client and upstream server interoperated through both stdio and Streamable HTTP; tool discovery/call, resource list/read and prompt list/get passed |
| TLS replica routing | Two independently authenticated Docker worker gateways behind Caddy TLS proxies; parallel reads reached both workers; after primary shutdown, one batch item failed independently, later reads reached the healthy worker, and writes did not fail over |

An additional compatibility fault was reproduced on v0.2.0: calling resources/list on a tools-only upstream triggered the backend failure cooldown and temporarily prevented otherwise healthy tool calls. The v0.2.1 fix negotiates optional capabilities and treats an optional method-not-found response as an empty catalog without marking the backend unhealthy. Three regression cases cover legacy and modern tools-only servers and an advertised but unsupported optional method.

The v0.2.1 automated suite passed **21/21**, including all three new regression cases.

## Reproduce

- From a clean checkout: `npm ci --ignore-scripts`, `npm run check`, `npm test`.
- Build the image with `docker build -t mesh-check .`. Use a randomly generated MESH_TOKEN and a loopback-published container port; run `deploy/vps/smoke.mjs` with MESH_URL, MESH_TOKEN and optional MESH_DEMO_TOOL=demo__echo.
- Use a named volume at /app/state to test durable job retention across container restarts. Submit and poll a mesh_job, restart the container, then retrieve the same ID.
- For TLS and OAuth setup, see [VPS deployment](vps.md) and [advanced deployment](advanced.md).

## Scope of the runtime checks

The two TLS-protected replicas were independent containers on one cloud host, not geographically separate VPS instances. Caddy used a temporary local certificate authority rather than public ACME issuance. Keycloak testing covered a real client-credentials flow, not interactive browser authorization or every OAuth provider. Sandbox checks establish the listed observed restrictions, not resistance to all container escape techniques. Standard MCP Tasks, MCP Apps, subscriptions and multi-hub high availability are outside this version.
