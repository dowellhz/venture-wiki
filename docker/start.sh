#!/bin/sh
set -eu
umask 077
db_password=$(cat /run/wiki-db/password)
case "$db_password" in ''|*[!a-f0-9]*) exit 1 ;; esac
test "${#db_password}" -eq 64
export DATABASE_URL="postgresql://wiki:$db_password@db:5432/enterprise_wiki"
unset db_password
node scripts/postgres-schema-migrate.js --apply
node scripts/postgres-schema-migrate.js --verify
node scripts/compose-init.mjs
exec node server.mjs
