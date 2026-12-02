# Catalog scripts

Reference catalogs (geography, core code lists, the `agriculture` theme) are loaded by the
official OpenG2P country-pack loader:

```bash
ansible-playbook playbooks/04-seed-catalogs.yml -e mds_env=<env>
```

All reference data comes from the ETH-OAN pack (`mds_seed_country_pack`) in the COSS seed image;
no SQL runs after the pack load. New lists, fields and values go in openg2p-data
`scripts/packs/eth_oan_additions/`, never as SQL.

`agri_catalogs_to_pack.sql` and `write_agri_pack.py` convert the OAN catalogue seed data into
pack lists (see `deploy/RUNBOOK.md`).
