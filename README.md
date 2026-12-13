# MCP Mesh Lite

**One MCP connection. Local tools first. Parallel reads when you need them.**

A self-hosted MCP orchestration gateway for workstations, teams and distributed VPS deployments, using Node.js and its built-in SQLite. Start with one computer; add equivalent workers or remote MCP servers only when needed. No VPS, Docker, external database, or paid cloud service is required.

[中文指南](README.zh-CN.md) · [Configuration](docs/configuration.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## What problem does this solve?

- Connect several stdio and HTTP MCP servers through one tool endpoint, without name collisions.
- Keep a large tool collection manageable with a compact catalog, ranked local search, Chinese/English intent aliases and typo tolerance. Clients discover individual schemas when needed; durable job tools are also advertised when a state directory is configured.
- Run independent, explicitly allowed read-only queries in a bounded parallel batch. Results retain input order; a failed query does not discard successful ones.
- Use multiple identical workers on the same machine or different hosts. Read-only work is balanced by current load; unhealthy workers cool down. Ordinary or mutating tools use the primary only. Calls with an uncertain outcome are never automatically replayed.
- See backend readiness, pending work, and success/failure counters through a protected status endpoint and read-only dashboard.

Version 0.2.0 adds per-tenant backend instances, authenticated access, SQLite-backed durable read jobs, namespaced Resources and Prompts, external OAuth token introspection and an optional constrained Docker worker launcher. See [advanced deployment](docs/advanced.md). All backend configurations remain operator-controlled.

```mermaid
flowchart TD
    A[MCP client] --> B[MCP Mesh Lite]
    B --> C[Namespaced tool catalog]
    B --> D[Bounded batch scheduler]
    C --> E[Local stdio server]
    D --> F[Equivalent worker A]
    D --> G[Equivalent worker B]
    B --> H[Remote HTTPS MCP]
```

## Quick start (Node.js 22.13+)

After downloading or cloning the source, run these commands from the project root:

```sh
npm test
node src/mesh.mjs --config examples/mesh.json --http
```

This starts an HTTP MCP endpoint at `http://127.0.0.1:8765/mcp`. The bundled demonstration starts two local subprocesses on demand. No API keys or network services are needed.

Open `http://127.0.0.1:8765/dashboard` for the read-only status panel. Workers start at first tool discovery.

In another terminal:

```sh
curl http://127.0.0.1:8765/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"curl-demo","version":"1"}}}'
curl http://127.0.0.1:8765/mcp \
  -H 'Content-Type: application/json' \
  -H 'MCP-Protocol-Version: 2025-11-25' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"demo__echo","arguments":{"message":"Hello Mesh"}}}'
curl http://127.0.0.1:8765/status
```

For the actual MCP client handshake, let your client handle initialization and notifications. The gateway is stateless downstream in this single-operator profile.

### Connect an existing local MCP client

Use its stdio MCP configuration (adapt to your client's syntax):

```json
{
  "mcpServers": {
    "mesh": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-mesh-lite/src/mesh.mjs", "--config", "/absolute/path/to/mesh.json"]
    }
  }
}
```

In your own configuration, set each subprocess's `cwd` and absolute entrypoint as needed. The demonstration uses paths relative to the project root. For a remote client, configure the HTTP endpoint with a bearer token and TLS reverse proxy; see the configuration guide. Localhost alone is not reachable by a cloud-based client.

## Batch example

Ask an agent to call `mesh_batch` with two independent queries:

```json
{
  "calls": [
    {"name":"demo__echo","arguments":{"message":"first","delayMs":350}},
    {"name":"demo__echo","arguments":{"message":"second","delayMs":350}},
    {"name":"demo__fail","arguments":{}}
  ]
}
```

Both echo calls are distributed across the demonstration workers; the third returns an isolated error. All three outputs retain their original order. In contrast, `demo__counter` is a write operation and is rejected from batches before any item runs.

For real usage, replace `demo` with an MCP service you already use, such as a read-only search, catalog, or documentation server. Give independently functioning servers separate groups. Put only interchangeable replicas in the same group.

## Configuration

```json
{
  "compact": true,
  "batchConcurrency": 8,
  "maxBatch": 16,
  "refreshSeconds": 60,
  "groups": [
    {
      "name": "search",
      "batchAllow": ["lookup"],
      "cacheSeconds": 0,
      "replicas": [
        {"transport":"http","url":"https://example.org/mcp","protocol":"modern","tokenEnv":"SEARCH_TOKEN","concurrency":4}
      ]
    }
  ]
}
```

This is an illustrative configuration, not a live endpoint. Use real server URLs and exact tool names. `protocol` is explicitly selected (`legacy` or `modern`); automatic upstream version probing is not enabled. Default cache TTL is zero. Batch permission must be granted by the operator, not by model output or upstream annotations alone.

## Advanced configuration

See [advanced deployment](docs/advanced.md) and [tenant example](examples/tenants.example.json) for access policies, durable jobs, OAuth and isolated worker execution.

## Compatibility and boundaries

| Capability | v0.2.2 |
|---|---|
| Downstream stdio and Streamable HTTP | Implemented |
| Upstream stdio and Streamable HTTP JSON/SSE final results | Implemented |
| Legacy initialization (2025-03-26 / 2025-06-18 / 2025-11-25) | Supported subset |
| Modern 2026-07-28 discovery and tools | Supported subset |
| Namespaced aggregation, pagination of upstream tool discovery | Implemented |
| Compact discovery, bounded batches, replica routing | Implemented |
| Local status JSON/dashboard, opt-in in-memory read cache | Implemented |
| Resources list/read, Prompts list/get | Implemented subset |
| Per-tenant tool routing and cache/job isolation | Implemented |
| External OAuth token introspection and protected-resource metadata | Implemented subset |
| Durable read-only jobs (custom mesh_job_* tools) | Implemented |
| Docker sandbox launcher (native worker host) | Runtime restrictions verified on Docker 29.8.2 |
| Resource templates, subscriptions, standard Tasks, MCP Apps, interactive requests | Out of scope |
| Schema-declared custom HTTP headers (`x-mcp-header`) | Tools with these annotations are excluded |
| Automatic provisioning and multi-hub high availability | Out of scope |

The gateway is intentionally a tested subset of MCP, not a full protocol conformance claim. It is not a transparent proxy for arbitrary MCP features. Results that require interactive input cannot be completed by this version. Tool descriptors and content from external servers remain untrusted. All backends must be appropriate for one trusted operator. Use a tenant configuration for separate access policies and backend instances. For mutually untrusted backend code, run separate OS/container workers.

## Deployment

For always-on single-VPS and multi-VPS deployments, use the [VPS deployment kit](docs/vps.md): Docker Compose with automatic HTTPS via Caddy, independent worker credentials, a coordinator example, native systemd unit and an endpoint smoke test.

Native execution is the simplest option. An optional Dockerfile includes the demonstration server:

```sh
docker build -t mcp-mesh-lite:0.2.2 .
# Replace this example value with a long random token.
docker run --rm -p 127.0.0.1:8765:8765 \
  -e MESH_TOKEN='replace-with-a-long-random-secret' mcp-mesh-lite:0.2.2
```

The container command binds internally to all interfaces; the host port is published only to loopback. A remote deployment requires HTTPS and an appropriate access policy. See [SECURITY.md](SECURITY.md).

## Verification

See the [runtime verification report](docs/verification.md) for Docker, TLS, SQLite restart persistence, Keycloak OAuth, official MCP SDK interoperability, replica failure tests and the optional-catalog regression fix.

## Development

```sh
npm run check
npm test
npm run benchmark
```

The tests use real child processes and loopback HTTP, including SSE, and do not need credentials or the internet. The benchmark is a synthetic workload; it does not measure external API speed.

## License

MIT. See [LICENSE](LICENSE).

Protocol reference: [Model Context Protocol specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports), and [legacy transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).
