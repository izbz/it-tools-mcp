#!/bin/sh
# Builds and (re)starts the container. Run it on the Docker host, from anywhere:
#   sh /opt/it-tools-mcp/scripts/remote-deploy.sh
# The first run needs ITTOOLS_URL in the environment: it writes .env with that
# URL and a new random API token. Later runs keep the existing .env.
set -e
cd "$(dirname "$0")/.."
if [ ! -f .env ]; then
  if [ -z "$ITTOOLS_URL" ]; then
    echo "No .env yet: set ITTOOLS_URL to your IT-Tools address for the first deploy." >&2
    exit 1
  fi
  umask 077
  printf 'ITTOOLS_URL=%s\nAPI_TOKEN=%s\nCATALOG_TTL=3600\n' "$ITTOOLS_URL" "$(openssl rand -hex 24)" > .env
  echo "Created $(pwd)/.env with a new API token."
fi
chmod 600 .env
if docker compose version >/dev/null 2>&1; then DC="docker compose"; else DC="docker-compose"; fi
$DC up -d --build
sleep 5
docker ps --filter name=it-tools-mcp --format '{{.Names}}  {{.Status}}  {{.Ports}}'
docker logs it-tools-mcp 2>&1 | tail -6
