#!/usr/bin/env bash
# Backs up the Postgres database (custom format) and the media volume.
# Usage: scripts/backup.sh [--no-media] [backup-dir]
set -euo pipefail
cd "$(dirname "$0")/.."

media=1
dir="backups"
for arg in "$@"; do
  case "$arg" in
    --no-media) media=0 ;;
    *) dir="$arg" ;;
  esac
done

mkdir -p "$dir"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
db_file="$dir/voidlink-db-$stamp.dump"

echo "Dumping database to $db_file"
scripts/prod-compose.sh exec -T postgres pg_dump -U voidlink -d voidlink -Fc > "$db_file"
chmod 600 "$db_file"

if [ "$media" -eq 1 ]; then
  media_file="$dir/voidlink-media-$stamp.tar.gz"
  echo "Archiving media volume to $media_file"
  abs_dir="$(cd "$dir" && pwd)"
  docker run --rm -v voidlink_media-data:/data:ro -v "$abs_dir":/backup alpine \
    tar czf "/backup/$(basename "$media_file")" -C /data .
  chmod 600 "$media_file"
  echo "  $(du -h "$media_file" | cut -f1)  $media_file"
fi
echo "  $(du -h "$db_file" | cut -f1)  $db_file"
echo "Backup finished."
