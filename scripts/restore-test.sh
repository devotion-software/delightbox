#!/bin/sh
# Restore test (docs/PHASES.md: "Database restore tested").
#
# Loads a database backup into a throwaway database in the local MariaDB container and checks
# it looks complete. Nothing outside the local container is touched.
#
#   npm run db:up
#   sh scripts/restore-test.sh path/to/backup.sql.gz      (or a plain .sql file)
#
# Download the backup from the delightbox-db-backups R2 bucket (or Coolify's Backups page) first.
set -eu

FILE="${1:?Usage: sh scripts/restore-test.sh <backup.sql[.gz]>}"
CONTAINER="${RESTORE_CONTAINER:-delightbox-mariadb}"
DB=delightbox_restore_test
ROOT_PW="${RESTORE_ROOT_PASSWORD:-root}"
JOURNAL="$(dirname "$0")/../drizzle/meta/_journal.json"

[ -f "$FILE" ] || { echo "No such file: $FILE" >&2; exit 1; }

sql() { docker exec -i "$CONTAINER" mariadb -uroot -p"$ROOT_PW" "$@"; }

echo "Creating empty database $DB in $CONTAINER"
sql -e "DROP DATABASE IF EXISTS $DB; CREATE DATABASE $DB;"

echo "Loading $FILE"
case "$FILE" in
  *.gz) gunzip -c "$FILE" | sql "$DB" ;;
  *) sql "$DB" < "$FILE" ;;
esac

echo
echo "Row counts:"
for t in photographer album folder photo design_preset; do
  printf '  %-14s %s\n' "$t" "$(sql -N "$DB" -e "SELECT COUNT(*) FROM $t")"
done

applied=$(sql -N "$DB" -e "SELECT COUNT(*) FROM __drizzle_migrations")
expected=$(grep -c '"tag"' "$JOURNAL")
echo
echo "Migrations in backup: $applied (this checkout has $expected)"

fk_errors=$(sql -N "$DB" -e "
  SELECT COUNT(*) FROM photo p LEFT JOIN album a ON a.id = p.album_id AND a.photographer_id = p.photographer_id WHERE a.id IS NULL")
echo "Photos without a matching album: $fk_errors"

sql -e "DROP DATABASE $DB;"
if [ "$applied" -gt "$expected" ] || [ "$fk_errors" -ne 0 ]; then
  echo "RESTORE TEST FAILED" >&2
  exit 1
fi
echo "Restore test passed. Record the date and backup file name in docs/DEPLOY.md."
