# Changelog

## Unreleased

- Correct one-edit typo matching when a skipped character and a trailing character would otherwise count as one edit; recognize acronym boundaries in tool names.

## 0.2.2 — Ranked local tool discovery

- Rank matching tool names, titles, descriptions and schema properties.
- Add local Chinese/English intent aliases and English typo tolerance.
- Correct compact-mode and authentication configuration documentation.
- Add search regression tests.

## 0.2.1 — Runtime validation and optional capability routing fix

- Skip unsupported resource/prompt catalog requests based on negotiated upstream capabilities.
- Treat optional catalog method-not-found responses as empty catalogs without cooling down healthy tool backends.
- Add three regression tests and record real Docker, Keycloak, official SDK and TLS worker validation.

## 0.2.0 — Advanced gateway

- Separate authenticated tenant instances and SQLite job stores.
- Durable read batches with restart recovery and interrupted-state handling.
- Namespaced Resources list/read and Prompts list/get.
- External OAuth token introspection and protected-resource discovery metadata.
- Optional Docker constrained worker launcher and persistent VPS volume.
- Advanced integration tests and examples.

## 0.1.0 — Initial release candidate

- Local stdio and Streamable HTTP tool gateway.
- Explicit legacy and modern protocol configuration.
- Namespaced catalog and optional three-tool compact interface.
- Bounded parallel read-only batches, independent failures and ordered output.
- Equivalent-replica load distribution, cooldown and primary-pinned writes.
- Optional bounded read cache, authenticated status endpoint and read-only dashboard and security defaults.
- Offline demonstration, automated integration tests, Dockerfile, English/Chinese documentation, and CI workflow.

### VPS deployment kit

- Docker Compose and Caddy HTTPS deployment, non-destructive initialization and private per-node tokens.
- Single-worker and multi-VPS coordinator configuration examples, native systemd service and endpoint smoke check.
- Authenticated multi-gateway integration test and container smoke CI workflow.
