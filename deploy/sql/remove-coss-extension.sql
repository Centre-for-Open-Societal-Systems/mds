-- Takes our additions out of a Master Data 1.2.0 database, to go back to the plain OpenG2P images.
-- Stop the Master Data API first, or it puts them back on its next start:
--   psql -d master_data -v ON_ERROR_STOP=1 -f remove-coss-extension.sql
-- Safe to run twice. Lists, places and versions stay. Values that already carry mds_id or
-- certification_status keep them. OpenG2P refuses a value whose field is not in the rules of its list, so
-- the rules of those versions get the missing names; without this such a list could not be edited any more.
-- What only our columns hold is lost: the kind of a list (lookup or catalog) and the attributes of places.
BEGIN;

DROP TRIGGER IF EXISTS trg_g2p_coss_geo_level_value_attributes ON g2p_geo_level_values;
DROP TRIGGER IF EXISTS trg_g2p_auto_generate_mds_id ON g2p_list_version_values;
DROP TRIGGER IF EXISTS trg_g2p_coss_catalog_certification ON g2p_list_version_values;

DROP FUNCTION IF EXISTS g2p_coss_geo_level_value_attributes();
DROP FUNCTION IF EXISTS g2p_auto_generate_mds_id();
DROP FUNCTION IF EXISTS g2p_coss_catalog_certification();
DROP FUNCTION IF EXISTS g2p_mds_prefix_for_list(text);

DROP TABLE IF EXISTS g2p_list_code_counters;

ALTER TABLE IF EXISTS g2p_attributes
    DROP COLUMN IF EXISTS table_type;
ALTER TABLE IF EXISTS g2p_geo_version_units
    DROP COLUMN IF EXISTS attributes;
ALTER TABLE IF EXISTS g2p_geo_level_values
    DROP COLUMN IF EXISTS attributes;

-- The guard of published versions is off only inside this transaction.
ALTER TABLE g2p_list_versions DISABLE TRIGGER trg_g2p_list_versions_guard;
WITH used AS (
    SELECT DISTINCT list_id, version_no, name
    FROM g2p_list_version_values, unnest(ARRAY['mds_id', 'certification_status']) AS name
    WHERE attributes ? name
), missing AS (
    SELECT v.list_id, v.version_no, jsonb_object_agg(u.name, '{"type": "string"}'::jsonb) AS names
    FROM g2p_list_versions v JOIN used u USING (list_id, version_no)
    WHERE v.attribute_schema -> 'additionalProperties' = 'false'
      AND NOT coalesce(v.attribute_schema -> 'properties', '{}') ? u.name
    GROUP BY v.list_id, v.version_no
)
UPDATE g2p_list_versions v
SET attribute_schema = v.attribute_schema
    || jsonb_build_object('properties', coalesce(v.attribute_schema -> 'properties', '{}') || m.names)
FROM missing m
WHERE v.list_id = m.list_id AND v.version_no = m.version_no;
ALTER TABLE g2p_list_versions ENABLE TRIGGER trg_g2p_list_versions_guard;

UPDATE g2p_attributes a
SET attribute_schema = v.attribute_schema
FROM g2p_list_versions v
WHERE v.list_id = a.attribute_id
  AND v.version_no = g2p_catalogue_current_list_version(a.attribute_id)
  AND v.attribute_schema IS DISTINCT FROM a.attribute_schema;

COMMIT;
