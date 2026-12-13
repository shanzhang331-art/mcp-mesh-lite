# Configuration reference

Run the gateway with `node src/mesh.mjs --config /path/to/mesh.json`; append `--http --host 127.0.0.1 --port 8765` for HTTP. Relative `cwd`, commands and arguments use the gateway process working directory. Prefer absolute paths for production.

| Root property | Default / bounds | Meaning |
|---|---|---|
| `groups` | required; 1–32 | Logical tools/services; at most 64 replicas total |
| `compact` | false | Advertise `mesh_search`, `mesh_call`, `mesh_batch` plus durable job tools when enabled |
| `refreshSeconds` | 60; 1–3600 | On-demand tool catalog refresh interval |
| `maxBatch` | 16; 1–64 | Maximum items in one batch |
| `batchConcurrency` | 8; 1–36 | Per-batch execution concurrency |

| Group property | Default / bounds | Meaning |
|---|---|---|
| `name` | required | Unique namespace; ASCII letters, digits, `_`, `-`, `.`; no `__` or reserved `mesh` |
| `replicas` | required; 1–36 | Equivalent workers; first is primary |
| `batchAllow` | [] | Exact original tool names manually reviewed for independent read-only use |
| `cacheSeconds` | 0; 0–300 | Optional in-memory cache for explicitly allowed reads only |

| Replica property | Default / bounds | Meaning |
|---|---|---|
| `transport` | required | `stdio` or `http` |
| `protocol` | legacy | `legacy` or `modern` (2026-07-28) |
| `timeoutMs` | 15000; 100–120000 | Queue/request timeout per operation; timeouts are not automatically replayed |
| `concurrency` | 1; 1–32 | Maximum active requests per worker |
| `command`, `args`, `cwd` | command required for stdio | Executable and arguments; no shell interpretation |
| `passEnv` | [] | Additional environment variable names to pass to local child; common OS runtime variables are included |
| `url` | required for HTTP | Exact upstream endpoint; HTTPS except loopback; redirects rejected |
| `tokenEnv` | optional | Environment variable containing upstream bearer token |

Each group exposes tools as `group__original`. Very long names get a stable hash suffix. Tool schemas/annotations that disagree across discovered replicas are excluded. For batch-allowed tools, healthy matching replicas are chosen by load, breaking ties round-robin. Other tools are pinned to the primary, even if it is unavailable. A replica error triggers five-second cooldown; the next request may choose a different eligible read replica. Existing calls are not replayed. A failed replica that was absent during catalog discovery can rejoin at the next on-demand refresh. Upstream catalog pagination is bounded to 100 pages/1,000 tools per worker.

`mesh_batch` validates the entire list before execution, caps concurrent work, returns per-item outcomes in input order, and limits total included payloads to roughly 2 MiB. Large results are explicitly marked for individual retrieval. Each backend queue is bounded to 64 waiting calls. A stdio timeout terminates the worker and pending calls fail; the next eligible request restarts the worker. HTTP request timeouts abort the local connection; remote execution may already have occurred.

## HTTP environment variables

- `MESH_TOKEN`: bearer token for all HTTP requests, at least 24 characters. Required for non-loopback bind unless tenant authentication is configured. Prefer a randomly generated 32-byte secret.
- `MESH_ALLOWED_HOSTS`: comma-separated extra HTTP Host names (not URLs or wildcard patterns). The loopback names are accepted by default.
- `MESH_ALLOWED_ORIGINS`: comma-separated exact allowed Origin header values. The default rejects any request with an Origin header. This does not enable CORS or browser cross-origin API access.

Use a TLS reverse proxy for remote access, configure the public hostname explicitly, and never expose a plaintext bearer-token endpoint to the Internet. The `/status` endpoint follows the same access policy as `/mcp`. It reports labels and counters, not URLs, arguments, secrets, or results. `/dashboard` serves a static read-only page; live data is fetched through the authenticated `/status` endpoint. The optional token is retained only in the page input and is not stored by the application.

Example token generation: `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Store it securely, not in the repository.

## Advanced configuration

Set `stateDir` to a dedicated writable directory to enable persistent jobs. Use `tenants` instead of top-level `groups` to configure separate authenticated principals; see [advanced deployment](advanced.md). A state directory belongs to exactly one running gateway process. Never share it between concurrent replicas.

## Search

`mesh_search` ranks name, title, description and input property matches; it supports a small local Chinese/English intent dictionary, case/camel-case and acronym-boundary normalization, and one-edit English name typo tolerance. Empty queries return deterministic alphabetical results. Full-term matches receive an additional ranking bonus. No embeddings, remote APIs or model tokens are used by this search.
