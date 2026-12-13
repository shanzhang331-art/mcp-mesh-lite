# Security policy

The gateway is operator-configured. Tenant separation covers catalog, backend instances, caches and durable job databases, not malicious executable isolation.

- Require TLS and an authenticated token or configured external OAuth resource-server validation for non-loopback access. Restrict Host and Origin; keep credentials outside the repository.
- Each tenant has independent backend configurations and a private SQLite database. Never reuse a backend credential, shared writable directory or upstream account across tenants unless intended. All gateway code and native subprocesses share an OS trust boundary.
- Configure only trusted backends. The optional Docker launcher restricts network, mounts, privileges and resources for a locally installed immutable image. It is not a VM, and access to the host Docker daemon is privileged; never mount its socket into the public gateway.
- Do not allow users or model outputs to choose executables, image IDs, remote URLs, or authentication configuration.
- OAuth introspection uses a fixed HTTPS endpoint, verifies active, issuer, audience, scope, expiry and mapped subject. The external authorization server issues tokens; configure its policy and client credentials. Do not forward downstream tokens upstream.
- Keep SQLite files private and back them up securely; job arguments/results may contain sensitive data. Use one gateway process per state directory. Queued work resumes; interrupted running work is not automatically replayed. Delete terminal jobs when no longer needed.
- Only explicitly reviewed independent reads belong in batchAllow; writes stay on the primary. Upstream content is untrusted and the gateway does not filter prompt injection.
- Report vulnerabilities privately using GitHub security advisories if available, with a minimal reproduction and no live secrets.
