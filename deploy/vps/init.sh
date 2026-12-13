#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
domain="${1:-}"
if [[ ! "$domain" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ || "$domain" != *.* || "$domain" == *..* ]]; then
  echo 'Usage: bash init.sh mcp.your-domain.com' >&2
  exit 1
fi
for f in .env gateway.env mesh.json; do
  if [[ -e "$f" || -L "$f" ]]; then
    echo "Refusing to replace existing $f" >&2
    exit 1
  fi
done
umask 077
token="$(openssl rand -hex 32)"
printf 'MESH_DOMAIN=%s\n' "$domain" > .env
printf 'MESH_TOKEN=%s\nMESH_ALLOWED_HOSTS=%s\n' "$token" "$domain" > gateway.env
cp mesh.worker.example.json mesh.json
# The container runs as an unprivileged user. Config holds references, not secret values.
chmod 644 mesh.json
echo 'Created .env, gateway.env and mesh.json. Keep gateway.env private.'
echo 'Edit mesh.json for real upstreams; start with docker compose up -d --build.'
