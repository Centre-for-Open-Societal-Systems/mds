# Catalog scripts

Reference catalogs (geography, core code lists, the `agriculture` theme) are loaded by the
official OpenG2P country-pack loader:

```bash
ansible-playbook playbooks/04-seed-catalogs.yml -e mds_env=<env>
```

Reference data comes from the ETH-OAN pack (`mds_seed_country_pack`), loaded by the seed job; no SQL
seeds list data. Jenkins ships `data/` here during a deploy, and `04-seed-catalogs.yml` runs what is
left after the pack load (`mds_seed_extension_sql` in group_vars; `mds_seed_extensions: false` skips it):

| File | What it does |
|---|---|
| `data/location_catalog/01_add_geo_unit_fields.sql` | Adds `attributes` to geo units (P-code, admin names, lat/long, shape metadata from the OCHA shapefiles); a trigger copies them when a geography version is published. Idempotent, one transaction. |
| `data/cleanup_coss_local_catalogs.sql` | Opt-in (`mds_seed_cleanup_legacy: true`). Only for databases seeded with the old client scripts: deletes the old `*_CATALOG` lists (`CROP_CATALOG`, `SEED_CATALOG`, `LIVESTOCK_CATALOG`, …). |

By hand:

```bash
kubectl -n <env> exec -i mds-postgres-0 -- psql -v ON_ERROR_STOP=1 -U <user> -d <db> < files/catalog-scripts/data/location_catalog/01_add_geo_unit_fields.sql
```

`agri_catalogs_to_pack.sql` and `write_agri_pack.py` convert the OAN catalogue seed data into
pack lists (see `deploy/RUNBOOK.md`).
