#!/bin/sh
# Restores /data from a backup.sh file: what is in the volume now is replaced.
#   app/deploy/server/restore.sh backups/lex-data-20261212-080000.tar.gz
set -eu
here=$(cd "$(dirname "$0")" && pwd)
[ -f "${1:-}" ] || { echo "Usage: $0 <backup .tar.gz>" >&2; exit 1; }
file=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
compose="docker compose -f $here/docker-compose.yml"
$compose create app
container=$($compose ps -aq app)
$compose stop caddy app
docker run --rm --volumes-from "$container" -v "$file:/restore.tar.gz:ro" busybox:1.37 \
  sh -c 'find /data -mindepth 1 -delete && tar -C /data -xzf /restore.tar.gz && chown -R 10001 /data'
$compose up -d
