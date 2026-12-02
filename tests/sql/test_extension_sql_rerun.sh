#!/usr/bin/env bash
# Runs the COSS geo extension SQL twice on a throwaway copy of an MDS database and checks:
#   1. the expected result after the first run (geo P-codes, no cross-region geo matches, core
#      geo function untouched);
#   2. that the second run changes nothing (the file is safe to re-run);
#   3. the hook's mds_id trigger keeps an object when an entry is saved with JSON null.
# Reference data is not seeded with SQL any more (it comes from the ETH-OAN pack JSON and is checked
# by openg2p-data's validate_pack.py); the list triggers come with the API hook (tests/api).
#
# The source database must already have the upstream schema and the ETH (or ETH-OAN) pack loaded,
# e.g. the local docker compose database. The source is only read (pg_dump); all changes happen in a
# temporary postgres container that is removed at the end.
#
# Usage: tests/sql/test_extension_sql_rerun.sh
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
FILES=(
  data/location_catalog/01_add_geo_unit_fields.sql
)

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

run_files() {
  for f in "${FILES[@]}"; do
    echo "   - $f"
    psql_tmp <"$REPO/$f" >/dev/null
  done
}

# One md5 per table over the columns the extension writes (timestamps excluded).
fingerprint() {
  psql_tmp -At <<'SQL'
SELECT 'g2p_attributes', md5(string_agg(concat_ws('|', attribute_id, table_type, attribute_schema::text, domain, current_version_no), E'\n' ORDER BY attribute_id)) FROM g2p_attributes;
SELECT 'g2p_list_versions', md5(string_agg(concat_ws('|', list_id, version_no, status, attribute_schema::text), E'\n' ORDER BY list_id, version_no)) FROM g2p_list_versions;
SELECT 'g2p_list_version_values', md5(string_agg(concat_ws('|', list_id, version_no, value_code, display, parent_value_code, sort_order, status, attributes::text), E'\n' ORDER BY list_id, version_no, value_code)) FROM g2p_list_version_values;
SELECT 'g2p_attribute_values', md5(string_agg(concat_ws('|', attribute_id, value_code, value_display, sort_order, attributes::text), E'\n' ORDER BY attribute_id, value_code)) FROM g2p_attribute_values;
SELECT 'g2p_geo_version_units', md5(string_agg(concat_ws('|', version_no, unit_id, name, parent_unit_id, status, attributes::text), E'\n' ORDER BY version_no, unit_id)) FROM g2p_geo_version_units;
SELECT 'g2p_geo_level_values', md5(string_agg(concat_ws('|', level_value_id, level_value_mnemonic, parent_level_value_id, attributes::text), E'\n' ORDER BY level_value_id)) FROM g2p_geo_level_values;
SQL
}

# name | got | expected (SQL boolean) — printed as PASS/FAIL lines
checks() {
  psql_tmp -At -F' ' <<'SQL'
WITH geo AS (
  SELECT u.* FROM g2p_geo_version_units u
  WHERE u.version_no = g2p_catalogue_current_geo_version() AND u.status = 'ACTIVE')
SELECT CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END, name, got FROM (
  SELECT 'every active geo unit has a pcode' AS name, count(*) FILTER (WHERE NOT COALESCE(attributes, '{}') ? 'pcode')::text || ' without' AS got,
         count(*) > 0 AND count(*) FILTER (WHERE NOT COALESCE(attributes, '{}') ? 'pcode') = 0 AS ok FROM geo
  UNION ALL
  SELECT 'geo level values carry attributes', count(*) FILTER (WHERE attributes IS NULL)::text || ' without',
         count(*) > 0 AND count(*) FILTER (WHERE attributes IS NULL) = 0 FROM g2p_geo_level_values
) c;

WITH RECURSIVE anc AS (
    SELECT u.version_no, u.unit_id, u.unit_id AS cur, u.parent_unit_id AS par, lower(l.level_mnemonic) AS lvl, 0 AS d
    FROM g2p_geo_version_units u
    JOIN g2p_geo_version_levels l ON l.version_no = u.version_no AND l.level_id = u.level_id
    WHERE u.version_no = g2p_catalogue_current_geo_version()
  UNION ALL
    SELECT a.version_no, a.unit_id, p.unit_id, p.parent_unit_id, lower(pl.level_mnemonic), a.d + 1
    FROM anc a
    JOIN g2p_geo_version_units p ON p.version_no = a.version_no AND p.unit_id = a.par
    JOIN g2p_geo_version_levels pl ON pl.version_no = p.version_no AND pl.level_id = p.level_id
    WHERE a.lvl NOT IN ('region', 'l1') AND a.d < 10),
reg AS (
    SELECT a.unit_id, r.name AS region, regexp_replace(r.unit_id, '^region-', '') AS region_pcode
    FROM anc a JOIN g2p_geo_version_units r ON r.version_no = a.version_no AND r.unit_id = a.cur
    WHERE a.lvl IN ('region', 'l1')),
m AS (
    SELECT reg.region, reg.region_pcode,
           u.attributes->>'admin1_name' AS shp_region, u.attributes->>'admin1_pcode' AS shp_region_pcode
    FROM g2p_geo_version_units u
    JOIN reg ON reg.unit_id = u.unit_id
    WHERE u.version_no = g2p_catalogue_current_geo_version()
      AND u.attributes ? 'object_id'
      AND u.attributes->>'pcode' <> regexp_replace(u.unit_id, '^(country|region|zone|woreda|kebele)-', ''))
SELECT CASE WHEN n = 0 THEN 'PASS' ELSE 'FAIL' END, 'no geo unit matched to a shapefile row of another region', n::text
FROM (SELECT count(*) FILTER (WHERE lower(shp_region) <> lower(region) AND COALESCE(shp_region_pcode, '') <> region_pcode) AS n FROM m) x;
SQL
}

echo "== restoring the core g2p_catalogue_materialise_geo() from the API image (older extension SQL replaced it)"
docker run --rm --entrypoint python "${API_IMAGE:-openg2p/master-data-api:develop}" -c '
import openg2p_gen2_master_data.catalogue_sql as c
print(next(s for s in c.catalogue_statements() if "FUNCTION g2p_catalogue_materialise_geo" in s).strip().rstrip(";") + ";")
' 2>/dev/null >"/tmp/core_materialise_geo_$$.sql"
grep -q "FUNCTION g2p_catalogue_materialise_geo" "/tmp/core_materialise_geo_$$.sql"
psql_tmp <"/tmp/core_materialise_geo_$$.sql" >/dev/null
CORE_MD5="$(psql_tmp -At -c "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'g2p_catalogue_materialise_geo'")"
rm -f "/tmp/core_materialise_geo_$$.sql"

echo "== run 1"
run_files
fp1="$(fingerprint)"
echo "== checks after run 1"
out="$(checks)"
echo "$out" | sed 's/^/   /'
fail=0
grep -q '^FAIL' <<<"$out" && fail=1

out="$(psql_tmp -At -F' ' -c "SELECT CASE WHEN md5(prosrc) = '$CORE_MD5' THEN 'PASS' ELSE 'FAIL' END, 'core g2p_catalogue_materialise_geo() left exactly as the API defines it', '' FROM pg_proc WHERE proname = 'g2p_catalogue_materialise_geo'")"
echo "   $out"
grep -q '^FAIL' <<<"$out" && fail=1

echo "== run 2 (must change nothing)"
run_files
fp2="$(fingerprint)"
if [ "$fp1" = "$fp2" ]; then
  echo "   PASS second run left every table unchanged"
else
  echo "   FAIL second run changed:"
  diff <(echo "$fp1") <(echo "$fp2") | grep '^>' | cut -d'|' -f1 | sed 's/^> /     /'
  fail=1
fi

echo "== installing the list value triggers exactly as the API hook does (sitecustomize.py)"
# The copied database may still have an older trigger from the removed data SQL; the API hook
# replaces it at start-up, so the test installs the hook's definitions the same way.
python3 -I - "$REPO/sitecustomize.py" <<'PY' | psql_tmp >/dev/null
import ast, sys
ns = {}
for node in ast.parse(open(sys.argv[1]).read()).body:
    if isinstance(node, ast.Assign) and any(getattr(t, "id", "") in ("_DEFAULT_CATALOG_CODES", "_EXT_LIST_VALUE_TRIGGER_SQL") for t in node.targets):
        exec(compile(ast.Module([node], []), "sitecustomize", "exec"), ns)
print("\n".join(s.strip() + ";" for s in ns["_EXT_LIST_VALUE_TRIGGER_SQL"]))
PY

echo "== mds_id trigger: an entry saved with no fields (JSON null) keeps its mds_id as an object"
out="$(psql_tmp -At -F' ' <<'SQL'
ALTER TABLE g2p_list_version_values DISABLE TRIGGER trg_g2p_list_version_values_guard;
CREATE TEMP TABLE _pick AS
  SELECT list_id, version_no, value_id, attributes->>'mds_id' AS mds_id
  FROM g2p_list_version_values WHERE attributes ? 'mds_id' ORDER BY list_id, version_no, value_id LIMIT 2;
-- 1. the UI saves an entry whose only field was mds_id: attributes arrive as JSON null
UPDATE g2p_list_version_values v SET attributes = 'null'::jsonb
  FROM (SELECT * FROM _pick LIMIT 1) p
 WHERE v.list_id = p.list_id AND v.version_no = p.version_no AND v.value_id = p.value_id;
SELECT CASE WHEN jsonb_typeof(v.attributes) = 'object' AND v.attributes->>'mds_id' = p.mds_id THEN 'PASS' ELSE 'FAIL' END,
       'JSON null update keeps an object with the same mds_id', v.attributes::text
  FROM (SELECT * FROM _pick LIMIT 1) p
  JOIN g2p_list_version_values v ON v.list_id = p.list_id AND v.version_no = p.version_no AND v.value_id = p.value_id;
ALTER TABLE g2p_list_version_values ENABLE TRIGGER trg_g2p_list_version_values_guard;
SQL
)"
echo "$out" | sed 's/^/   /'
grep -q '^FAIL' <<<"$out" && fail=1
[ "$fail" = 0 ] && echo "== ALL PASSED" || { echo "== FAILED"; exit 1; }
