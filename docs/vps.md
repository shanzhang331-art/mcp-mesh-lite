# VPS deployment / VPS 部署

The same gateway runs on a laptop, one VPS, or several VPS instances. No separate paid coordinator, Redis or database is needed. This deployment kit targets a single trusted operator.

## 1. One VPS (Docker Compose + Caddy)

Prerequisites: a Linux VPS, Docker Engine with Compose v2, Bash, OpenSSL, a DNS A/AAAA record pointing to the VPS, and inbound TCP 80/443 available for Caddy. Do not publish port 8765. If the host already serves HTTP/HTTPS, use its existing TLS reverse proxy instead.

```sh
git clone https://github.com/shanzhang331-art/mcp-mesh-lite.git
cd mcp-mesh-lite/deploy/vps
bash init.sh mcp.your-domain.com
docker compose up -d --build
docker compose ps
```

The init script generates a separate random bearer token, a local config and a hostname file; it never overwrites existing settings. Caddy requests and renews HTTPS certificates for the configured domain. The gateway runs as an unprivileged container user, with no directly published port. The bundled worker config is an offline demo with two local subprocesses. Replace its groups with real MCP servers before production use. To run local tools requiring extra executables, build your own derived Docker image; do not mount the Docker socket.

Client endpoint: `https://mcp.your-domain.com/mcp`. Set the Authorization header to Bearer plus the value of MESH_TOKEN from the private gateway.env file. Use a client that supports custom bearer headers. Open `/dashboard` for status. Keep gateway.env private; mesh.json should contain environment-variable names, not secret values.

Run the smoke check on the VPS (Node 22.13+ installed), or in the mesh container with the bundled smoke script mounted separately:

```sh
# From deploy/vps. The generated env file is trusted local input.
set -a; . ./gateway.env; . ./.env; set +a
MESH_URL="https://$MESH_DOMAIN" MESH_DEMO_TOOL=demo__echo node smoke.mjs
unset MESH_TOKEN
```

Omit MESH_DEMO_TOOL for production tools. The smoke check validates anonymous denial, authenticated status and tool discovery; the optional demo call performs a read-only echo. Never paste live tokens into issues.

## 2. Multiple VPS nodes

```mermaid
flowchart TD
    C[AI client] -->|HTTPS + hub token| H[Hub VPS]
    H -->|HTTPS + worker A token| A[Worker VPS A]
    H -->|HTTPS + worker B token| B[Worker VPS B]
    A --> A1[Local MCP processes]
    B --> B1[Local MCP processes]
```

1. Deploy the single-VPS stack separately on each worker with its own hostname and random token. Keep the worker tool groups and schemas equivalent; use different demo replica labels in the worker configs to observe routing. Use non-compact mode on worker gateways.
2. Deploy the same stack on a hub VPS. Replace the hub's mesh.json with mesh.hub.example.json, then edit the placeholder HTTPS endpoints and batchAllow entries to match the actual worker catalogs. Add WORKER_A_TOKEN and WORKER_B_TOKEN to the hub's private gateway.env using the corresponding worker tokens. Each worker has its own inbound token; the hub token is independent.
3. Run docker compose up -d --build --force-recreate on the hub. The client connects only to the hub. Use the smoke command above with MESH_DEMO_TOOL=workers__demo__echo for the bundled demo.
4. For production, restrict worker ingress to the hub's network or stable IP using firewall rules if practical, while keeping a valid certificate renewal path. Configure a VPN or private network only with HTTPS and trusted certificates. The hub must be able to reach the worker endpoints.

Tool names are nested when one Mesh gateway calls another: the worker exposes demo__echo; the hub exposes workers__demo__echo. Only explicitly allowed reads are distributed. Writes and other calls use the first equivalent worker. Failed in-flight calls are not silently replayed; later eligible reads can select a healthy replica after failure detection. Workers are independently configured and deployed; this is not automatic cluster provisioning. The hub is a single point of failure; multi-hub HA is outside this release.

## 3. Native systemd deployment (optional)

Install Node.js 22.13+ and ensure the executable path matches mesh.service. Create a dedicated unprivileged system user/group mcpmesh. For durable jobs, create /var/lib/mcp-mesh-lite owned by mcpmesh, set stateDir to that path, and add ReadWritePaths=/var/lib/mcp-mesh-lite to the systemd unit. Copy the source to /opt/mcp-mesh-lite, the config to /etc/mcp-mesh-lite/mesh.json, and the private gateway.env (root-owned, mode 0600) into /etc/mcp-mesh-lite. The system user needs read access to code/config but not to the root-owned environment file. Place the provided unit in /etc/systemd/system/mcp-mesh-lite.service.

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now mcp-mesh-lite
sudo journalctl -u mcp-mesh-lite -n 50
```

Use a TLS reverse proxy to 127.0.0.1:8765 and configure MESH_ALLOWED_HOSTS with the public hostname. The supplied Caddyfile targets Docker DNS; for native deployment change its upstream to 127.0.0.1:8765. Systemd hardening defaults to read-only filesystem access; grant explicit writable directories for trusted tools that need them.

## 4. Maintenance

- Check: docker compose ps, docker compose logs --tail=100 mesh, authenticated /status.
- Upgrade: back up configuration and secrets, review changes, pull the desired commit, then docker compose up -d --build. Preserve Caddy certificate volumes and the mesh_state SQLite volume. Roll back by checking out the previous commit and rebuilding.
- Restart: docker compose restart mesh. Recreate the container after environment changes.
- Never publish the secret environment files or expose a plaintext bearer endpoint. For separate users, use separate instances and credentials.

## 中文速览

单台 VPS：设置域名 DNS，安装 Docker 和 Compose，进入 deploy/vps，运行 bash init.sh 您的域名，再执行 docker compose up -d --build。自动生成令牌、启动网关并由 Caddy 负责 HTTPS。默认示例运行两个本地进程；实际工具配置放在 mesh.json。

多台 VPS：每台工作机独立部署上述栈，中心机使用 mesh.hub.example.json 模板，将各工作机 HTTPS 地址和各自令牌填入中心机配置。客户端仅连接中心机。可并行的只读工具显式列入 batchAllow；普通调用固定主节点。详见上方英文步骤。

Validation: the Compose stack and two independently authenticated TLS-protected worker containers passed runtime checks on a Linux cloud host using a temporary local CA. See [verification.md](verification.md). Public DNS, public ACME certificate issuance, firewall configuration and inter-VPS network paths remain deployment-specific.
