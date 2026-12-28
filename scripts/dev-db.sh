#!/usr/bin/env bash
# Starts a local PostgreSQL for development only. Production should use managed PostgreSQL.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -x /usr/lib/postgresql/17/bin/initdb ]; then BIN=/usr/lib/postgresql/17/bin
else BIN="$ROOT/node_modules/@embedded-postgres/linux-x64/native/bin"; fi
DIR="${PGDATA_DIR:-$HOME/.local/pgdata}"
[ -f "$DIR/PG_VERSION" ] || "$BIN/initdb" -D "$DIR" -U postgres --auth=trust >/dev/null
"$BIN/pg_ctl" -D "$DIR" status >/dev/null 2>&1 || "$BIN/pg_ctl" -D "$DIR" -o "-p 5433 -k /tmp -c listen_addresses=127.0.0.1" -l "$DIR/log" start >/dev/null
URL="postgresql://postgres@127.0.0.1:5433"
psql "$URL/postgres" -tc "SELECT 1 FROM pg_database WHERE datname='laundry'" | grep -q 1 || psql "$URL/postgres" -c "CREATE DATABASE laundry" >/dev/null
echo "PostgreSQL ready on 127.0.0.1:5433/laundry"
