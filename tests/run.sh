#!/usr/bin/env bash
# Runs the COSS extension tests in containers, so nothing needs installing on the host.
#   tests/run.sh ui    UI logic (catalog/lookup rules, CSV import, data source label)   ~10 s
#   tests/run.sh api   API hook (sitecustomize.py) inside the official API image         ~30 s
#   tests/run.sh sql   the hook's list value triggers on a throwaway copy of the local database   ~40 s
#   tests/run.sh e2e   the real API + hook on that throwaway copy: catalog/lookup rules ~90 s
#   tests/run.sh       all four
set -euo pipefail
cd "$(dirname "$0")/.."
API_IMAGE="${API_IMAGE:-openg2p/master-data-api:1.2.0@sha256:0ac3ef12ad825f10364147174c2b40543ea1a669d3b042dccfd1337b96fbea44}"

ui() {
  echo "### UI tests (node:22)"
  docker run --rm -v "$PWD":/w:ro -w /w node:22-alpine \
    node --experimental-strip-types --no-warnings --test --test-reporter=spec 'tests/ui/*.test.ts'
}

api() {
  echo "### API hook tests ($API_IMAGE)"
  docker run --rm -v "$PWD":/w:ro -w /w --entrypoint sh "$API_IMAGE" -c \
    'pip install -q --root-user-action=ignore --disable-pip-version-check pytest >/dev/null \
     && python -m pytest -p no:cacheprovider -q -p no:warnings tests/api'
}

sql() {
  echo "### Hook list value triggers"
  tests/sql/test_hook_triggers.sh
}

e2e() {
  echo "### End-to-end catalog rules (API $API_IMAGE + hook on a throwaway database)"
  local db="mds-e2e-db-$$" api="mds-e2e-api-$$"
  trap 'docker rm -f "$db" "$api" >/dev/null 2>&1 || true' RETURN
  KEEP=1 SQLTEST_NAME="$db" tests/sql/test_hook_triggers.sh >/dev/null
  local ip
  ip="$(docker inspect "$db" --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}')"
  docker run -d --name "$api" -v "$PWD/sitecustomize.py":/opt/mds-hooks/sitecustomize.py:ro \
    -e PYTHONPATH=/opt/mds-hooks -e MDS_STANDALONE_AUTH=true -e MASTER_DATA_API_AUTH_ENABLED=false \
    -e MASTER_DATA_API_CSRF_ENABLED=false -e MASTER_DATA_API_DB_HOSTNAME="$ip" -e MASTER_DATA_API_DB_PORT=5432 \
    -e MASTER_DATA_API_DB_DBNAME=master_data -e MASTER_DATA_API_DB_USERNAME=postgres -e MASTER_DATA_API_DB_PASSWORD=test \
    -e MASTER_DATA_API_DB_DRIVER=postgresql+asyncpg -e MASTER_DATA_API_CATALOGUE_COUNTRY=ETH \
    -e MASTER_DATA_API_NO_OF_WORKERS=1 "$API_IMAGE" >/dev/null
  for _ in $(seq 1 60); do
    docker exec "$api" python -c "import urllib.request;urllib.request.urlopen('http://localhost:8000/ping')" 2>/dev/null && break
    sleep 2
  done
  # The API's start-up migration must leave the core geo function as upstream defines it (no
  # extension override), even on a database where an older extension SQL had replaced it.
  if docker exec "$db" psql -U postgres -d master_data -At -c \
      "SELECT prosrc FROM pg_proc WHERE proname = 'g2p_catalogue_materialise_geo'" | grep -q 'attributes'; then
    echo "FAIL core g2p_catalogue_materialise_geo() is still overridden after API start"
  else
    echo "PASS core g2p_catalogue_materialise_geo() is the upstream version after API start"
  fi
  docker exec "$db" psql -U postgres -d master_data -At -c \
    "SELECT CASE WHEN count(*) = 1 THEN 'PASS' ELSE 'FAIL' END || ' geo attributes trigger installed by the hook' FROM pg_trigger WHERE tgname = 'trg_g2p_coss_geo_level_value_attributes'"
  docker exec -i "$api" python -W ignore - <tests/e2e/catalog_rules_e2e.py 2>&1 | grep -v '^\['
}

case "${1:-all}" in
  ui) ui ;;
  api) api ;;
  sql) sql ;;
  e2e) e2e ;;
  all) ui && api && sql && e2e ;;
  *) echo "usage: $0 [ui|api|sql|e2e|all]" >&2; exit 2 ;;
esac
