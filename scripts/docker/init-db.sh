#!/bin/sh
# Creates the application role used by the app and migrations: an ordinary login role that owns the
# schema objects but is NOT a superuser and has NO BYPASSRLS, so Row-Level Security applies to it.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
  CREATE ROLE apex_app LOGIN PASSWORD '${APP_DB_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  -- CREATE on the database lets the migrator create its own "drizzle" bookkeeping schema.
  GRANT CONNECT, CREATE ON DATABASE ${POSTGRES_DB} TO apex_app;
  GRANT USAGE, CREATE ON SCHEMA public TO apex_app;
EOSQL
