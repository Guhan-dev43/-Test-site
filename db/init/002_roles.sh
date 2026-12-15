#!/bin/sh
# Read-only account for the Zycato discovery connector. The password comes from the container env.
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
CREATE ROLE maveric_discovery LOGIN PASSWORD '${MAVERIC_DISCOVERY_PASSWORD}';
GRANT CONNECT ON DATABASE ${POSTGRES_DB} TO maveric_discovery;
GRANT USAGE ON SCHEMA public TO maveric_discovery;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO maveric_discovery;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO maveric_discovery;
ALTER DEFAULT PRIVILEGES FOR ROLE ${POSTGRES_USER} IN SCHEMA public GRANT SELECT ON TABLES TO maveric_discovery;
SQL
