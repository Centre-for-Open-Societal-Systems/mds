#!/usr/bin/env bash
# Installs the list value triggers exactly as the API hook does (sitecustomize.py) on a throwaway
# copy of an MDS database and checks them:
#   1. mds_id: an entry saved with no fields (JSON null) keeps its mds_id, as an object;
#   2. mds_id: a new value gets one, and a new version of a value keeps the same one;
#   3. certification: a catalogue value inserted without a status is CERTIFIED, one inserted
#      with a status keeps it, and a lookup value gets none;
#   4. counters: a counter behind the ids already issued is raised, and the next id is unused.
# Reference data is not seeded with SQL (it comes from the ETH-OAN pack JSON and is checked by
# openg2p-data's validate_pack.py), so there is no extension SQL left to test here.
#
# The source database must already have the upstream schema and a pack loaded, e.g. the local
# docker compose database. The source is only read (pg_dump); all changes happen in a temporary
# postgres container that is removed at the end (tests/run.sh e2e keeps it as its database).
#
# Usage: tests/sql/test_hook_triggers.sh
#   SRC_CONTAINER=coss-postgres SRC_DB=master_data SRC_USER=postgres   (defaults)
#   SRC_DUMP=/path/master_data.dump   use a pg_dump -Fc file instead of a running container
#   KEEP=1                            keep the temporary container for inspection
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
SRC_CONTAINER="${SRC_CONTAINER:-coss-postgres}"
SRC_DB="${SRC_DB:-master_data}"
SRC_USER="${SRC_USER:-postgres}"
PG_IMAGE="${PG_IMAGE:-postgres:16}"
TMP="${SQLTEST_NAME:-mds-sqltest-$$}"

cleanup() { [ "${KEEP:-0}" = 1 ] && echo "kept container $TMP" || docker rm -f "$TMP" >/dev/null 2>&1 || true; }
trap cleanup EXIT

psql_tmp() { docker exec -i -e PGOPTIONS="-c client_min_messages=warning" "$TMP" psql -v ON_ERROR_STOP=1 -q -U postgres -d master_data "$@"; }

echo "== starting temporary postgres ($PG_IMAGE)"
docker run -d --name "$TMP" -e POSTGRES_PASSWORD=test "$PG_IMAGE" >/dev/null
for _ in $(seq 1 60); do docker exec "$TMP" pg_isready -U postgres -q 2>/dev/null && break; sleep 1; done
sleep 2
docker exec "$TMP" createdb -U postgres master_data

echo "== copying the source database"
if [ -n "${SRC_DUMP:-}" ]; then
  docker exec -i "$TMP" pg_restore -U postgres -d master_data --no-owner --no-acl <"$SRC_DUMP"
else
  docker exec "$SRC_CONTAINER" pg_dump -U "$SRC_USER" -d "$SRC_DB" -Fc --no-owner --no-acl \
    | docker exec -i "$TMP" pg_restore -U postgres -d master_data --no-owner --no-acl
fi

echo "== installing the list value triggers exactly as the API hook does (sitecustomize.py)"
# The copied database may still have older triggers from the removed data SQL; the API hook
# replaces them at start-up, so the test installs the hook's definitions the same way.
python3 -I - "$REPO/sitecustomize.py" <<'PY' | psql_tmp >/dev/null
import ast, sys
ns = {}
for node in ast.parse(open(sys.argv[1]).read()).body:
    if isinstance(node, ast.Assign) and any(getattr(t, "id", "") in ("_DEFAULT_CATALOG_CODES", "_EXT_LIST_VALUE_TRIGGER_SQL") for t in node.targets):
        exec(compile(ast.Module([node], []), "sitecustomize", "exec"), ns)
print("ALTER TABLE g2p_attributes ADD COLUMN IF NOT EXISTS table_type varchar(20);")
print("\n".join(s.strip() + ";" for s in ns["_EXT_LIST_VALUE_TRIGGER_SQL"]))
PY

echo "== checks"
# The counter raise, as the hook runs it on every start (last statement of the list), for check 4.
RESYNC="$(python3 -I - "$REPO/sitecustomize.py" <<'PY'
import ast, sys
ns = {}
for node in ast.parse(open(sys.argv[1]).read()).body:
    if isinstance(node, ast.Assign) and any(getattr(t, "id", "") in ("_DEFAULT_CATALOG_CODES", "_EXT_LIST_VALUE_TRIGGER_SQL") for t in node.targets):
        exec(compile(ast.Module([node], []), "sitecustomize", "exec"), ns)
print(ns["_EXT_LIST_VALUE_TRIGGER_SQL"][-1].strip())
PY
)"
out="$(psql_tmp -At -F' ' -v resync="$RESYNC" <<'SQL'
ALTER TABLE g2p_list_version_values DISABLE TRIGGER trg_g2p_list_version_values_guard;
-- 1. the UI saves an entry whose only field was mds_id: attributes arrive as JSON null
CREATE TEMP TABLE _pick AS
  SELECT list_id, version_no, value_id, attributes->>'mds_id' AS mds_id
  FROM g2p_list_version_values WHERE attributes ? 'mds_id' ORDER BY list_id, version_no, value_id LIMIT 1;
UPDATE g2p_list_version_values v SET attributes = 'null'::jsonb
  FROM _pick p WHERE v.list_id = p.list_id AND v.version_no = p.version_no AND v.value_id = p.value_id;
SELECT CASE WHEN jsonb_typeof(v.attributes) = 'object' AND v.attributes->>'mds_id' = p.mds_id THEN 'PASS' ELSE 'FAIL' END,
       'JSON null update keeps an object with the same mds_id', v.attributes::text
  FROM _pick p JOIN g2p_list_version_values v ON v.list_id = p.list_id AND v.version_no = p.version_no AND v.value_id = p.value_id;
-- 2. and 3. on a catalogue (CROP_COMMODITY) and a lookup (GENDER), in versions no real data uses
ALTER TABLE g2p_list_versions DISABLE TRIGGER trg_g2p_list_versions_guard;
INSERT INTO g2p_list_versions (list_id, version_no, status) VALUES
  ('CROP_COMMODITY', 9001, 'REJECTED'), ('CROP_COMMODITY', 9002, 'REJECTED'), ('GENDER', 9001, 'REJECTED');
INSERT INTO g2p_list_version_values (list_id, version_no, value_id, value_code, status, attributes) VALUES
  ('CROP_COMMODITY', 9001, 't_new', 't_new', 'ACTIVE', NULL),
  ('CROP_COMMODITY', 9001, 't_ui',  't_ui',  'ACTIVE', '{"certification_status": "UNCERTIFIED"}'),
  ('GENDER',         9001, 't_lk',  't_lk',  'ACTIVE', NULL);
INSERT INTO g2p_list_version_values (list_id, version_no, value_id, value_code, status, attributes) VALUES
  ('CROP_COMMODITY', 9002, 't_new', 't_new', 'ACTIVE', NULL);
SELECT CASE WHEN COALESCE(attributes->>'mds_id', '') <> '' THEN 'PASS' ELSE 'FAIL' END, 'a new value gets an mds_id', attributes::text
  FROM g2p_list_version_values WHERE list_id = 'CROP_COMMODITY' AND version_no = 9001 AND value_id = 't_new';
SELECT CASE WHEN a.attributes->>'mds_id' = b.attributes->>'mds_id' THEN 'PASS' ELSE 'FAIL' END,
       'the next version of a value keeps its mds_id', b.attributes->>'mds_id'
  FROM g2p_list_version_values a JOIN g2p_list_version_values b USING (list_id, value_id)
 WHERE a.list_id = 'CROP_COMMODITY' AND a.value_id = 't_new' AND a.version_no = 9001 AND b.version_no = 9002;
SELECT CASE WHEN attributes->>'certification_status' = 'CERTIFIED' THEN 'PASS' ELSE 'FAIL' END,
       'catalogue value inserted without a status is CERTIFIED', attributes::text
  FROM g2p_list_version_values WHERE list_id = 'CROP_COMMODITY' AND version_no = 9001 AND value_id = 't_new';
SELECT CASE WHEN attributes->>'certification_status' = 'UNCERTIFIED' THEN 'PASS' ELSE 'FAIL' END,
       'catalogue value inserted with a status keeps it', attributes::text
  FROM g2p_list_version_values WHERE list_id = 'CROP_COMMODITY' AND version_no = 9001 AND value_id = 't_ui';
SELECT CASE WHEN NOT attributes ? 'certification_status' THEN 'PASS' ELSE 'FAIL' END,
       'lookup value gets no certification_status', attributes::text
  FROM g2p_list_version_values WHERE list_id = 'GENDER' AND version_no = 9001 AND value_id = 't_lk';
-- 4. a counter left behind the ids already issued (ids loaded by a pack or SQL) is raised at start-up
UPDATE g2p_list_code_counters SET last_seq = 0 WHERE list_id = 'CROP_COMMODITY';
:resync;
SELECT CASE WHEN c.last_seq >= m.max_seq THEN 'PASS' ELSE 'FAIL' END,
       'the counter is raised to the highest issued id', c.last_seq || ' >= ' || m.max_seq
  FROM g2p_list_code_counters c,
       (SELECT MAX(SUBSTRING(attributes->>'mds_id' FROM '-([0-9]+)$')::integer) AS max_seq
          FROM g2p_list_version_values WHERE list_id = 'CROP_COMMODITY' AND attributes->>'mds_id' ~ '^CR-[0-9]+$') m
 WHERE c.list_id = 'CROP_COMMODITY';
INSERT INTO g2p_list_version_values (list_id, version_no, value_id, value_code, status, attributes) VALUES
  ('CROP_COMMODITY', 9001, 't_after', 't_after', 'ACTIVE', NULL);
SELECT CASE WHEN COUNT(DISTINCT value_id) = 1 THEN 'PASS' ELSE 'FAIL' END,
       'a value added after the raise gets an id no other value has', MAX(attributes->>'mds_id')
  FROM g2p_list_version_values
 WHERE list_id = 'CROP_COMMODITY' AND attributes->>'mds_id' =
       (SELECT attributes->>'mds_id' FROM g2p_list_version_values
         WHERE list_id = 'CROP_COMMODITY' AND version_no = 9001 AND value_id = 't_after');
DELETE FROM g2p_list_version_values WHERE version_no IN (9001, 9002) AND value_id LIKE 't\_%';
DELETE FROM g2p_list_versions WHERE version_no IN (9001, 9002) AND list_id IN ('CROP_COMMODITY', 'GENDER');
ALTER TABLE g2p_list_versions ENABLE TRIGGER trg_g2p_list_versions_guard;
ALTER TABLE g2p_list_version_values ENABLE TRIGGER trg_g2p_list_version_values_guard;
SQL
)"
echo "$out" | sed 's/^/   /'
grep -q '^FAIL' <<<"$out" && { echo "== FAILED"; exit 1; }
echo "== ALL PASSED"
