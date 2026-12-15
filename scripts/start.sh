#!/bin/sh
# Container entry point: apply migrations, then serve. If a migration fails the app never
# starts, the health check never passes, and Coolify keeps the previous container serving.
set -e
node scripts/migrate.js
exec node build
