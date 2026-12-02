#!/usr/bin/env bash
# Runs the three COSS extension SQL files twice on a throwaway copy of an MDS database and checks:
#   1. the expected result after the first run (catalogs, INPUT_CATALOG, Ethio-Seed codes, geo P-codes,
#      no cross-region geo matches);
#   2. that the second run changes nothing (the files are safe to re-run).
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
  data/seed_input_catalog.sql
  data/migrate_coss_extensions_to_eth.sql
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
WITH cur AS (
  SELECT a.attribute_id AS list, v.*
  FROM g2p_attributes a
  JOIN g2p_list_version_values v ON v.list_id = a.attribute_id AND v.version_no = a.current_version_no),
geo AS (
  SELECT u.* FROM g2p_geo_version_units u
  WHERE u.version_no = g2p_catalogue_current_geo_version() AND u.status = 'ACTIVE')
SELECT CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END, name, got FROM (
  SELECT 'four COSS catalogs have table_type=catalog' AS name,
         count(*)::text AS got, count(*) = 4 AS ok
    FROM g2p_attributes WHERE table_type = 'catalog'
     AND attribute_id IN ('CROP_COMMODITY', 'SEED_VARIETY', 'LIVESTOCK_BREED', 'INPUT_CATALOG')
  UNION ALL
  SELECT 'every list has a table_type', count(*) FILTER (WHERE table_type IS NULL)::text || ' without',
         count(*) FILTER (WHERE table_type IS NULL) = 0 FROM g2p_attributes
  UNION ALL
  SELECT 'INPUT_CATALOG has 11 active inputs', count(*)::text, count(*) = 11
    FROM cur WHERE list = 'INPUT_CATALOG' AND status = 'ACTIVE'
  UNION ALL
  SELECT 'CROP_COMMODITY: at least 100 crops with es_code', count(*)::text, count(*) >= 100
    FROM cur WHERE list = 'CROP_COMMODITY' AND attributes ? 'es_code'
  UNION ALL
  SELECT 'SEED_VARIETY values all reference a crop', count(*) FILTER (WHERE NOT attributes ? 'crop')::text || ' without',
         count(*) FILTER (WHERE NOT attributes ? 'crop') = 0 FROM cur WHERE list = 'SEED_VARIETY' AND status = 'ACTIVE'
  UNION ALL
  SELECT 'certification_status values are upper case',
         count(*)::text || ' not upper case', count(*) = 0
    FROM g2p_list_version_values
   WHERE attributes ? 'certification_status'
     AND attributes->>'certification_status' NOT IN ('CERTIFIED', 'UNCERTIFIED', 'PROVISIONAL')
  UNION ALL
  SELECT 'certification enums are CERTIFIED/UNCERTIFIED/PROVISIONAL',
         count(*)::text || ' other', count(*) = 0
    FROM (SELECT attribute_schema FROM g2p_list_versions UNION ALL SELECT attribute_schema FROM g2p_attributes) x
   WHERE attribute_schema->'properties' ? 'certification_status'
     AND attribute_schema->'properties'->'certification_status'->'enum' IS DISTINCT FROM '["CERTIFIED", "UNCERTIFIED", "PROVISIONAL"]'::jsonb
  UNION ALL
  SELECT 'every catalog declares certification_status (list and current version)',
         count(*)::text || ' without', count(*) = 0
    FROM g2p_attributes a JOIN g2p_list_versions v ON v.list_id = a.attribute_id AND v.version_no = a.current_version_no
   WHERE a.table_type = 'catalog'
     AND NOT (COALESCE(a.attribute_schema->'properties', '{}'::jsonb) ? 'certification_status'
              AND COALESCE(v.attribute_schema->'properties', '{}'::jsonb) ? 'certification_status')
  UNION ALL
  SELECT 'every catalog entry has a certification_status', count(*)::text || ' without', count(*) = 0
    FROM cur JOIN g2p_attributes a ON a.attribute_id = cur.list
   WHERE a.table_type = 'catalog' AND NOT (cur.attributes ? 'certification_status')
  UNION ALL
  SELECT 'every active geo unit has a pcode', count(*) FILTER (WHERE NOT COALESCE(attributes, '{}') ? 'pcode')::text || ' without',
         count(*) > 0 AND count(*) FILTER (WHERE NOT COALESCE(attributes, '{}') ? 'pcode') = 0 FROM geo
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
-- 2. a row the old trigger broke ([null, {...}]) is repaired by re-running the migration
ALTER TABLE g2p_list_version_values DISABLE TRIGGER trg_g2p_auto_generate_mds_id;
UPDATE g2p_list_version_values v SET attributes = jsonb_build_array(NULL, jsonb_build_object('mds_id', p.mds_id))
  FROM (SELECT * FROM _pick OFFSET 1) p
 WHERE v.list_id = p.list_id AND v.version_no = p.version_no AND v.value_id = p.value_id;
ALTER TABLE g2p_list_version_values ENABLE TRIGGER trg_g2p_auto_generate_mds_id;
ALTER TABLE g2p_list_version_values ENABLE TRIGGER trg_g2p_list_version_values_guard;
SQL
)"
echo "$out" | sed 's/^/   /'
grep -q '^FAIL' <<<"$out" && fail=1
psql_tmp <"$REPO/data/migrate_coss_extensions_to_eth.sql" >/dev/null
out="$(psql_tmp -At -F' ' <<'SQL'
SELECT CASE WHEN count(*) = 0 THEN 'PASS' ELSE 'FAIL' END, 'no array attributes left after re-running the migration', count(*)::text
  FROM g2p_list_version_values WHERE jsonb_typeof(attributes) = 'array';
SQL
)"
echo "$out" | sed 's/^/   /'
grep -q '^FAIL' <<<"$out" && fail=1

echo "== a Table Type chosen in the UI survives a re-run; synced catalog entries become CERTIFIED"
psql_tmp -c "UPDATE g2p_attributes SET table_type = 'lookup' WHERE attribute_id = 'INPUT_CATALOG'; UPDATE g2p_attributes SET table_type = 'catalog' WHERE attribute_id = 'ASSET_TYPE';" >/dev/null
run_files >/dev/null
out="$(psql_tmp -At -F' ' <<'SQL'
SELECT CASE WHEN table_type = 'lookup' THEN 'PASS' ELSE 'FAIL' END, 'INPUT_CATALOG set to lookup stays lookup', table_type
  FROM g2p_attributes WHERE attribute_id = 'INPUT_CATALOG';
SELECT CASE WHEN count(*) > 0 AND count(*) FILTER (WHERE attributes->>'certification_status' = 'CERTIFIED') = count(*) THEN 'PASS' ELSE 'FAIL' END,
       'ASSET_TYPE set to catalog: its entries become CERTIFIED', count(*)::text
  FROM g2p_list_version_values v JOIN g2p_attributes a ON a.attribute_id = v.list_id AND a.current_version_no = v.version_no
 WHERE a.attribute_id = 'ASSET_TYPE';
SELECT CASE WHEN attribute_schema->'properties' ? 'certification_status' THEN 'PASS' ELSE 'FAIL' END,
       'ASSET_TYPE set to catalog: its schema gets the field', ''
  FROM g2p_attributes WHERE attribute_id = 'ASSET_TYPE';
SQL
)"
echo "$out" | sed 's/^/   /'
grep -q '^FAIL' <<<"$out" && fail=1

[ "$fail" = 0 ] && echo "== ALL PASSED" || { echo "== FAILED"; exit 1; }
