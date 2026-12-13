# Security policy

MCP Mesh Lite v0.1.0 is a single-operator gateway for trusted, administrator-configured backends. It is not a sandbox or a multi-tenant authorization service.

## Safe deployment

- Prefer stdio or loopback-only HTTP. Non-loopback binding requires a bearer token; always terminate TLS before exposing it remotely. Restrict access to trusted users and networks.
- Configure allowed hostnames and origins explicitly. Authentication protects both the MCP endpoint and status endpoint. Do not share the gateway with untrusted users: its backend credentials and caches belong to one operator.
- Review every backend executable and remote server. Local subprocesses run as the gateway's OS user, not in a security sandbox. Use OS/container isolation when necessary. Never accept server commands or URLs from untrusted tool arguments.
- Keep configuration and credentials outside version control. Remote bearer tokens are loaded by environment variable; local subprocesses receive only standard runtime variables plus explicit `passEnv` entries.
- Treat upstream descriptions, results, and external text as untrusted. The gateway is not a prompt-injection filter. Downstream clients still need their own tool approval policies.
- Only allow genuinely read-only, independent operations in `batchAllow`. Do not cache personal data unless you understand the privacy impact. The cache is bounded, in-memory, off by default, and shared by the operator's connections.
- Equivalent replicas must expose the same semantics and schema. Writes are pinned to the first replica. Failed or timed-out calls are never automatically replayed; check the target before manually retrying writes.
- No OAuth or per-user authorization, no persistent task database, no resource/prompts proxy, no interactive client request forwarding. Do not use this release as an unauthenticated public gateway.

## Reporting vulnerabilities

Use the repository's private vulnerability reporting feature if available, or contact its maintainer privately. Include a minimal reproduction without real credentials or private data. Avoid public disclosure of exploitable details before a fix is available.
