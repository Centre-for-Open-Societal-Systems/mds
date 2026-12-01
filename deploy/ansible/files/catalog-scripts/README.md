# Catalog scripts

Reference catalogs (geography, core code lists, the `agriculture` theme) are loaded by the
official OpenG2P country-pack loader:

```bash
ansible-playbook playbooks/04-seed-catalogs.yml -e mds_env=<env>
```

The COSS extensions are applied on top of the ETH pack by three SQL files. Jenkins ships
them here as `data/` during a deploy. `04-seed-catalogs.yml` runs them automatically after the
pack load (`mds_seed_extension_sql` in group_vars; set `mds_seed_extensions: false` to skip, or
`mds_seed_cleanup_legacy: true` to also run the cleanup first):

| File | What it does |
|---|---|
| `data/seed_input_catalog.sql` | Creates `INPUT_CATALOG` (Agricultural Inputs). The ETH pack has no inputs list. |
| `data/migrate_coss_extensions_to_eth.sql` | Adds `table_type` (catalog / lookup), the `mds_id` trigger, the extended attribute schemas and the Ethio-Seed / MoA enrichments onto `CROP_COMMODITY`, `CROP_CATEGORY`, `AGRO_ECOLOGICAL_ZONE`, `SEED_VARIETY`, `SEED_TYPE`, `LIVESTOCK_SPECIES`, `LIVESTOCK_BREED`, `LIVESTOCK_BREED_NAME` and the other livestock lookups. |
| `data/location_catalog/01_add_geo_unit_fields.sql` | Adds `attributes` to geo units (P-code, admin names, lat/long, shape metadata from the OCHA shapefiles) and makes `g2p_catalogue_materialise_geo()` copy them. `sitecustomize.py` re-creates the same function at API start. |
| `data/cleanup_coss_local_catalogs.sql` | Only for databases that were seeded with the old client scripts. Deletes the old `*_CATALOG` lists (`CROP_CATALOG`, `SEED_CATALOG`, `LIVESTOCK_CATALOG`, …). |

All three are idempotent and run in one transaction each. To run them by hand:

```bash
for f in seed_input_catalog.sql migrate_coss_extensions_to_eth.sql location_catalog/01_add_geo_unit_fields.sql; do
  kubectl -n <env> exec -i mds-postgres-0 -- psql -v ON_ERROR_STOP=1 -U <user> -d <db> < files/catalog-scripts/data/$f
done
```

`agri_catalogs_to_pack.sql` and `write_agri_pack.py` convert the OAN catalogue seed data into
pack lists (see `deploy/RUNBOOK.md`).
