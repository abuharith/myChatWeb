#!/usr/bin/env bash
# Backs up the Postgres database (custom format) and the media volume.
# Keeps the newest 7 database dumps and 7 media archives by default.
# Copies the newest backup to an off-machine folder when OFFSITE_BACKUP_DIR
# or --offsite=DIR is set (for example a Syncthing folder or an external drive).
# Usage: scripts/backup.sh [--no-media] [--keep=N] [--offsite=DIR] [backup-dir]
set -euo pipefail
cd "$(dirname "$0")/.."

media=1
keep=7
dir="backups"
offsite="${OFFSITE_BACKUP_DIR:-}"
if [ -z "$offsite" ] && [ -r /etc/voidlink/backup.env ]; then
  offsite="$(sed -n 's/^OFFSITE_BACKUP_DIR=//p' /etc/voidlink/backup.env 2>/dev/null | head -n 1 || true)"
fi
for arg in "$@"; do
  case "$arg" in
    --no-media) media=0 ;;
    --keep=*) keep="${arg#--keep=}" ;;
    --offsite=*) offsite="${arg#--offsite=}" ;;
    -*) echo "Unknown option: $arg" >&2; exit 2 ;;
    *) dir="$arg" ;;
  esac
done
if ! printf '%s' "$keep" | grep -qE '^[0-9]+$' || [ "$keep" -lt 1 ]; then
  echo "--keep must be a whole number of 1 or more (got '$keep')." >&2
  exit 2
fi

mkdir -p "$dir"
abs_dir="$(cd "$dir" && pwd)"
if [ -n "$offsite" ]; then
  mkdir -p "$offsite"
  abs_offsite="$(cd "$offsite" && pwd)"
  if [ "$abs_offsite" = "$abs_dir" ]; then
    echo "The off-machine folder must be different from the backup directory ($dir)." >&2
    exit 2
  fi
fi

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
db_file="$dir/voidlink-db-$stamp.dump"
media_file=""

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

# Keep only the newest $keep files of each kind so the disk does not fill up.
prune() {
  local base="$1" pattern="$2" label="$3" file
  local files=()
  while IFS= read -r file; do
    [ -n "$file" ] && files+=("$file")
  done < <(ls -1t "$base"/$pattern 2>/dev/null || true)
  if [ "${#files[@]}" -gt "$keep" ]; then
    for file in "${files[@]:$keep}"; do
      rm -f -- "$file"
      echo "Removed old $label: $file"
    done
  fi
}
prune "$dir" 'voidlink-db-*.dump' 'database backup'
prune "$dir" 'voidlink-media-*.tar.gz' 'media backup'

if [ -n "$offsite" ]; then
  echo "Copying the newest backup to the off-machine folder $abs_offsite"
  cp -- "$db_file" "$abs_offsite/$(basename "$db_file")"
  chmod 600 "$abs_offsite/$(basename "$db_file")"
  if [ -n "$media_file" ]; then
    cp -- "$media_file" "$abs_offsite/$(basename "$media_file")"
    chmod 600 "$abs_offsite/$(basename "$media_file")"
  fi
  prune "$abs_offsite" 'voidlink-db-*.dump' 'off-machine database backup'
  prune "$abs_offsite" 'voidlink-media-*.tar.gz' 'off-machine media backup'
  echo "Off-machine copy finished (keeping the newest $keep of each kind in $abs_offsite)."
else
  echo "No off-machine folder set. Pass --offsite=DIR or set OFFSITE_BACKUP_DIR to keep a second copy."
fi

echo "Backup finished (keeping the newest $keep of each kind in $dir)."
