# COSS extension to the OpenG2P Master Data Service: how it works

This document explains what the COSS extension adds to the official OpenG2P Master Data Service
(MDS), how the UI talks to the API, what the API hook changes, and which SQL sets up the data.
For local setup see [README.md](../README.md). For deployment see [deploy/RUNBOOK.md](../deploy/RUNBOOK.md)
(standalone Ansible) and the oan-helm charts (the shared servers).

## 1. The three parts

The official images (`openg2p/master-data-api`, `openg2p/master-data-ui`) are never modified.
The extension sits on top of them in two layers; all reference data comes from the ETH-OAN pack:

| Part | Where | How it is applied | What it adds |
|---|---|---|---|
| **UI overlay** | `ui/overrides/` | `docker/ui.Dockerfile` copies these files over the upstream UI source before `npm run build` | Catalogs vs lookups, certification column, CSV import, row and geo detail drawers, geo unit attributes in the dialogs, Integrations page |
| **API hook** | `sitecustomize.py` (same file at `deploy/ansible/files/mds-hooks/sitecustomize.py`) | Built into the OAN API image (`docker/api.Dockerfile`: the official image plus this file at `/opt/mds-hooks`, `PYTHONPATH=/opt/mds-hooks`), which oan-helm pins; the MDS-dev-staging server also mounts the same file from a ConfigMap. Python imports it automatically at start-up | `table_type` on lists, the `mds_id` and certification triggers, `attributes` on geo units, lenient validation for extension fields, auth replacement (only with `MDS_STANDALONE_AUTH=true`) |
| **Pack data** (not in this repo) | openg2p-data `packs/ETH-OAN`, built from `scripts/packs/eth_oan_additions/` | The official loader (seed job) loads it; changed lists become drafts | Gen1 values (Gen2 codes kept), extended list schemas, Ethio-Seed / MoA fields, `INPUT_CATALOG`, `certification_status` |

Every part degrades safely: the new UI against an API without the hook shows lists by their
default type, and geo units without `attributes` (none are seeded) show empty fields.

```
Browser ──► master-data-ui (Next.js, upstream + ui/overrides)
              │  POST /api/catalogue/<op>   (UI server route, adds auth headers)
              ▼
            master-data-api (FastAPI, upstream image)
              │  POST /catalogue/<op>
              │  sitecustomize.py patches the list, geo and validation services in memory
              ▼
            PostgreSQL master_data
               g2p_attributes.table_type            (added column)
               g2p_geo_version_units.attributes     (added column)
               g2p_geo_level_values.attributes      (added column)
```

## 2. Catalogs and lookups

Every code list has a **type**: `catalog` (a master entity such as a crop or seed variety, with
certification) or `lookup` (a reference list such as gender or crop category).

- Stored in `g2p_attributes.table_type` (column added by the hook and by the SQL).
- The four COSS catalogs are `CROP_COMMODITY`, `SEED_VARIETY`, `LIVESTOCK_BREED` and
  `INPUT_CATALOG`. Every other list is a lookup.
- **Rule** (identical in the API, `_resolve_table_type`, and the UI, `resolveTableType` in
  `ui/overrides/src/features/catalogue/classification.ts`):
  1. a stored `catalog` or `lookup` (any case) wins;
  2. otherwise the four codes above are catalogs;
  3. everything else is a lookup.
- **Group (`domain`) has no effect on the type.** Changing a list's Group never changes its type,
  and vice versa. Changing only the Table Type takes effect at once (no draft needed).
- Re-running the extension SQL never overwrites a type chosen in the UI; it only fills in lists
  that have none.
- **Every catalog carries `certification_status`** (`CERTIFIED` / `UNCERTIFIED` / `PROVISIONAL`),
  decided by the type alone, never by the code or Group:
  - the field is added to the catalog's schema automatically: by the SQL for existing catalogs, and
    by the hook for every new draft, when a list is created or switched to catalog, and when a
    schema is saved without it;
  - entries that already exist (ETH pack, API sync, any data in the system) are `CERTIFIED`;
  - entries inserted later without a status (pack loader, API sync) become `CERTIFIED` (database
    trigger `trg_g2p_coss_catalog_certification`);
  - new entries made in the UI start `UNCERTIFIED` (dialog and CSV import);
  - lookups have no certification column, even if old data carries the field.

> The *old* staging UI (before this extension) treated a list without a type as a catalog when its
> Group was `crop`, `livestock`, `seed` or `catalog`. That rule is gone in the new UI.

## 3. UI features, screen by screen

On-screen text uses the British spelling **Catalogue** (as the core UI does and as Ethiopian English usage follows). Internal values stay `catalog`: `table_type`, `?type=catalog` links and translation keys.

| Screen (URL) | Component | What the extension adds |
|---|---|---|
| Sidebar | `components/Sidebar.tsx` | Home, **All Catalogs** (`/datasets?type=catalog`), **All Lookups** (`/datasets?type=lookup`), Geography, **Pending Work** (`/pending-work`), Integrations, Activity. ARTI logo (`public/arti-logo.png`), ATI Green sidebar with the active item in ATI Yellow. On a list page the highlighted item follows the list's Table Type (the page adds `?type=` to the address) |
| Home (`/`) | `features/home/components/CatalogueOverview.tsx` | Cards for Catalogues, Geography and Pending work; search goes to All Catalogues; Catalogues by group; Pending work; Recent activity |
| Pending Work (`/pending-work`) | `app/[locale]/pending-work/page.tsx` | The Home page's Pending work list on its own page: drafts and versions awaiting approval |
| ATI colours | `docker/ati-theme.mjs` (run by `docker/ui.Dockerfile`) | At build time, upstream's brand colours become the ATI palette; the build fails if upstream stops using them |
| All Catalogs / All Lookups (`/datasets?type=…`) | `features/attributes/components/AttributeListExplorer.tsx` | Lists filtered by type; theme filter, search, page size; top-only pagination; only never-published lists can be deleted |
| List page (`/datasets/<LIST>`) | `AttributeDetail.tsx` | Version selector, draft lifecycle, values, schema editor ("Add Fields & Rules"), history, diff. **Data Source** label (`features/catalogue/dataSource.ts`). Back link returns to the list's own type. A list that was never published and has no open draft (its first draft was discarded or rejected) shows **"never been published"** with **Start a draft** and **Delete** instead of an error. Creating a list makes the empty container at once; only its versions need approval |
| Values table | `AttributeValuesView.tsx` | Same layout for every list: No., ID (`mds_id`), Code, Name, **one column per schema field** (none for a list without fields, never a generic "Fields" column, and fields not in the schema are not columns), Sort Order, **Certification** (catalogs only, any letter case), Status. "ES code" header on the crop list; search across code, name and attributes; retire values in the draft |
| Row detail drawer | `RowDetailDrawer.tsx` | All attributes of one value (schema fields first), raw JSON with copy, **Edit catalog** button |
| Add / edit value | `AttributeValueDialog.tsx` | Fields from the schema only; a list without fields shows a hint instead of a free JSON box (stored fields are kept). **Certification Status** select on every catalog, offering the schema's own enum (`features/catalogue/certification.ts`; new values start UNCERTIFIED). `mds_id` is never sent (the database assigns it) |
| New list / edit list | `AttributeDialog.tsx` | **Table Type** select (Catalogue / Lookup); Group is saved in lower case. **Group suggestions** are every group already used by any catalogue or lookup (published or not) plus `core` and `agriculture` (`features/catalogue/groups.ts`), so a new group shows up for every list after it is saved |
| Import CSV (draft only) | `CsvImportDialog.tsx` + `features/attributes/csvImport.ts` | Bulk add or update values in the open draft. Rules in section 4 |
| Geography (`/geo-locations`) | `features/geo/components/*` | Tree and table explorer, flat unit browser (search by P-code or name), **geo unit detail drawer** and **unit dialog** with P-code, admin names and codes, lat/long and shape fields; upload/download boundaries |
| Integrations (`/integrations`) | `features/integrations/*` | **Prototype only.** Sync settings and "Sync now" are kept in the browser's `localStorage` and the sync is simulated; nothing is sent to the API or to an external system |

## 4. CSV import rules

The dialog checks the file in the browser (`planCsvImport` and `reviewCsvImport` in
`ui/overrides/src/features/attributes/csvImport.ts`) and sends the rows to the open draft with
`upsert_draft_values`, 50 rows per call.

- **Template.** "Download a template" gives the header row this list imports as it is: `code`,
  `display`, `parent_code` (hierarchical lists), `sort_order`, then the list's fields
  (`certification_status` for a catalog).
- **Every row is checked before anything is sent**, as soon as a file is picked or text pasted. The
  dialog shows how many rows are ready and lists each row with a problem by its line in the file:
  empty code, empty label (when the CSV has a label column), the same code twice in the file, more
  cells than columns, and each field against the list's schema with the same check as the entry
  dialog (`checkEntryAttributes`: required, type, allowed values, minimum and maximum, length). The
  list can be downloaded as a CSV (`line,code,problem`).
- **Only the rows with no problem are imported**; the rest are skipped, not the whole file. If the
  server refuses a batch, its rows are sent one by one, so only the refused rows are left out, each
  with the server's reason (`explainSaveError`), e.g. a code not in a referenced list.
- **After the import** the dialog shows how many entries were imported and lists every row that was
  not, with a download of that list. Importing the fixed file again updates the entries already
  imported; it does not add them twice.

- **Header row required.** Standard columns are matched ignoring case and punctuation:
  - code: `value_code`, `code`, `id` or `key` (**required**);
  - name: `display`, `label`, `name` or `title` (without such a column, the code is the label;
    with one, an empty cell is a problem);
  - parent: `parent_code`, `parent` or `parent_id`;
  - order: `sort_order`, `sort` or `order` (defaults to the row number).
- Every other column is a **field column**. `mds_id` columns are ignored (the database assigns it).
- **List that already has fields** (its schema declares at least one field besides
  `certification_status`): the field columns must be **exactly** the schema's fields, spelled the
  same. A column not in the schema, or a schema field missing from the CSV, stops the import with a
  message naming them. `certification_status` may be left out.
- **Fresh list without fields**: the CSV's columns become its fields. Each header is turned into a
  field key (`Trade Name` → `trade_name`, the header kept as the title) and the type is guessed from
  the values: whole numbers → integer (but `0012` stays text), decimals → number, `true`/`false` →
  boolean, anything else → text. The schema is saved into the draft first, then the rows are
  imported. A catalog also gets `certification_status`.
- **Catalogs:** a row without a certification status is `UNCERTIFIED`. Any letter case is accepted
  (`certified` → `CERTIFIED`).
- Integer, number and boolean fields are converted using the schema (`true`/`yes`/`1` and
  `false`/`no`/`0`, any case). A cell that is not of the field's type is reported, not saved.
- **Imported fields replace the entry's fields.** Always import the full set of fields.
- Every imported row is `ACTIVE`. Blank lines are skipped.
- One row per line: a cell cannot contain a line break.
- Both `"` and `'` are quote characters, and only the one that opened a quote closes it, so
  `"farmer's choice"` is one cell. A lone apostrophe in an unquoted cell (`farmer's`) still opens
  a quote: the row then has the wrong number of cells and is reported. Put such cells in double
  quotes (spreadsheet programs do when the cell has a comma).

## 5. How the UI calls the API

The browser never calls the API directly. It POSTs to the UI's own server route
`/api/catalogue/<op>`, which adds the user's auth headers and forwards to the API's
`POST /catalogue/<op>` (request envelope: `request_header` + `request_body.request_payload`).
Boundary downloads use `GET /api/catalogue-boundary`, which calls `/catalogue/get_geo_boundary`.

| UI action | `<op>` | Extension behaviour in the API |
|---|---|---|
| Load All Catalogs, All Lookups, Home | `get_lists` | Hook fills `table_type` on every list |
| Open a list | `get_list`, `get_list_versions`, `get_list_values`, `get_list_value`, `get_list_diff` | `get_list` returns `table_type`. Hook passes arguments through unchanged |
| Create a list | `create_list` (with `table_type`) | Hook validates and stores `table_type` (default by code) |
| Edit list settings or schema | `update_list` | Hook stores `table_type` only when sent; Group-only edits leave it alone |
| Start / submit / approve / reject / discard a draft | `create_list_draft`, `submit_draft`, `approve_draft`, `reject_draft`, `discard_draft` | Approve and reject run as the "checker" identity in standalone mode |
| Add, edit, CSV import of values | `upsert_draft_values` | Hook's validation ignores undeclared `mds_id` / `certification_status` and null optional fields |
| Retire values | `retire_draft_values` | — |
| Geography explorer and browser | `get_geo_versions`, `get_geo_levels`, `get_geo_units` | Units include `attributes` |
| Add or edit a geo unit (draft) | `upsert_draft_units` | Hook saves `attributes` when sent (sending `null` clears them) |
| Retire geo units | `retire_draft_units` | — |
| Geo draft lifecycle | `create_geo_draft`, `submit_geo_draft`, `approve_geo_draft`, `reject_geo_draft`, `discard_geo_draft` | New geo drafts copy unit `attributes` from the base version |
| Activity page | `get_changes`, `get_releases` | — |
| Login / user / permissions | UI routes `/api/login`, `/api/me`, `/api/permissions` | With `MDS_STANDALONE_AUTH=true` these answer locally instead of calling the IAM |

## 6. What the API hook changes

`sitecustomize.py` patches the upstream services in memory when the process starts. It logs one
line per patch. Check the API log after every image upgrade:

```
[standalone] Patched validate_value_attributes to clean optional null values
[standalone] Patched G2PCatalogueListService with independent table_type support
[standalone] Patched upsert_draft_values: create_only entries never update another entry
[standalone] Patched G2PCatalogueGeoService with attributes support
```

A line starting with `Failed to patch` means the upstream code changed and that feature is off.
The API still runs.

| Area | Change |
|---|---|
| Settings | Registers master-data `Settings` before `iam_core` is imported. Without it, `iam_core` used Redis on localhost and every logged-in call returned 500 (PR #22). Copies `MASTER_DATA_API_DB_*` env vars to `COMMON_DB_*` |
| Auth (only `MDS_STANDALONE_AUTH=true`) | `MDS_AUTH_MODE=standalone`: fixed admin principal with every permission; approve and reject run as `standalone-checker` so maker-checker works with one login; optional password via `MDS_LOGIN_PASSWORD`. `MDS_AUTH_MODE=keycloak`: verifies the Keycloak JWT and maps client roles to permissions (`MDS_ROLE_PERMISSIONS`). On the Helm servers this flag is off and the normal OpenG2P IAM is used |
| Validation | Before the JSON-schema check, drops `mds_id` and `certification_status` when the schema does not declare them, drops `null` for optional fields, and compares `certification_status` with the enum without letter case (`Certified` passes a `CERTIFIED` schema). Stored attributes are unchanged |
| Database | Adds `g2p_attributes.table_type`, `g2p_geo_version_units.attributes` and `g2p_geo_level_values.attributes` (at migration and on first use; each column is added only after the migration has created its table, so a fresh, empty database migrates in one run) and installs its own trigger `trg_g2p_coss_geo_level_value_attributes` so published geo versions carry `attributes`. **No core function or statement is replaced**: the extension only appends its statements (tested by `test_no_core_statement_is_changed_or_replaced`) |
| Schemas | `table_type` on `ListSummary`, `CreateListPayload`, `UpdateListPayload`; `attributes` on `GeoUnit`, `DraftUnitInput`; `create_only` on `DraftValueInput` |
| List service | `get_lists`, `_summary`: fill `table_type`. `create_list`: store it. `update_list`: store it only when sent; a type-only change is written directly and logged as `list.updated`. `get_list`: plain passthrough |
| New entries (G2R-814) | `upsert_draft_values` matches an entry sent without a `value_id` by its code and updates it (CSV import and API sync rely on that). An entry sent with `create_only: true` (the New entry dialog) is refused with `G2P-CAT-409` ("value_code X is already used by value Y") when its code or id is already in the draft, instead of updating that entry. The check runs on the draft read right after the list row is locked, in the same transaction, so of two concurrent creates of one code the second is refused. `value_id` keeps its default, the code. An API without the hook ignores `create_only` and upserts as before |
| Catalog certification | `_create_draft` (every new draft), `_apply_draft_meta` (schema saves), `create_list` and `update_list` (type set to catalog): a catalog's draft schema gets `certification_status` (`UNCERTIFIED` default) and its existing entries without a status become `CERTIFIED`. Lookups are left alone |
| Geo service | Unit responses include `attributes`; `upsert_draft_units` saves them; new drafts copy them from the base version |

## 7. Data and SQL

Reference data is not seeded with SQL: lists, schemas and values (Gen1 values, Ethio-Seed / MoA
fields, `INPUT_CATALOG`, `certification_status`) are in the ETH-OAN pack JSON, built from
openg2p-data `scripts/packs/eth_oan_additions/`. `table_type` and the `mds_id` / certification
triggers come with the hook. No SQL runs after the pack load, and geo units get no seeded
`attributes` (the UI can still record them by hand).

**Extension attributes on values**

- `mds_id`: a readable ID assigned by a database trigger, never typed in. The prefix depends on the
  list: `CR-` crops, `CC-` crop categories, `SE-` seed varieties, `ST-` seed types, `EZ-` zones,
  `LB-` / `LN-` / `LS-` / `LT-` livestock, and `IN-` inputs.
  The next number comes from `g2p_list_code_counters`; at every API start the hook raises each
  counter to the highest number already issued in its list, so ids loaded by a pack or SQL are never
  handed out again.
- `certification_status`: on catalogs only.
- Enrichment fields (`es_code`, `scientific_name`, `release_year`, `research_centre` and others)
  are declared in each list's schema.

**Environment differences to know**

- **Certification values.** Always `CERTIFIED`, `UNCERTIFIED` or `PROVISIONAL`, the same as
  staging. Older SQL used `Certified` / `Uncertified`; mixed data made every draft submit fail with
  `'CERTIFIED' is not one of ['Certified', 'Uncertified']`. The removed migration SQL converted old
  values, and the hook no longer lets letter case block a submit.
- **country-pack-loader.** It re-publishes the pack lists on every deploy, which drops the
  enrichment and returns those lists to the pack's original fields. Either disable the code-list
  reload (`geoSeed.load.codelists: false`) or move the enrichment into the ETH-OAN pack.
- **Staging** runs the old UI without the hook, so `table_type` cannot be saved there yet.

## 8. Tests

`tests/run.sh` runs everything in containers (`ui`, `api`, `sql`, `e2e`, or all four); nothing needs installing on the host.

| Command | What it covers | Where it runs |
|---|---|---|
| `tests/run.sh ui` | `tests/ui/*.test.ts`: catalog/lookup rule, CSV import rules, certification dropdown and badge, Data Source label, Group suggestions | `node:22-alpine` |
| `tests/run.sh api` | `tests/api/test_sitecustomize.py`: settings preload (PR #22), table_type rules and storage, Group-only edits, `get_list` passthrough, validation, geo attributes, standalone checker identity, both hook copies identical | the official `openg2p/master-data-api` image (override with `API_IMAGE=…`) |
| `tests/run.sh sql` | `tests/sql/test_hook_triggers.sh`: installs the hook's `mds_id` and certification triggers on a throwaway copy of the local database and checks them (JSON-null save, new value, next version, catalogue vs lookup) | `postgres:16`; source DB from `SRC_CONTAINER` (default `coss-postgres`) or `SRC_DUMP` |
| `tests/run.sh e2e` | The real API with the hook on that throwaway copy (`tests/e2e/catalog_rules_e2e.py`): certification on new and switched catalogs, UNCERTIFIED for UI entries and CERTIFIED for synced ones, schema saves keep the field, strict catalogs still publish, Group never changes the type, a type-only change takes effect | `postgres:16` + the API image |

GitHub runs `ui` and `api` on every push and pull request (`.github/workflows/checks.yml`).

Run `ui` and `api` before every merge that touches `ui/overrides/` or `sitecustomize.py`, and `api`
again after changing the API image tag. Run `sql` and `e2e` after changing the triggers in `sitecustomize.py`.

## 9. Known limitations

- The hook patches upstream internals by name. An upstream refactor can switch a feature off.
  Watch the start-up log lines (section 6) and run `tests/run.sh api` against the new image.
- CSV import: no multi-line cells, a lone apostrophe in an unquoted cell breaks a row (it is reported), and the import replaces each
  value's attributes.
- Integrations is a UI prototype with no backend.
- Fixed: the `mds_id` trigger used to turn an entry saved with no fields (`attributes` = JSON
  `null`) into an array (`[null, {"mds_id": "AS-1"}]`). The API then failed on the whole list
  (`Input should be a valid dictionary`, `'list' object has no attribute 'items'`). The hook installs
  the fixed trigger at API start. Rows broken earlier were repaired by the removed migration SQL; if a
  database still has any (`SELECT count(*) FROM g2p_list_version_values WHERE jsonb_typeof(attributes) = 'array'`),
  run its section 2b once (`git show 446bba2:data/migrate_coss_extensions_to_eth.sql`).
- The geo name fallback picks one row when a region has two units with the same name (for example
  "Sululta"). It prefers the one under the right zone, then the lowest P-code.
