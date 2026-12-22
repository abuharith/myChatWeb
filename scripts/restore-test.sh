#!/usr/bin/env bash
# Restores a database dump into a throwaway database and compares row counts
# with the live database. The live database and the media volume are not
# changed. Usage: scripts/restore-test.sh [dump-file]
set -euo pipefail
cd "$(dirname "$0")/.."

dump="${1:-}"
if [ -z "$dump" ]; then
  dump="$(ls -1t backups/voidlink-db-*.dump 2>/dev/null | head -n 1 || true)"
fi
if [ -z "$dump" ] || [ ! -f "$dump" ]; then
  echo "Usage: scripts/restore-test.sh [backups/voidlink-db-<stamp>.dump]" >&2
  echo "No dump given and no backups/voidlink-db-*.dump found. Run scripts/backup.sh first." >&2
  exit 1
fi

test_db="voidlink_restore_test"
tables=(users conversations participants messages attachments push_subscriptions)

psql_admin() {
  scripts/prod-compose.sh exec -T postgres psql -U voidlink -d postgres -v ON_ERROR_STOP=1 "$@"
}
count_rows() {
  local database="$1" table="$2"
  scripts/prod-compose.sh exec -T postgres \
    psql -U voidlink -d "$database" -tAc "SELECT count(*) FROM $table"
}

cleanup() {
  psql_admin -c "DROP DATABASE IF EXISTS $test_db" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "Restoring $dump into the throwaway database $test_db"
psql_admin -c "DROP DATABASE IF EXISTS $test_db" -c "CREATE DATABASE $test_db" >/dev/null
scripts/prod-compose.sh exec -T postgres \
  pg_restore --no-owner -U voidlink -d "$test_db" < "$dump"

failed=0
printf '%-20s %10s %10s  %s\n' table live restored status
for table in "${tables[@]}"; do
  live="$(count_rows voidlink "$table")"
  restored="$(count_rows "$test_db" "$table")"
  if [ "$live" = "$restored" ]; then
    state="ok"
  else
    state="MISMATCH"
    failed=1
  fi
  printf '%-20s %10s %10s  %s\n' "$table" "$live" "$restored" "$state"
done

if [ "$failed" -ne 0 ]; then
  echo "Restore test FAILED: $dump restored, but row counts differ from the live database." >&2
  echo "New messages may have arrived since the backup; run the test again while nobody is writing." >&2
  exit 1
fi
echo "Restore test passed: $dump restores into a throwaway database with the same row counts."
echo "The throwaway database $test_db was dropped; the live database was not changed."
