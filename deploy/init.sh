#!/bin/sh
set -eu
password="$(cat /run/secrets/studio_password)"
case "$password" in *[!0-9a-f]*|'') exit 1 ;; esac
[ "${#password}" -eq 64 ] || exit 1
psql -v ON_ERROR_STOP=1 --username postgres --dbname "$POSTGRES_DB" <<SQL
CREATE ROLE studio LOGIN PASSWORD '$password';
GRANT USAGE, CREATE ON SCHEMA public TO studio;
SQL
