#!/bin/sh
# Copy this checkout into a Proxmox LXC that has Docker, then build and start it there.
#
#   PVE_HOST=root@pve.example.lan CTID=120 ITTOOLS_URL=http://192.168.1.50:8080 ./scripts/deploy-proxmox.sh
#
# PVE_HOST     ssh target for the Proxmox node that runs the container (key auth)
# CTID         the LXC's ID
# ITTOOLS_URL  only needed on the first deploy; it is written to .env with a new API token
# APP_DIR      install path inside the LXC (default /opt/it-tools-mcp)
#
# Later runs keep the existing .env, so the token does not change.
set -e
: "${PVE_HOST:?Set PVE_HOST to the ssh target of your Proxmox node, e.g. root@pve.example.lan}"
: "${CTID:?Set CTID to the ID of the LXC to deploy into}"
APP_DIR=${APP_DIR:-/opt/it-tools-mcp}
cd "$(dirname "$0")/.."

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
FILES="package.json package-lock.json tsconfig.json src scripts Dockerfile docker-compose.yml .dockerignore .env.example"
# COPYFILE_DISABLE stops macOS tar adding resource-fork files.
COPYFILE_DISABLE=1 tar -czf "$TMP/app.tgz" $FILES

REMOTE_TGZ="/tmp/it-tools-mcp-$$.tgz"
scp -q "$TMP/app.tgz" "$PVE_HOST:$REMOTE_TGZ"
ssh "$PVE_HOST" "set -e
  pct exec $CTID -- mkdir -p '$APP_DIR'
  pct push $CTID '$REMOTE_TGZ' '$APP_DIR/app.tgz'
  rm -f '$REMOTE_TGZ'
  pct exec $CTID -- sh -c 'tar -xzf $APP_DIR/app.tgz -C $APP_DIR 2>/dev/null; rm $APP_DIR/app.tgz'
  pct exec $CTID -- env ITTOOLS_URL='${ITTOOLS_URL:-}' sh '$APP_DIR/scripts/remote-deploy.sh'"
