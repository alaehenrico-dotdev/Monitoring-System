#!/usr/bin/env bash
#
# Restore the database from a backup produced by scripts/backup.sh (or
# backup.ps1 - the artifacts are interchangeable). Linux/VPS counterpart of
# scripts/restore.ps1.
#
# This REPLACES the contents of the target database. It therefore refuses to
# run without an explicit --yes, and takes its own safety snapshot first so a
# restore of the wrong file is itself recoverable.
#
# Usage:
#   scripts/restore.sh --file /var/backups/alaeh-stocks/daily/db_backup_2026-10-09_020000.sql.gz --yes
#   scripts/restore.sh --file /var/backups/alaeh-stocks/daily/db_backup_2026-10-09_020000.sql.gz.enc --yes
#   scripts/restore.sh --latest --yes
#
# An encrypted backup (.sql.gz.enc, made when BACKUP_ENCRYPTION_KEY is set) is decrypted into a
# private temporary file first - with the key from the environment or server/.env, via the built
# server (server/dist/cli) - and checked like any other; the temporary file is always removed.
#
# Env: DATABASE_URL (required, read from server/.env if present),
#      BACKUP_ENCRYPTION_KEY (only for encrypted backups; read from server/.env if present),
#      BACKUP_DIR (default /var/backups/alaeh-stocks), MYSQL_PATH, MYSQLDUMP_PATH.

set -Eeuo pipefail

FILE=""
LATEST=0
CONFIRMED=0
SKIP_SAFETY=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --file) FILE="${2:?--file needs a path}"; shift 2 ;;
    --latest) LATEST=1; shift ;;
    --yes) CONFIRMED=1; shift ;;
    --no-safety-snapshot) SKIP_SAFETY=1; shift ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

log() { printf '%s [%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "${2:-INFO}" "$1"; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(dirname "$SCRIPT_DIR")"

if [[ -z "${DATABASE_URL:-}" && -f "$REPO_ROOT/server/.env" ]]; then
  DATABASE_URL="$(grep -E '^[[:space:]]*DATABASE_URL[[:space:]]*=' "$REPO_ROOT/server/.env" \
    | tail -n 1 | sed -E 's/^[^=]*=[[:space:]]*//; s/^"//; s/"$//; s/^'"'"'//; s/'"'"'$//')"
fi
: "${DATABASE_URL:?DATABASE_URL is not set and was not found in server/.env}"

urldecode() { printf '%b' "${1//%/\\x}"; }
proto_stripped="${DATABASE_URL#*://}"
credentials="${proto_stripped%%@*}"
hostpath="${proto_stripped#*@}"
DB_USER="$(urldecode "${credentials%%:*}")"
DB_PASS="$(urldecode "${credentials#*:}")"
hostport="${hostpath%%/*}"
DB_HOST="${hostport%%:*}"
DB_PORT="${hostport#*:}"
[[ "$DB_PORT" == "$DB_HOST" ]] && DB_PORT=3306
DB_NAME="${hostpath#*/}"
DB_NAME="${DB_NAME%%\?*}"

BACKUP_DIR="${BACKUP_DIR:-/var/backups/alaeh-stocks}"

if (( LATEST )); then
  FILE="$(ls -1t "$BACKUP_DIR"/daily/*.sql.gz "$BACKUP_DIR"/daily/*.sql.gz.enc \
                 "$BACKUP_DIR"/snapshots/*.sql.gz "$BACKUP_DIR"/snapshots/*.sql.gz.enc 2>/dev/null | head -n 1 || true)"
  [[ -n "$FILE" ]] || { log "No backups found under $BACKUP_DIR" ERROR; exit 1; }
fi
[[ -n "$FILE" ]] || { log "Pass --file <path> or --latest" ERROR; exit 2; }
[[ -f "$FILE" ]] || { log "No such backup: $FILE" ERROR; exit 1; }

# An encrypted backup is opened into a private temporary .sql.gz, and everything below works on
# that. It is removed however this script ends.
SRC="$FILE"
TMP_GZ=""
cleanup() { if [[ -n "$TMP_GZ" ]]; then rm -f "$TMP_GZ"; fi; }
trap cleanup EXIT
if [[ "$FILE" == *.enc ]]; then
  CRYPT_JS="$REPO_ROOT/server/dist/cli/backupCrypt.js"
  [[ -f "$CRYPT_JS" ]] || { log "$FILE is encrypted but the server is not built ($CRYPT_JS missing) - run: npm run build" ERROR; exit 1; }
  TMP_GZ="$(mktemp --suffix=.sql.gz)"
  chmod 600 "$TMP_GZ"
  log "Decrypting $FILE ..."
  if ! (cd "$REPO_ROOT/server" && node "$CRYPT_JS" decrypt) < "$FILE" > "$TMP_GZ"; then
    log "Could not decrypt $FILE - wrong BACKUP_ENCRYPTION_KEY, or the file is damaged or has been tampered with." ERROR
    exit 1
  fi
  SRC="$TMP_GZ"
fi

# --- verify the archive BEFORE touching the live database --------------------
# Restoring a truncated dump is how a bad backup becomes a bad database: the
# mysql client applies whatever statements it got and exits 0, leaving a
# half-populated schema that looks restored.
# First line captured on its own: `head | grep -q` closes the pipe early, and under `pipefail`
# the decompressor's resulting SIGPIPE would make a good large dump look unrecognisable.
# MariaDB's mysqldump puts a "sandbox mode" comment on line 1, ahead of the header: that one line is
# skipped (as server/src/utils/dumpHeader.ts does), nothing else may come first.
FIRST_LINE="$(gzip -dc "$SRC" 2>/dev/null | head -n 2 | sed '1{/^\/\*M![0-9]*\\*- enable the sandbox mode \*\/[[:space:]]*$/d}' | head -n 1 || true)"
if ! grep -qE '^-- (MySQL|MariaDB) dump' <<<"$FIRST_LINE"; then
  log "Refusing to restore: $FILE is not a recognisable MySQL dump." ERROR
  exit 1
fi
if ! gzip -dc "$SRC" 2>/dev/null | tail -n 5 | grep -q '^-- Dump completed'; then
  log "Refusing to restore: $FILE is truncated (no 'Dump completed' trailer)." ERROR
  exit 1
fi

if (( ! CONFIRMED )); then
  log "This REPLACES every table in '$DB_NAME' on $DB_HOST:$DB_PORT with the contents of:" WARN
  log "  $FILE" WARN
  log "Re-run with --yes to proceed." WARN
  exit 2
fi

export MYSQL_PWD="$DB_PASS"

# --- safety snapshot ---------------------------------------------------------
# Taken of the CURRENT database, so restoring the wrong file is recoverable.
if (( ! SKIP_SAFETY )); then
  log "Taking a safety snapshot of the current '$DB_NAME' first..."
  BACKUP_DIR="$BACKUP_DIR" "$SCRIPT_DIR/backup.sh" --mode snapshot --label pre-restore
fi

log "Restoring '$DB_NAME' from $FILE"
gzip -dc "$SRC" | "${MYSQL_PATH:-mysql}" \
  --host "$DB_HOST" --port "$DB_PORT" --user "$DB_USER" \
  --default-character-set=utf8mb4 "$DB_NAME"

# --- tables newer than the backup ----------------------------------------------
# The dump replaces only the tables it holds. One made by a newer version stays behind, while the
# migration history goes back to not knowing it - and 'prisma migrate deploy' then fails with "table
# already exists", now and on every later deploy. So the tables a not-yet-applied migration will
# create, and the dump does not hold, are dropped (same rule as the API's own restore, in
# server/src/services/backup.service.ts). Nothing else in the database is touched.
sql() { "${MYSQL_PATH:-mysql}" --host "$DB_HOST" --port "$DB_PORT" --user "$DB_USER" --batch --skip-column-names "$DB_NAME" -e "$1"; }
DUMP_TABLES="$(gzip -dc "$SRC" | sed -nE 's/^CREATE TABLE (IF NOT EXISTS )?`([^`]+)`.*/\2/p')"
if grep -qx '_prisma_migrations' <<<"$DUMP_TABLES"; then
  APPLIED="$(sql "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")"
  LEFT_OVER=""
  for dir in "$REPO_ROOT"/server/prisma/migrations/*/; do
    if grep -qxF "$(basename "$dir")" <<<"$APPLIED"; then continue; fi
    while IFS= read -r table; do
      if [[ -n "$table" ]] && ! grep -qixF "$table" <<<"$DUMP_TABLES"; then LEFT_OVER+="${LEFT_OVER:+, }\`$table\`"; fi
    done < <(sed -nE 's/^CREATE TABLE `([A-Za-z0-9_]+)`.*/\1/p' "$dir/migration.sql")
  done
  if [[ -n "$LEFT_OVER" ]]; then
    log "Dropping tables newer than this backup (the migrations create them again): $LEFT_OVER"
    sql "SET FOREIGN_KEY_CHECKS = 0; DROP TABLE IF EXISTS $LEFT_OVER;"
  fi
fi

log "Restore OK. Run 'npm run prisma:migrate:deploy --workspace server' if the dump predates the current schema."
exit 0
