# Advanced gateway v0.2

The standard entry point remains src/mesh.mjs. Node.js 22.13+ provides built-in SQLite; no external database is needed.

## Tenants

Set two independent random tokens in environment variables MESH_ALICE_TOKEN and MESH_BOB_TOKEN (each at least 24 characters). Run:

```sh
node src/mesh.mjs --config examples/tenants.example.json --http
```

Each token selects its own Mesh instance, process catalog, cache, job queue and SQLite file. Set different groups and upstream credentials per tenant. The example is a demonstration, not an OS security boundary: native subprocesses run as the same OS user. Use independently deployed restricted workers for untrusted code or sensitive accounts. The administrator controls configuration, not the API caller.

Single-user deployments may keep their existing groups and set stateDir to enable the same persistent jobs. The directory must be dedicated to this service, writable only by its OS user, and used by exactly one running gateway. SQLite WAL is local persistence, not multi-hub replication. Back up with SQLite-aware tooling; do not share DB files between running hubs.

For Docker Compose, set stateDir to /app/state (the supplied named volume). For multiple tenants replace the config with a tenant configuration, set the first tenant tokenEnv to MESH_TOKEN to satisfy the existing health check, and add remaining token variables to gateway.env. Configure separate upstream accounts where required.

## Durable read jobs

MCP tools: mesh_job_submit (calls array), mesh_job_get (id), mesh_job_list, mesh_job_cancel (id), mesh_job_delete (id). Inputs and outputs are stored locally. Jobs use the existing read-only allowlist; writes cannot be queued. One job runs per tenant, with bounded parallel execution inside it. Up to 64 pending jobs and 1000 retained jobs per tenant; delete terminal jobs to reclaim space. Cancellation applies to queued work; running calls are not interrupted. After restart queued jobs resume and previously running jobs are marked interrupted rather than silently replayed. These are gateway-specific tools, not the standard MCP Tasks wire protocol.

## Resources and Prompts

resources/list and resources/read use opaque mesh:// identifiers issued from discovered upstream resources. prompts/list and prompts/get use group-prefixed names. Reads and prompts resolve only discovered identifiers on the primary. Unsupported upstream catalog methods are skipped. Resource templates, subscriptions, resource links embedded in tool results, MCP Apps and multi-round requests are not translated by this release.

## OAuth resource server

Add an oauth object alongside tenants, for example:

```json
{
  "resource":"https://mesh.example.com/mcp",
  "issuer":"https://id.example.com",
  "introspectionUrl":"https://id.example.com/oauth/introspect",
  "clientId":"mesh-resource",
  "secretEnv":"MESH_INTROSPECTION_SECRET"
}
```

Map each tenant's subject to its exact external identity (sub). A tenant may instead use tokenEnv, or both if intentionally enabled. The authorization server must support RFC 7662 introspection and return active, iss, aud, exp, scope (including mcp:access), and sub. It must issue access tokens for the exact resource URL. The gateway advertises RFC 9728 protected resource metadata; the external server handles client registration, consent, PKCE, issuance and refresh. The gateway does not issue tokens or forward client bearer tokens to backends. Keycloak 26.4.7 client-credentials issuance and HTTPS introspection were verified; validate your own issuer and client flow before deployment.

## Constrained Docker workers

On a native worker host with Docker installed, build or pull a reviewed image that runs an MCP stdio server. Record its local immutable image ID using docker image inspect --format '{{.Id}}' IMAGE. Configure a stdio replica with command node and args ["src/sandbox.mjs","sha256:REPLACE_WITH_64_HEX_DIGITS"] plus optional fixed container command arguments.

The launcher uses no network, no host mounts, a read-only root filesystem, unprivileged UID, no added capabilities, no-new-privileges, 256 MiB memory, 1 CPU, 64 processes, and bounded tmpfs. It disables pulling at execution time. Docker's kernel isolation is not a VM. Do not mount the Docker socket into the gateway container or accept image IDs/commands from clients. An administrator should supervise and clean up orphaned mesh-sandbox-* containers after abrupt host termination. The launcher was exercised on Docker 29.8.2 with an actual MCP stdio server, UID and capability restrictions, read-only filesystem and blocked external TCP. See the verification report.

## Scope

Full standard Tasks, MCP Apps, subscriptions, interactive sampling/elicitation and multi-hub HA remain future work. Automated tests include mocked introspection and real child processes. Additional live Keycloak, Docker and official SDK checks are recorded in [verification.md](verification.md).
