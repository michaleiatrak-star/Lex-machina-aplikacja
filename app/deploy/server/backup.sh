#!/bin/sh
# Backup of the application's data (/data: accounts, cases, keys, settings, RAG). The application is
# stopped for the copy (its databases are then consistent), started again at once.
#   app/deploy/server/backup.sh [target folder, default ./backups]
# Restore: app/deploy/server/restore.sh <file>. Keep LEX_SERVER_SECRET_KEY with the backups.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
target=$(mkdir -p "${1:-./backups}" && cd "${1:-./backups}" && pwd)
compose="docker compose -f $here/docker-compose.yml"
file="lex-data-$(date -u +%Y%m%d-%H%M%S).tar.gz"
container=$($compose ps -aq app)
[ -n "$container" ] || { echo "No app container: start the service first." >&2; exit 1; }
$compose stop caddy app
trap '$compose start app caddy' EXIT
docker run --rm --volumes-from "$container" -v "$target:/backup" busybox:1.37 tar -C /data -czf "/backup/$file" .
echo "$target/$file"
