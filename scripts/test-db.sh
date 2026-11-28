#!/bin/sh
# Runs the given command with DATABASE_URL pointing at a Postgres server. CI provides one (DATABASE_URL set);
# locally a throwaway postgres:17-alpine container on a random port is started and removed afterwards.
set -e
if [ -n "$DATABASE_URL" ]; then exec "$@"; fi
name="hangar-test-$$"
port=$(node -e 'const s=require("net").createServer();s.listen(0,()=>{console.log(s.address().port);s.close()})')
docker run -d --rm --name "$name" -e POSTGRES_PASSWORD=test -p "127.0.0.1:$port:5432" postgres:17-alpine >/dev/null
trap 'docker rm -f "$name" >/dev/null 2>&1' EXIT INT TERM
i=0
until docker exec "$name" pg_isready -U postgres -h 127.0.0.1 >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -gt 60 ] && { echo "postgres did not start" >&2; exit 1; }; sleep 1
done
export DATABASE_URL="postgresql://postgres:test@127.0.0.1:$port/postgres"
"$@"
