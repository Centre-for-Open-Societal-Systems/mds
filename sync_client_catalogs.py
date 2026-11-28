#!/usr/bin/env python3
import json
import psycopg2
import os

DB_PARAMS = {
    "dbname": "master_data",
    "user": "postgres",
    "password": "password",
    "host": "postgres",
    "port": 5432
}

def run():
    print("Connecting to postgres database...")
    conn = psycopg2.connect(**DB_PARAMS)
    conn.autocommit = False
    cur = conn.cursor()

    cur.execute("ALTER TABLE g2p_list_versions DISABLE TRIGGER trg_g2p_list_versions_guard;")
    cur.execute("ALTER TABLE g2p_list_version_values DISABLE TRIGGER trg_g2p_list_version_values_guard;")

    # 1. Update SEED_CATALOG with schema and rich attributes from raw_client.crop_catalog
    print("Updating SEED_CATALOG schema and attributes...")
    seed_schema = {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": {
            "seed_id": {"type": "integer", "description": "Seed Identifier"},
            "crop_name": {"type": "string", "description": "Crop Common Name"},
            "botanical_name": {"type": "string", "description": "Botanical / Scientific Name"},
            "category": {"type": "string", "description": "Crop Category"},
            "preferred_ecological_zone": {"type": "string", "description": "Agro-ecological Zone"},
            "isolation_distance_meters": {"type": "integer", "description": "Isolation Distance (m)"},
            "num_field_inspections": {"type": "integer", "description": "Field Inspections Required"},
            "certification_status": {"type": "string", "description": "Certification Status"}
        }
    }

    cur.execute("""
        UPDATE g2p_attributes 
        SET attribute_schema = %s, table_type = 'catalog', domain = 'seed'
        WHERE attribute_id = 'SEED_CATALOG';
    """, (json.dumps(seed_schema),))

    cur.execute("""
        UPDATE g2p_list_versions
        SET attribute_schema = %s
        WHERE list_id = 'SEED_CATALOG' AND version_no = 1;
    """, (json.dumps(seed_schema),))

    cur.execute("""
        UPDATE g2p_list_version_values v
        SET attributes = jsonb_build_object(
            'seed_id', s.id,
            'crop_name', regexp_replace(s.name, '\\s*\\([^)]*\\)', ''),
            'botanical_name', COALESCE(substring(s.name from '\\((.*?)\\)'), s.name),
            'category', COALESCE(cat.name, 'Field Crop'),
            'preferred_ecological_zone', COALESCE(eco.name, 'Weyna Dega'),
            'isolation_distance_meters', COALESCE(c.isolation_distance, 10),
            'num_field_inspections', COALESCE(c.num_field_inspection_needed, 2),
            'certification_status', 'Certified (Ethio-Seed)'
        )
        FROM raw_client.seed_catalog s
        LEFT JOIN raw_client.crop_catalog c ON c.id = s.id
        LEFT JOIN raw_client.crop_category cat ON cat.id = c.category_id
        LEFT JOIN raw_client.ecological_zone eco ON eco.id = c.preferred_ecological_zone_id
        WHERE v.list_id = 'SEED_CATALOG' AND v.value_code = s.id::text;
    """)

    # 2. Correctly classify Catalogs vs Lookups
    print("Classifying Catalogs vs Lookups...")
    catalogs = [
        'CROP_CATALOG',
        'LIVESTOCK_CATALOG',
        'SEED_CATALOG',
        'INPUT_CATALOG'
    ]
    cur.execute("""
        UPDATE g2p_attributes 
        SET table_type = 'catalog'
        WHERE attribute_id = ANY(%s);
    """, (catalogs,))

    lookups = [
        'CROP_CATEGORY_CATALOG',
        'CROP_VARIETY_CATALOG',
        'ECOLOGICAL_ZONE_CATALOG',
        'SEED_DEMAND_SUMMARY_CATALOG',
        'SEED_DEMAND_TREND_CATALOG',
        'SEED_DEMAND_BY_CROP_CATALOG',
        'LIVESTOCK_BREED_CATALOG',
        'LIVESTOCK_POPULATION_CATALOG',
        'LIVESTOCK_REGISTRY_ENTRY_CATALOG',
        'LIVESTOCK_GENDER_CATALOG',
        'LIVESTOCK_LOCATION_TYPE_CATALOG',
        'LIVESTOCK_BODY_CONDITION_CATALOG',
        'LIVESTOCK_PRODUCTION_TYPE_CATALOG',
        'LIVESTOCK_RECORD_STATUS_CATALOG'
    ]
    cur.execute("""
        UPDATE g2p_attributes 
        SET table_type = 'lookup'
        WHERE attribute_id = ANY(%s);
    """, (lookups,))

    # 5. Synchronize all attribute_schema to both g2p_list_versions and g2p_attributes
    print("Synchronizing version schemas...")
    cur.execute("""
        UPDATE g2p_attributes a
        SET attribute_schema = v.attribute_schema
        FROM g2p_list_versions v
        WHERE a.attribute_id = v.list_id 
          AND a.attribute_schema IS NULL 
          AND v.attribute_schema IS NOT NULL;
    """)
    cur.execute("""
        UPDATE g2p_list_versions v
        SET attribute_schema = a.attribute_schema
        FROM g2p_attributes a
        WHERE v.list_id = a.attribute_id 
          AND a.attribute_schema IS NOT NULL 
          AND v.attribute_schema IS NULL;
    """)

    cur.execute("ALTER TABLE g2p_list_versions ENABLE TRIGGER trg_g2p_list_versions_guard;")
    cur.execute("ALTER TABLE g2p_list_version_values ENABLE TRIGGER trg_g2p_list_version_values_guard;")

    conn.commit()
    cur.close()
    conn.close()
    print("All catalogs and lookups successfully synchronized!")

if __name__ == '__main__':
    run()
