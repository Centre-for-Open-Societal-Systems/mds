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

The reference data comes from the official OpenG2P **ETH country pack** (geography, core code
lists, `agriculture` theme). This extension does not create its own copies of those lists: it
extends the ETH lists in place with `data/migrate_coss_extensions_to_eth.sql`. It also adds one
list the pack does not have (`INPUT_CATALOG`, from `data/seed_input_catalog.sql`).

**Catalogs** (`table_type = 'catalog'`, carry `certification_status`):

| Dataset Code | Display Title | Source |
|---|---|---|
| `CROP_COMMODITY` | Crop Commodity | ETH pack + Ethio-Seed / MoA enrichment (129 `es_code`s) |
| `SEED_VARIETY` | Seed Variety | ETH pack + Ethio-Seed category, release date, source, inspection defaults |
| `LIVESTOCK_BREED` | Livestock Breed | ETH pack + MoA National Livestock Standard / ET-LITS |
| `INPUT_CATALOG` | Agricultural Inputs Catalog | `seed_input_catalog.sql` (COSS-only) |

**Lookups** (`table_type = 'lookup'`): every other list. Those the extension enriches are
`CROP_CATEGORY`, `AGRO_ECOLOGICAL_ZONE`, `SEED_TYPE` (national demand summary and trend),
`LIVESTOCK_SPECIES` (census totals 2011–2022), `LIVESTOCK_BREED_NAME`,
`LIVESTOCK_BODY_CONDITION` and `LIVESTOCK_PRODUCTION_TYPE`.

**Geography** is not a list. Regions, zones and woredas live in the native geography tables
(`g2p_geo_version_units`, `g2p_geo_level_values`) and are shown under **Geography**.

> Older databases may still hold the earlier client-script lists (`CROP_CATALOG`, `SEED_CATALOG`,
> `LIVESTOCK_CATALOG`, `ADMIN_*_CATALOG`, …). Remove them with `data/cleanup_coss_local_catalogs.sql`.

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
1. Load the ETH country pack with the official loader (`mds-upstream/docker/db-seed/load_geo_pack.py`, `--pack .../packs/ETH --load geo,codelists --domains agriculture`).
2. Apply the extensions. Both files are idempotent and safe to re-run:

```bash
docker exec -i mds-standalone-postgres psql -v ON_ERROR_STOP=1 -U postgres -d master_data < data/seed_input_catalog.sql
docker exec -i mds-standalone-postgres psql -v ON_ERROR_STOP=1 -U postgres -d master_data < data/migrate_coss_extensions_to_eth.sql
```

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
Load the ETH pack, then apply `data/seed_input_catalog.sql` and `data/migrate_coss_extensions_to_eth.sql` as in Quick Start step 5.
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
- **New values**: add entries to `values` (`value_id`, `value_code`, `value_display`, `sort_order`, `attributes`). Never change a published code; Gen1 codes are kept as they are.
- **A new list**: a new JSON file in `domains/agriculture/` (or `codelists/`) with a unique `attribute_id`. A catalogue (rather than a lookup) also needs its code in `_DEFAULT_CATALOG_CODES` in `sitecustomize.py`, and a prefix in `g2p_mds_prefix_for_list` for readable `mds_id`s.
- Run `python3 scripts/packs/validate_pack.py packs/ETH-OAN`, open a PR to openg2p-data `develop`. Its build publishes the seed image; the next seed run (`04-seed-catalogs.yml`) opens a DRAFT for every changed list, approved in the UI (maker-checker).
- Database structure (columns, triggers) is code, not seed data: it lives in the API hook (`sitecustomize.py`), installed with the API's migration.
- `data/seed_input_catalog.sql` and `data/migrate_coss_extensions_to_eth.sql` are legacy: their content is in ETH-OAN now, and the deploy no longer runs them.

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
