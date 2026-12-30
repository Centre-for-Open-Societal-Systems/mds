# OpenG2P Master Data Service (MDS) — Custom Extension

This repository contains the **Master Data Service (MDS) Custom Extension** for OpenG2P. It is built as a non-invasive extension overlay on top of the upstream [OpenG2P Master Data Service](https://github.com/OpenG2P/master-data-service), enabling custom business entities, classification hierarchies, certification statuses, and specialized UI workflows without modifying upstream core code.

---

## Architecture & Customization Highlights

- **UI Component Overlay (`ui/overrides/`)**: Custom Next.js components replace default upstream views at build time via `docker/ui.Dockerfile`.
- **Catalog vs. Lookup Differentiation (`sitecustomize.py`)**: Adds `table_type` support (`catalog` vs `lookup`) directly to `master-data-api` via runtime Python hooks.
- **Certification Lifecycle**: Adds `certification_status` (`CERTIFIED` / `UNCERTIFIED` / `PROVISIONAL`) to the 4 master catalogs. Existing baseline data defaults to `CERTIFIED`; new entries default to `UNCERTIFIED`.
- **Clean Navigation**:
  - Dedicated views for **All Catalogs** and **All Lookups** (classified by `table_type`).
  - Breadcrumb back-navigation preserving active filters (`/datasets?type=catalog` vs `/datasets?type=lookup`).
  - Top-only pagination controls (bottom pagination removed).
  - Expanded entry drawer with bottom-only **Edit catalog** modal trigger.
  - Dynamically wrapped schema columns with text clamping.

**How it all works** (UI features by screen, UI → API calls, what the API hook patches, the SQL, CSV import rules): see [docs/EXTENSION.md](docs/EXTENSION.md).

**Tests**: `tests/run.sh` (UI logic, API hook in the official API image, and an extension SQL re-run check). Details in [docs/EXTENSION.md §8](docs/EXTENSION.md#8-tests).

---

## Catalogs & Lookups

The reference data comes from the **ETH-OAN country pack** (Centre-for-Open-Societal-Systems/openg2p-data,
`packs/ETH-OAN`: geography, core code lists, `agriculture` theme), loaded by the official pack loader.
The pack JSON already holds the COSS additions: Gen1 values (under Gen2's codes where Gen2 has them;
openg2p-data `crosswalk.csv` maps Gen1 to Gen2 for the migration), the Ethio-Seed / MoA fields and
`INPUT_CATALOG`. No SQL seeds or changes list data.

**Catalogs** (`table_type = 'catalog'`, carry `certification_status`):

| Dataset Code | Display Title | Source |
|---|---|---|
| `CROP_COMMODITY` | Crop Commodity | ETH pack + Ethio-Seed / MoA enrichment (129 `es_code`s) |
| `SEED_VARIETY` | Seed Variety | ETH pack + Ethio-Seed category, release date, source, inspection defaults |
| `LIVESTOCK_BREED` | Livestock Breed | ETH pack + MoA National Livestock Standard / ET-LITS |
| `INPUT_CATALOG` | Agricultural Inputs Catalog | ETH-OAN `input_catalog.json` (COSS-only) |

**Lookups** (`table_type = 'lookup'`): every other list. Those the extension enriches are
`CROP_CATEGORY`, `AGRO_ECOLOGICAL_ZONE`, `SEED_TYPE` (national demand summary and trend),
`LIVESTOCK_SPECIES` (census totals 2011–2022), `LIVESTOCK_BREED_NAME`,
`LIVESTOCK_BODY_CONDITION` and `LIVESTOCK_PRODUCTION_TYPE`.

**Geography** is not a list. Regions, zones and woredas live in the native geography tables
(`g2p_geo_version_units`, `g2p_geo_level_values`) and are shown under **Geography**.

---

## Quick Start: Local Development Setup

Follow these steps to run the complete MDS extension on a local workstation.

### 1. Prerequisites
- **Git**
- **Docker Engine** 24.0+ & **Docker Compose** v2.20+
- **Python 3.10+** (optional, for running migration scripts outside containers)

### 2. Clone the Repository
```bash
git clone <YOUR_REPOSITORY_URL> coss-mds
cd coss-mds
```

### 3. Environment Configuration
Copy the template `.env.example` file to `.env`:
```bash
cp .env.example .env
```
*(Default values in `.env.example` are pre-configured for immediate local execution).*

### 4. Build and Start the Containers
Run Docker Compose to build the custom UI overlay and launch all services:
```bash
docker compose up -d --build
```
This starts:
- **`coss-mds-ui`** on port `3005` (Next.js with custom overlay)
- **`coss-mds-api`** on port `8044` (FastAPI with `sitecustomize.py` hook)
- **`coss-postgres`** on port `5434` (Database `master_data`)
- **`coss-redis`** on port `6387` (Session cache)
- **`coss-minio`** on port `9010` / `9011` (Boundary S3 store)

Verify containers are running:
```bash
docker compose ps
```

### 5. Seed Database & Apply the COSS Extensions
1. Start the API once, so its migration (with the hook) creates the tables, the extension columns and
   the `mds_id` / certification triggers.
2. Load the ETH-OAN country pack with the official loader (`mds-upstream/docker/db-seed/load_geo_pack.py`,
   `--pack <openg2p-data>/packs/ETH-OAN --load geo,codelists --domains agriculture`). Nothing else:
   no SQL runs after it. Geo units carry no extra attributes from seeding; the UI can still record
   them by hand.

### 6. Access the Application
Open your browser:
- **Catalogs Explorer**: [http://localhost:3005/en/datasets](http://localhost:3005/en/datasets)
- **API Swagger Documentation**: [http://localhost:8044/docs](http://localhost:8044/docs)
- **MinIO Console**: [http://localhost:9011](http://localhost:9011) (`minioadmin` / `minioadmin`)

---

## Production Server Deployment Guide

Follow these steps when deploying the MDS extension to a production or staging Linux server (Ubuntu/Debian, RedHat, etc.).

### 1. Server Prerequisites
- Clean Linux Server (Ubuntu 22.04 LTS or newer recommended)
- Minimum 4 GB RAM, 2 CPU cores, 20 GB SSD
- Ports allowed in firewall / security groups:
  - `80` / `443` (Public Ingress for Web & API)
  - `22` (SSH management)
  - Database ports (`5434`, `9010`) should remain private / blocked from external traffic.

Install Docker and Compose on the server if not present:
```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
# Log out and log back in for group changes to take effect
```

### 2. Clone Repository onto the Server
```bash
git clone <YOUR_REPOSITORY_URL> /opt/coss-mds
cd /opt/coss-mds
```

### 3. Production Environment Configuration (`.env`)
Create a production `.env` file with secure secrets and your server's domain names:

```ini
# --- PostgreSQL Settings ---
POSTGRES_USER=coss_admin
POSTGRES_PASSWORD=GENERATE_STRONG_SECRET_PASSWORD_HERE
POSTGRES_DB=master_data
POSTGRES_PORT=5434

# --- Master Data Core API Settings ---
MASTER_DATA_API_PORT=8044
MASTER_DATA_API_AUTH_ENABLED=true
MASTER_DATA_API_DB_USER=coss_admin
MASTER_DATA_API_DB_PASSWORD=GENERATE_STRONG_SECRET_PASSWORD_HERE
MASTER_DATA_API_DB_HOST=coss-postgres
MASTER_DATA_API_DB_PORT=5432
MASTER_DATA_API_DB_NAME=master_data

# --- Master Data UI Settings ---
MDS_UI_PORT=3005
COOKIE_DOMAIN=yourdomain.com
BACKEND_URL=http://mds-api:8000

# --- MinIO Object Storage ---
MINIO_ROOT_USER=minioadmin
MINIO_ROOT_PASSWORD=GENERATE_STRONG_MINIO_SECRET_HERE
MINIO_API_PORT=9010
MINIO_CONSOLE_PORT=9011
```

### 4. Build and Start Services
```bash
docker compose up -d --build
```

### 5. Run Database Migration & Catalog Seeding
Load the ETH-OAN pack as in Quick Start step 5; no SQL runs after it.
For Kubernetes deployments, see `deploy/ansible/files/catalog-scripts/README.md`.

### 6. Reverse Proxy & SSL Configuration (Nginx Example)
In production, place Nginx or Caddy in front of the application to provide HTTPS/SSL termination.

Sample Nginx server block (`/etc/nginx/sites-available/mds.conf`):
```nginx
# Master Data UI
server {
    server_name mds.yourdomain.com;

    location / {
        proxy_pass http://127.0.0.1:3005;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }
}

# Master Data API
server {
    server_name mds-api.yourdomain.com;

    location / {
        proxy_pass http://127.0.0.1:8044;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Enable SSL using Let's Encrypt Certbot:
```bash
sudo certbot --nginx -d mds.yourdomain.com -d mds-api.yourdomain.com
```

---

## Extension Structure & Maintenance

### Adding or Modifying UI Components
All customized UI code lives in `ui/overrides/`:
- **Modifying styles or layouts**: Edit files under `ui/overrides/src/components/`.
- **Modifying catalog tables, views, or modals**: Edit files under `ui/overrides/src/features/attributes/components/`.
- **Rebuilding the UI container after changes**:
  ```bash
  docker compose up -d --build mds-ui
  ```

### Adding New Catalogs or Lookups
Reference data is seeded **only from the country pack JSON**, never with SQL. The pack is
`Centre-for-Open-Societal-Systems/openg2p-data`, `packs/ETH-OAN/` (`codelists/*.json`, `domains/agriculture/*.json`).
- **New field (column) on an existing list**: add it to the list's `attribute_schema.properties` (JSON Schema; `x-list-ref` for a code of another list) and the value to each entry's `attributes`, in that list's JSON file.
- **New values**: add entries to `values` (`value_id`, `value_code`, `value_display`, `sort_order`, `attributes`). Never change or remove a published code: registries and stored records use them. A Gen1 value that Gen2 already has keeps Gen2's code (map it in `crosswalk.csv`); add it to the list the Gen2 field reads.
- **A new list**: a new JSON file in `domains/agriculture/` (or `codelists/`) with a unique `attribute_id`. A catalogue (rather than a lookup) also needs its code in `_DEFAULT_CATALOG_CODES` in `sitecustomize.py`, and a prefix in `g2p_mds_prefix_for_list` for readable `mds_id`s.
- Run `python3 scripts/packs/validate_pack.py packs/ETH-OAN`, open a PR to openg2p-data `develop`. Its build publishes the seed image; the next seed run (`04-seed-catalogs.yml`) opens a DRAFT for every changed list, approved in the UI (maker-checker).
- Database structure (columns, triggers) is code, not seed data: it lives in the API hook (`sitecustomize.py`), installed with the API's migration.
- The old data SQL (`seed_input_catalog.sql`, `migrate_coss_extensions_to_eth.sql`) is removed: its content is in ETH-OAN and the hook.

### Geography Boundaries (MinIO & GeoJSON)
Under **Geography → Boundaries**:
- **Upload GeoJSON** is only shown when viewing an editable **Draft** version. Published versions are immutable.
- **Download** only appears when a level has a GeoJSON object stored in MinIO (bucket `openg2p-geo`, e.g., `geo/ETH/v1/country.geojson`) and registered in `g2p_geo_versions.boundary_objects` / `boundary_checksums`. Levels with `No boundary` do not show a Download button.
- Source GeoJSON files for Ethiopia (`country.geojson`, `region.geojson`, `zone.geojson`, `woreda.geojson`) are located in `../openg2p-data/packs/ETH/boundaries/`. To populate them, either upload each file through the UI in Draft mode and publish, or seed them into MinIO (`http://minio:9000` / `localhost:9010`) and update `g2p_geo_versions`.

---

## Troubleshooting

- **Checking Container Logs**:
  ```bash
  docker logs -f coss-mds-ui
  docker logs -f coss-mds-api
  ```
- **Restarting a Single Service**:
  ```bash
  docker compose restart mds-ui
  ```
- **Resetting Database to Clean State**:
  ```bash
  docker compose down -v
  docker compose up -d
  # then reload the ETH pack and re-apply the SQL files (Quick Start step 5)
  ```

## Branches, environments and promotion

| Branch | Purpose | Deploys to |
| --- | --- | --- |
| `develop` | Integration branch. Every change is a pull request into `develop`. | New Dev |
| `staging` | What runs on staging. Changes only through a promotion pull request. | staging |
| `main` | Released code; release tags are cut here. | (release) |
| `develop_agristack` | Our Master Data on OpenG2P release 1.2.0 for the Open Agri Stack server. | Nothing. It only pushes images; oan-helm pins and installs them |

1. Branch from `develop` (`feat/...`, `fix/...`, `ci/...`, `docs/...`) and open the pull request against `develop`. Merge once the checks are green and the change is reviewed.
2. The merge builds and delivers to New Dev automatically.
3. **Promotion:** a maintainer opens one pull request `develop` → `staging` and merges it with a merge commit (no squash or rebase, so `staging` keeps the commits New Dev ran). The push to `staging` builds and delivers to staging. (This job also polls for new commits every 5 minutes and re-runs every 6 hours to renew the ECR pull secret.)
4. Never commit to `staging` directly. A fix goes into `develop` first and is promoted.
5. Release: pull request `staging` → `main` after staging sign-off, then tag.

Requested protection for `develop` and `staging` (set by an organisation admin): pull request required, checks green, no force push, no deletion. The default branch should be `develop`.

**This repository**

- Jenkins job: MDS » mds
- `develop`: builds and deploys to the MDS server namespace `develop` (mds-dev); the images are also pushed as `openg2p/mds/<name>:<commit>` for oan-helm
- `staging`: builds and deploys to namespace `staging` (mds-staging)
- `develop_agristack`: builds the API and UI images on the upstream release written in the `Jenkinsfile` (build parameters are ignored) and pushes them as `openg2p/mds/<name>:<commit>`; no deployment
- Versions: `mds/<name>:<env>-<commit>-b<build>` plus `openg2p/mds/<name>:<12-character commit>` (oan-helm pins by digest)

### Promote button

Instead of merging the promotion pull request, run **Promote branch** in Actions with its number. It takes only an open
pull request of this repository from `develop` to `staging` or from `staging` to `main`, wants the latest run of every
workflow on its last commit to be green, and then moves the target branch to exactly that commit, without a merge
commit. It never forces.

- It refuses when the target branch has commits that the source branch lacks, and names them. A pull request merged with
  a merge commit leaves such a commit: bring the target branch back into the source branch first.
- It refuses when the commit has no check at all.
- The move starts no GitHub workflow that runs on a push.
- A promotion that GitHub refuses because it changes a workflow file has to be pushed by hand.
- GitHub shows the button only when `promote.yml` is on the default branch.
