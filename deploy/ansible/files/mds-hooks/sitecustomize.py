"""Auth hooks for the official openg2p/master-data-api image.

Python imports ``sitecustomize`` automatically at start-up when its folder is on
PYTHONPATH. The API pod mounts this file at /opt/mds-hooks and sets
PYTHONPATH=/opt/mds-hooks, so the image and its start command stay untouched
and the built-in DB migration still runs.

iam-core always validates a Keycloak JWT and resolves permissions through the
IAM staff-portal API, whatever MASTER_DATA_API_AUTH_ENABLED says. There is no
staff-portal here, so these hooks replace both steps. MDS_AUTH_MODE picks how:

``keycloak``
    The access token must be a Keycloak JWT for MDS_KEYCLOAK_CLIENT_ID (azp),
    signed by a key from MDS_KEYCLOAK_JWKS_URL and issued by
    MDS_KEYCLOAK_ISSUER. The principal is the real user (``sub``), so the API's
    own maker != checker rule applies between people. The client roles in the
    token (resource_access[<client>].roles) become permissions through
    MDS_ROLE_PERMISSIONS (JSON: role -> [permission, ...]).

``standalone`` (default)
    Every request that needs auth gets a fixed admin principal holding every
    master-data permission. Approve and reject calls run as a second identity
    (the "checker"), so the draft -> submit -> approve flow works from the
    single login. When MDS_LOGIN_PASSWORD is set, a request only gets the admin
    principal if it carries the session token the mock IAM issues after a
    correct username and password (same derivation as mock_iam.js); anything
    else is 401.
"""

import hashlib
import hmac
import json
import os
import sys
from typing import Any, Dict, Optional

# Propagate MASTER_DATA_API_DB_* to COMMON_DB_* so openg2p_fastapi_common uses the correct DB host
for k, v in list(os.environ.items()):
    if k.startswith("MASTER_DATA_API_DB_"):
        common_k = "COMMON_" + k[len("MASTER_DATA_API_"):]
        os.environ.setdefault(common_k, v)

# Register the master-data Settings (MASTER_DATA_API_* prefix) before anything
# below imports iam_core. iam_core modules capture Settings.get_config(strict=False)
# at import time; without this they build their own COMMON_* instance, so for
# example the refresh-token store connects to redis on localhost and every
# authenticated request fails with 500. Same order as openg2p_gen2_master_data.main.
try:
    from openg2p_gen2_master_data.config import Settings as _MdsSettings

    _MdsSettings.get_config()
except Exception as exc:
    print(f"[sitecustomize] master-data Settings preload failed: {exc!r}", file=sys.stderr)

_ALL_PERMISSIONS = {
    "referenceData:create",
    "referenceData:edit",
    "referenceData:delete",
    "referenceData:publish",
    "geo:create",
    "geo:edit",
    "geo:delete",
    "geo:publish",
}


def _session_token():
    password = os.environ.get("MDS_LOGIN_PASSWORD", "")
    if not password:
        return None
    user = os.environ.get("MDS_LOGIN_USERNAME", "admin")
    return hashlib.sha256(f"mds-standalone-session:{user}:{password}".encode()).hexdigest()


def _role_permissions():
    raw = os.environ.get("MDS_ROLE_PERMISSIONS", "")
    if not raw:
        return {"MASTER_DATA_ADMIN": set(_ALL_PERMISSIONS)}
    return {role: set(perms or []) for role, perms in json.loads(raw).items()}


def _install_keycloak():
    import asyncio

    import jwt
    from iam_core.schemas import AuthPrincipal
    from iam_core.schemas.logged_in_user import LoggedInUserResponse
    from iam_core.user_auth.helpers.token_helper import access_token_and_id_token_from_request
    from iam_core.user_auth.middleware import resolve_permissions, validate_and_refresh
    from openg2p_fastapi_common.errors.http_exceptions import UnauthorizedError

    issuer = os.environ["MDS_KEYCLOAK_ISSUER"].rstrip("/")
    jwks_url = os.environ["MDS_KEYCLOAK_JWKS_URL"]
    client_id = os.environ.get("MDS_KEYCLOAK_CLIENT_ID", "master-data")
    # iam-core reads the user's roles from client_roles[<its keycloak_client_id>].
    roles_key = os.environ.get("MASTER_DATA_API_KEYCLOAK_CLIENT_ID", client_id)
    role_permissions = _role_permissions()
    jwks = jwt.PyJWKClient(jwks_url, cache_keys=True, lifespan=600, timeout=10)

    def _verify(token):
        key = jwks.get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            key.key,
            algorithms=["RS256"],
            issuer=issuer,
            options={"verify_aud": False, "require": ["exp", "iat", "sub"]},
            leeway=30,
        )
        if claims.get("azp") != client_id:
            raise jwt.InvalidTokenError(f"token was issued to {claims.get('azp')!r}, not {client_id!r}")
        return claims

    async def _authenticate(self, request):
        token, _ = access_token_and_id_token_from_request(request)
        if not token:
            raise UnauthorizedError()
        try:
            claims = await asyncio.to_thread(_verify, token)
        except Exception as exc:
            print(f"[keycloak] token rejected: {exc!r}", file=sys.stderr)
            raise UnauthorizedError() from None
        roles = sorted((claims.get("resource_access") or {}).get(client_id, {}).get("roles") or [])
        return (
            AuthPrincipal(
                credentials=token,
                name=claims.get("name") or claims.get("preferred_username"),
                sub=claims["sub"],
                aud=claims.get("aud"),
                client_roles={roles_key: roles},
                preferred_username=claims.get("preferred_username"),
                email=claims.get("email"),
                email_verified=claims.get("email_verified"),
                given_name=claims.get("given_name"),
                family_name=claims.get("family_name"),
            ),
            None,
        )

    async def _logged_in_user(principal, auth_service=None):
        extra = principal.model_extra or {}
        return LoggedInUserResponse(
            sub=principal.sub,
            name=principal.name,
            preferred_username=extra.get("preferred_username"),
            given_name=extra.get("given_name"),
            family_name=extra.get("family_name"),
            email=extra.get("email"),
            email_verified=extra.get("email_verified"),
        )

    async def _permissions(self, role_mnemonics):
        granted = set()
        for role in role_mnemonics or []:
            granted |= role_permissions.get(role, set())
        return granted

    validate_and_refresh.ValidateAndRefreshTokenMiddleware._authenticate_with_refresh = _authenticate
    validate_and_refresh.build_logged_in_user = _logged_in_user
    resolve_permissions.ResolvePermissionMiddleware._fetch_permissions_for_roles = _permissions
    print(
        f"[keycloak] iam-core auth via Keycloak active (issuer {issuer}, client {client_id}, "
        f"roles {sorted(role_permissions)})",
        file=sys.stderr,
    )


def _install_standalone():
    from iam_core.schemas import AuthPrincipal
    from iam_core.schemas.logged_in_user import LoggedInUserResponse
    from iam_core.user_auth.helpers.token_helper import access_token_and_id_token_from_request
    from iam_core.user_auth.middleware import resolve_permissions, validate_and_refresh
    from openg2p_fastapi_common.errors.http_exceptions import UnauthorizedError

    session_token = _session_token()
    client_id = os.environ.get("MASTER_DATA_API_KEYCLOAK_CLIENT_ID", "master-data")
    checker_path_markers = ("approve", "reject")

    def _principal(request):
        checker = any(m in request.url.path.lower() for m in checker_path_markers)
        sub = "standalone-checker" if checker else "standalone-admin"
        return AuthPrincipal(
            credentials="standalone",
            name="Standalone Checker" if checker else "Standalone Admin",
            sub=sub,
            preferred_username=sub,
            client_roles={client_id: ["MASTER_DATA_ADMIN"]},
        )

    async def _authenticate(self, request):
        if session_token is not None:
            token, _ = access_token_and_id_token_from_request(request)
            if not token or not hmac.compare_digest(token, session_token):
                raise UnauthorizedError()
        return _principal(request), None

    async def _logged_in_user(principal, auth_service=None):
        return LoggedInUserResponse(
            sub=principal.sub,
            name=principal.name,
            preferred_username=principal.sub,
            email=f"{principal.sub}@mds.local",
            email_verified=True,
        )

    async def _permissions(self, role_mnemonics):
        return set(_ALL_PERMISSIONS)

    validate_and_refresh.ValidateAndRefreshTokenMiddleware._authenticate_with_refresh = _authenticate
    validate_and_refresh.build_logged_in_user = _logged_in_user
    resolve_permissions.ResolvePermissionMiddleware._fetch_permissions_for_roles = _permissions
    print(
        "[standalone] iam-core auth bypass active (admin principal injected"
        + (", login token required)" if session_token else ", no login)"),
        file=sys.stderr,
    )


if os.environ.get("MDS_STANDALONE_AUTH", "").lower() == "true":
    _mode = os.environ.get("MDS_AUTH_MODE", "standalone").strip().lower()
    try:
        if _mode == "keycloak":
            _install_keycloak()
        else:
            _install_standalone()
    except Exception as exc:  # never block start-up; the API then simply enforces auth
        print(f"[{_mode}] auth hooks NOT applied: {exc!r}", file=sys.stderr)

# Patch catalogue_common.validate_value_attributes to strip optional null values and
# undeclared extension attributes (mds_id, certification_status) before schema check,
# and to compare certification_status without letter case
try:
    import openg2p_gen2_master_data.services.catalogue_common as cc
    _orig_validate = cc.validate_value_attributes

    def _clean_and_validate(schema, value_code, attributes):
        if attributes:
            props = (schema or {}).get("properties") or {}
            required = set((schema or {}).get("required") or [])
            cleaned = {}
            for k, v in attributes.items():
                # mds_id and certification_status are extension fields: when a list uses
                # a strict upstream schema (additionalProperties: false) without declaring
                # them, skip them during validation while preserving stored attributes.
                if k in ("mds_id", "certification_status") and k not in props:
                    continue
                if v is None:
                    prop = props.get(k, {})
                    p_type = prop.get("type")
                    if p_type == "null" or (isinstance(p_type, list) and "null" in p_type) or k in required:
                        cleaned[k] = v
                else:
                    cleaned[k] = v
            # certification_status is compared without letter case: data written as
            # "Certified" must not block a draft whose schema says "CERTIFIED" (or the reverse).
            cert = cleaned.get("certification_status")
            enum = (props.get("certification_status") or {}).get("enum")
            if isinstance(cert, str) and isinstance(enum, list) and cert not in enum:
                match = next((e for e in enum if isinstance(e, str) and e.lower() == cert.lower()), None)
                if match is not None:
                    cleaned["certification_status"] = match
            attributes = cleaned
        return _orig_validate(schema, value_code, attributes)

    cc.validate_value_attributes = _clean_and_validate
    # The list service imported the function by name (services/__init__ loads it
    # before this patch runs), so replace its reference too.
    import openg2p_gen2_master_data.services.g2p_catalogue_list_service as _ls
    _ls.validate_value_attributes = _clean_and_validate
    print("[standalone] Patched validate_value_attributes to clean optional null values", file=sys.stderr)
except Exception as exc:
    print(f"[standalone] Failed to patch validate_value_attributes: {exc!r}", file=sys.stderr)


# ---------------------------------------------------------------------------
# Extension helpers: DB DDL + table_type + geolocation unit attributes
# ---------------------------------------------------------------------------
_DEFAULT_CATALOG_CODES = {
    "CROP_COMMODITY",
    "SEED_VARIETY",
    "LIVESTOCK_BREED",
    "INPUT_CATALOG",
}
_EXT_DDL_DONE = False

# Geo unit attributes reach the materialised g2p_geo_level_values through our own trigger.
# The core function g2p_catalogue_materialise_geo() is never replaced (the API's migration keeps
# its own definition). One statement per entry: asyncpg runs them one at a time.
_EXT_GEO_ATTR_TRIGGER_SQL = [
    """
CREATE OR REPLACE FUNCTION g2p_coss_geo_level_value_attributes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.attributes IS NULL THEN
    SELECT u.attributes INTO NEW.attributes
      FROM g2p_geo_version_units u
     WHERE u.version_no = g2p_catalogue_current_geo_version() AND u.unit_id = NEW.level_value_id;
  END IF;
  RETURN NEW;
END $$
""",
    "DROP TRIGGER IF EXISTS trg_g2p_coss_geo_level_value_attributes ON g2p_geo_level_values",
    """CREATE TRIGGER trg_g2p_coss_geo_level_value_attributes
    BEFORE INSERT ON g2p_geo_level_values
    FOR EACH ROW EXECUTE FUNCTION g2p_coss_geo_level_value_attributes()""",
]

# Structure the list values need, installed with the API's migration (before any seed job runs),
# so seed data itself stays in the country pack JSON (openg2p-data packs/ETH-OAN) and no data SQL is
# needed (these replace the removed data/migrate_coss_extensions_to_eth.sql sections 2 and 11).
#  - mds_id: every list value gets a stable id "<prefix>-<n>" (kept across versions, never reused).
#  - certification_status: a value inserted into a catalogue without one (pack loader, API sync)
#    is CERTIFIED; values added in the UI send their own status (new ones default to UNCERTIFIED).
_EXT_LIST_VALUE_TRIGGER_SQL = [
    """
CREATE TABLE IF NOT EXISTS g2p_list_code_counters (
    list_id TEXT PRIMARY KEY,
    prefix TEXT NOT NULL,
    last_seq INTEGER NOT NULL DEFAULT 0
)""",
    """
CREATE OR REPLACE FUNCTION g2p_mds_prefix_for_list(p_list_id text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
    RETURN CASE UPPER(p_list_id)
        WHEN 'CROP_COMMODITY' THEN 'CR'
        WHEN 'CROP_CATEGORY' THEN 'CC'
        WHEN 'AGRO_ECOLOGICAL_ZONE' THEN 'EZ'
        WHEN 'SEED_VARIETY' THEN 'SE'
        WHEN 'SEED_TYPE' THEN 'ST'
        WHEN 'LIVESTOCK_BREED' THEN 'LB'
        WHEN 'LIVESTOCK_BREED_NAME' THEN 'LN'
        WHEN 'LIVESTOCK_SPECIES' THEN 'LS'
        WHEN 'LIVESTOCK_TYPE' THEN 'LT'
        WHEN 'INPUT_CATALOG' THEN 'IN'
        ELSE COALESCE(NULLIF(UPPER(LEFT(REGEXP_REPLACE(p_list_id, '[^A-Za-z0-9]', '', 'g'), 2)), ''), 'ID')
    END;
END $$""",
    """
CREATE OR REPLACE FUNCTION g2p_auto_generate_mds_id() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_existing text;
    v_prefix   text;
    v_seq      integer;
BEGIN
    -- attributes may be SQL NULL or JSON null: never concatenate onto a non-object
    -- ('null'::jsonb || '{..}' is an array, which the API cannot read).
    IF TG_OP = 'UPDATE' AND jsonb_typeof(OLD.attributes) = 'object' AND COALESCE(OLD.attributes->>'mds_id', '') <> '' THEN
        NEW.attributes := (CASE WHEN jsonb_typeof(NEW.attributes) = 'object' THEN NEW.attributes ELSE '{}'::jsonb END)
                          || jsonb_build_object('mds_id', OLD.attributes->>'mds_id');
        RETURN NEW;
    END IF;
    IF jsonb_typeof(NEW.attributes) = 'object' AND COALESCE(NEW.attributes->>'mds_id', '') <> '' THEN
        RETURN NEW;
    END IF;
    IF NEW.value_id IS NOT NULL THEN
        SELECT attributes->>'mds_id' INTO v_existing
          FROM g2p_list_version_values
         WHERE list_id = NEW.list_id AND value_id = NEW.value_id AND COALESCE(attributes->>'mds_id', '') <> ''
         ORDER BY version_no DESC LIMIT 1;
    END IF;
    IF COALESCE(v_existing, '') <> '' THEN
        NEW.attributes := (CASE WHEN jsonb_typeof(NEW.attributes) = 'object' THEN NEW.attributes ELSE '{}'::jsonb END)
                          || jsonb_build_object('mds_id', v_existing);
        RETURN NEW;
    END IF;
    v_prefix := g2p_mds_prefix_for_list(NEW.list_id);
    INSERT INTO g2p_list_code_counters (list_id, prefix, last_seq) VALUES (NEW.list_id, v_prefix, 1)
    ON CONFLICT (list_id) DO UPDATE SET last_seq = g2p_list_code_counters.last_seq + 1
    RETURNING last_seq INTO v_seq;
    NEW.attributes := (CASE WHEN jsonb_typeof(NEW.attributes) = 'object' THEN NEW.attributes ELSE '{}'::jsonb END)
                      || jsonb_build_object('mds_id', v_prefix || '-' || v_seq::text);
    RETURN NEW;
END $$""",
    "DROP TRIGGER IF EXISTS trg_g2p_auto_generate_mds_id ON g2p_list_version_values",
    """CREATE TRIGGER trg_g2p_auto_generate_mds_id
    BEFORE INSERT OR UPDATE ON g2p_list_version_values
    FOR EACH ROW EXECUTE FUNCTION g2p_auto_generate_mds_id()""",
    # A list without a stored table_type is a catalogue when its code is a default catalogue
    # (_DEFAULT_CATALOG_CODES), the same rule the API applies (_resolve_table_type).
    """
CREATE OR REPLACE FUNCTION g2p_coss_catalog_certification() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM g2p_attributes
              WHERE attribute_id = NEW.list_id
                AND COALESCE(table_type, CASE WHEN UPPER(attribute_id) IN ({codes}) THEN 'catalog' END) = 'catalog')
     AND NOT (CASE WHEN jsonb_typeof(NEW.attributes) = 'object' THEN NEW.attributes ELSE '{{}}'::jsonb END ? 'certification_status') THEN
    NEW.attributes := (CASE WHEN jsonb_typeof(NEW.attributes) = 'object' THEN NEW.attributes ELSE '{{}}'::jsonb END)
                      || '{{"certification_status": "CERTIFIED"}}'::jsonb;
  END IF;
  RETURN NEW;
END $$""".format(codes=", ".join(f"'{c}'" for c in sorted(_DEFAULT_CATALOG_CODES))),
    "DROP TRIGGER IF EXISTS trg_g2p_coss_catalog_certification ON g2p_list_version_values",
    """CREATE TRIGGER trg_g2p_coss_catalog_certification
    BEFORE INSERT ON g2p_list_version_values
    FOR EACH ROW EXECUTE FUNCTION g2p_coss_catalog_certification()""",
    # Keep every counter at or above the highest id already issued in its list. Ids written by
    # anything but the trigger (a pack, an older SQL load, a restore) do not advance the counter,
    # and the trigger would then hand out an id that is already in use. Safe to run on every start.
    """
INSERT INTO g2p_list_code_counters (list_id, prefix, last_seq)
SELECT list_id, prefix, MAX(SUBSTRING(mds_id FROM '-([0-9]+)$')::integer)
  FROM (SELECT list_id, g2p_mds_prefix_for_list(list_id) AS prefix, attributes->>'mds_id' AS mds_id
          FROM g2p_list_version_values
         WHERE jsonb_typeof(attributes) = 'object' AND attributes ? 'mds_id') v
 WHERE mds_id ~ ('^' || prefix || '-[0-9]+$')
 GROUP BY list_id, prefix
ON CONFLICT (list_id) DO UPDATE
   SET last_seq = GREATEST(g2p_list_code_counters.last_seq, EXCLUDED.last_seq)""",
]


def _resolve_table_type(code, raw_table_type) -> str:
    norm = (raw_table_type or "").strip().lower()
    if norm in ("catalog", "lookup"):
        return norm
    if (code or "").strip().upper() in _DEFAULT_CATALOG_CODES:
        return "catalog"
    return "lookup"


def _normalise_table_type_input(raw_table_type: Optional[str]) -> Optional[str]:
    if raw_table_type is None:
        return None
    norm = raw_table_type.strip().lower()
    if not norm:
        return None
    if norm not in ("catalog", "lookup"):
        from openg2p_gen2_master_data.services.catalogue_common import CatalogueError
        raise CatalogueError("G2P-CAT-400", f"table_type must be 'catalog' or 'lookup', got {raw_table_type!r}")
    return norm


CERTIFICATION_VALUES = ["CERTIFIED", "UNCERTIFIED", "PROVISIONAL"]
CERTIFICATION_PROPERTY = {
    "type": "string",
    "title": "Certification Status",
    "enum": CERTIFICATION_VALUES,
    "default": "UNCERTIFIED",
    "description": "CERTIFIED, UNCERTIFIED or PROVISIONAL. New entries start UNCERTIFIED.",
}


def _with_certification(schema):
    """The schema with a certification_status property (catalogs always carry one).

    Returns the same object when it already has the property; never changes other fields.
    """
    if isinstance(schema, dict) and isinstance(schema.get("properties"), dict) and "certification_status" in schema["properties"]:
        return schema
    out = dict(schema) if isinstance(schema, dict) else {"type": "object"}
    props = dict(out.get("properties") or {}) if isinstance(out.get("properties"), dict) else {}
    props["certification_status"] = dict(CERTIFICATION_PROPERTY)
    out["properties"] = props
    out.setdefault("type", "object")
    return out


_CERTIFY_DRAFT_VALUES_SQL = """
UPDATE g2p_list_version_values
SET attributes = (CASE WHEN jsonb_typeof(attributes) = 'object' THEN attributes ELSE '{}'::jsonb END)
                 || '{"certification_status": "CERTIFIED"}'::jsonb
WHERE list_id = :list_id AND version_no = :version_no
  AND NOT (CASE WHEN jsonb_typeof(attributes) = 'object' THEN attributes ELSE '{}'::jsonb END ? 'certification_status')
"""


async def _ensure_catalog_certification(session, list_id, draft=None) -> None:
    """Give the open DRAFT of a catalog the certification_status field.

    The draft's schema gets the property, and its existing entries (system data copied from
    the published version) that have no status become CERTIFIED. New entries added later
    default to UNCERTIFIED (schema default; the UI sends it explicitly).
    """
    from sqlalchemy import text as _text

    if draft is None:
        row = (
            await session.execute(
                _text(
                    "SELECT version_no, attribute_schema FROM g2p_list_versions "
                    "WHERE list_id = :l AND status = 'DRAFT'"
                ),
                {"l": list_id},
            )
        ).first()
        if row is None:
            return
        version_no, schema = row[0], row[1]
        new_schema = _with_certification(schema)
        if new_schema is not schema:
            await session.execute(
                _text("UPDATE g2p_list_versions SET attribute_schema = CAST(:s AS jsonb) WHERE list_id = :l AND version_no = :v"),
                {"s": json.dumps(new_schema), "l": list_id, "v": version_no},
            )
    else:
        version_no = draft.version_no
        new_schema = _with_certification(draft.attribute_schema)
        if new_schema is not draft.attribute_schema:
            draft.attribute_schema = new_schema
            await session.flush()
    await session.execute(_text(_CERTIFY_DRAFT_VALUES_SQL), {"list_id": list_id, "version_no": version_no})


async def _ensure_extension_ddl(session_maker=None) -> None:
    global _EXT_DDL_DONE
    if _EXT_DDL_DONE:
        return
    try:
        from openg2p_fastapi_common.context import dbengine
        from sqlalchemy import text
        eng = dbengine.get()
        if eng is not None:
            async with eng.begin() as conn:
                for stmt in _EXT_LEGACY_ALTER_SQL + _EXT_CATALOGUE_ALTER_SQL + _EXT_GEO_ATTR_TRIGGER_SQL + _EXT_LIST_VALUE_TRIGGER_SQL:
                    await conn.execute(text(stmt))
            _EXT_DDL_DONE = True
    except Exception as exc:
        print(f"[standalone] Lazy extension DDL skipped: {exc!r}", file=sys.stderr)


# Patch catalogue_sql so migrate_database always adds the extension columns and the geo attributes trigger
# (appended after the core statements; no core statement is changed)
#
# The upstream migration runs legacy_alter_statements() right after creating the legacy tables
# (g2p_attributes, g2p_geo_level_values, ...) and BEFORE it creates the catalogue tables, so an
# ALTER of a catalogue table there fails on an empty database ("relation g2p_geo_version_units
# does not exist") and the migration can never finish. Each column is therefore added in the step
# that runs after its table exists: legacy tables with the legacy ALTERs, catalogue tables at the
# start of our catalogue statements (they run after every table is created).
_EXT_LEGACY_ALTER_SQL = [
    "ALTER TABLE g2p_attributes ADD COLUMN IF NOT EXISTS table_type varchar(20)",
    "ALTER TABLE g2p_geo_level_values ADD COLUMN IF NOT EXISTS attributes jsonb",
]
_EXT_CATALOGUE_ALTER_SQL = [
    "ALTER TABLE g2p_geo_version_units ADD COLUMN IF NOT EXISTS attributes jsonb",
]
try:
    import openg2p_gen2_master_data.catalogue_sql as cat_sql
    _orig_legacy_alter = cat_sql.legacy_alter_statements
    _orig_catalogue_stmts = cat_sql.catalogue_statements

    def _patched_legacy_alter():
        stmts = list(_orig_legacy_alter())
        stmts.extend(_EXT_LEGACY_ALTER_SQL)
        return stmts

    def _patched_catalogue_stmts():
        stmts = list(_orig_catalogue_stmts())
        stmts.extend(_EXT_CATALOGUE_ALTER_SQL)
        stmts.extend(_EXT_GEO_ATTR_TRIGGER_SQL)
        stmts.extend(_EXT_LIST_VALUE_TRIGGER_SQL)
        return stmts

    cat_sql.legacy_alter_statements = _patched_legacy_alter
    cat_sql.catalogue_statements = _patched_catalogue_stmts
    try:
        import openg2p_gen2_master_data.app as cat_app
        cat_app.legacy_alter_statements = _patched_legacy_alter
        cat_app.catalogue_statements = _patched_catalogue_stmts
    except Exception:
        pass
except Exception as exc:
    print(f"[standalone] Failed to patch catalogue_sql: {exc!r}", file=sys.stderr)


# -------------------------------------------------------------
# Patch table_type into G2PAttribute, Geo attributes, and services
# -------------------------------------------------------------
try:
    from sqlalchemy import Column, String, select, update, text
    from sqlalchemy.dialects.postgresql import JSONB
    from pydantic import BaseModel
    from pydantic.fields import FieldInfo
    from openg2p_gen2_master_data.models.g2p_attribute import G2PAttribute
    from openg2p_gen2_master_data.models.g2p_catalogue import G2PGeoVersionUnit
    from openg2p_gen2_master_data.models.g2p_geo import G2PGeoLevelValue
    import openg2p_gen2_master_data.schemas.g2p_catalogue as cat_schemas
    from openg2p_gen2_master_data.schemas.g2p_catalogue import (
        ListSummary,
        CreateListPayload,
        UpdateListPayload,
        GeoUnit,
        DraftUnitInput,
        DraftValueInput,
    )

    if not hasattr(G2PAttribute, "table_type"):
        G2PAttribute.table_type = Column("table_type", String(20), nullable=True)

    if not hasattr(G2PGeoVersionUnit, "attributes"):
        G2PGeoVersionUnit.attributes = Column("attributes", JSONB, nullable=True)

    if not hasattr(G2PGeoLevelValue, "attributes"):
        G2PGeoLevelValue.attributes = Column("attributes", JSONB, nullable=True)

    ListSummary.model_fields["table_type"] = FieldInfo(annotation=Optional[str], default="lookup")
    CreateListPayload.model_fields["table_type"] = FieldInfo(annotation=Optional[str], default=None)
    # Must default to None on update payloads so updating Group/other metadata never overwrites table_type.
    UpdateListPayload.model_fields["table_type"] = FieldInfo(annotation=Optional[str], default=None)
    GeoUnit.model_fields["attributes"] = FieldInfo(annotation=Optional[Dict[str, Any]], default=None)
    DraftUnitInput.model_fields["attributes"] = FieldInfo(annotation=Optional[Dict[str, Any]], default=None)
    # G2R-814: an entry that must be new (the New entry dialog); see _patched_upsert_draft_values.
    DraftValueInput.model_fields["create_only"] = FieldInfo(
        annotation=Optional[bool],
        default=None,
        description="Add only: refuse (G2P-CAT-409) when the code or value_id is already in the draft, "
        "instead of updating that entry. Without it, an entry is matched by its code and updated.",
    )

    for _name, obj in vars(cat_schemas).items():
        if isinstance(obj, type) and issubclass(obj, BaseModel):
            obj.__pydantic_core_schema__ = None
            try:
                obj.model_rebuild(force=True)
            except Exception:
                pass

    import openg2p_gen2_master_data.services.g2p_catalogue_list_service as ls_mod
    from openg2p_gen2_master_data.services.catalogue_common import CatalogueUnitOfWork

    orig_get_list = ls_mod.G2PCatalogueListService.get_list
    orig_get_lists = ls_mod.G2PCatalogueListService.get_lists
    orig_summary = ls_mod.G2PCatalogueListService._summary
    orig_create_list = ls_mod.G2PCatalogueListService.create_list
    orig_update_list = ls_mod.G2PCatalogueListService.update_list
    orig_create_draft = ls_mod.G2PCatalogueListService._create_draft
    orig_apply_draft_meta = ls_mod.G2PCatalogueListService._apply_draft_meta

    def _attr_is_catalog(attr) -> bool:
        return _resolve_table_type(
            getattr(attr, "attribute_code", None) or getattr(attr, "attribute_id", None),
            getattr(attr, "table_type", None),
        ) == "catalog"

    async def _certify_open_draft(list_id) -> None:
        try:
            async with ls_mod.get_async_session_maker()() as session:
                await _ensure_catalog_certification(session, list_id)
                await session.commit()
        except Exception as e:
            print(f"[sitecustomize] Failed to add certification_status to {list_id}: {e!r}", file=sys.stderr)

    async def _patched_create_draft(self, uow, attr, **kwargs):
        # Every new draft (create_list, create_list_draft, first edit of a published list).
        draft = await orig_create_draft(self, uow, attr, **kwargs)
        if _attr_is_catalog(attr):
            await _ensure_catalog_certification(uow.session, attr.attribute_id, draft)
        return draft

    async def _patched_apply_draft_meta(self, s, attr, draft, payload, fields):
        # A schema saved from "Add Fields & Rules" keeps certification_status on catalogs.
        changed = await orig_apply_draft_meta(self, s, attr, draft, payload, fields)
        if "attribute_schema" in fields and _attr_is_catalog(attr):
            await _ensure_catalog_certification(s, attr.attribute_id, draft)
        return changed

    async def _patched_get_list(self, *args, **kwargs):
        # Pass through untouched: upstream is get_list(self, list_code, sel: VersionSelector).
        await _ensure_extension_ddl()
        return await orig_get_list(self, *args, **kwargs)

    async def _patched_get_lists(self, include_unpublished: bool = True):
        await _ensure_extension_ddl()
        results = await orig_get_lists(self, include_unpublished=include_unpublished)
        try:
            async with ls_mod.get_async_session_maker()() as session:
                stmt = select(G2PAttribute.attribute_id, G2PAttribute.attribute_code, G2PAttribute.table_type)
                rows = (await session.execute(stmt)).all()
                type_map = {
                    row[0]: _resolve_table_type(row[1] or row[0], row[2])
                    for row in rows
                }
                for item in results:
                    item.table_type = type_map.get(
                        item.list_id,
                        _resolve_table_type(item.list_code or item.list_id, getattr(item, "table_type", None)),
                    )
        except Exception as e:
            print(f"[sitecustomize] Failed to query table_type map: {e}", file=sys.stderr)
            for item in results:
                item.table_type = _resolve_table_type(item.list_code or item.list_id, getattr(item, "table_type", None))
        return results

    async def _patched_summary(self, session, attr):
        res = await orig_summary(self, session, attr)
        res.table_type = _resolve_table_type(
            getattr(attr, "attribute_code", None) or getattr(attr, "attribute_id", None),
            getattr(attr, "table_type", None),
        )
        return res

    async def _patched_create_list(self, payload, actor):
        await _ensure_extension_ddl()
        fields = getattr(payload, "model_fields_set", set()) or set()
        raw_tt = getattr(payload, "table_type", None) if "table_type" in fields else None
        explicit_tt = _normalise_table_type_input(raw_tt)
        res, vinfo = await orig_create_list(self, payload, actor)
        final_tt = explicit_tt or _resolve_table_type(res.list_code or res.list_id, None)
        try:
            async with ls_mod.get_async_session_maker()() as session:
                stmt = update(G2PAttribute).where(G2PAttribute.attribute_id == res.list_id).values(table_type=final_tt)
                await session.execute(stmt)
                await session.commit()
            res.table_type = final_tt
        except Exception as e:
            print(f"[sitecustomize] Failed to set table_type on create: {e}", file=sys.stderr)
        if final_tt == "catalog":
            await _certify_open_draft(res.list_id)
        return res, vinfo

    async def _patched_update_list(self, payload, actor):
        await _ensure_extension_ddl()
        fields = set(getattr(payload, "model_fields_set", set()) or set())
        has_tt = "table_type" in fields
        tt = _normalise_table_type_input(getattr(payload, "table_type", None)) if has_tt else None
        other_fields = fields - {"list_code", "table_type"}

        if has_tt and tt is not None and not other_fields:
            async with CatalogueUnitOfWork(actor) as uow:
                s = uow.session
                attr = await self._get_list(s, payload.list_code, lock=True)
                attr.table_type = tt
                await s.flush()
                if tt == "catalog":
                    await _ensure_catalog_certification(s, attr.attribute_id)
                await uow.log("list.updated", "list", attr.attribute_id, None, {"table_type": tt})
                summary = await self._summary(s, attr)
                summary.table_type = tt
                await uow.commit()
                return summary, None

        res, vinfo = await orig_update_list(self, payload, actor)
        if has_tt and tt is not None:
            try:
                async with ls_mod.get_async_session_maker()() as session:
                    stmt = update(G2PAttribute).where(G2PAttribute.attribute_id == res.list_id).values(table_type=tt)
                    await session.execute(stmt)
                    await session.commit()
                res.table_type = tt
            except Exception as e:
                print(f"[sitecustomize] Failed to set table_type on update: {e}", file=sys.stderr)
            if tt == "catalog":
                await _certify_open_draft(res.list_id)
        return res, vinfo

    ls_mod.G2PCatalogueListService.get_list = _patched_get_list
    ls_mod.G2PCatalogueListService.get_lists = _patched_get_lists
    ls_mod.G2PCatalogueListService._summary = _patched_summary
    ls_mod.G2PCatalogueListService.create_list = _patched_create_list
    ls_mod.G2PCatalogueListService.update_list = _patched_update_list
    ls_mod.G2PCatalogueListService._create_draft = _patched_create_draft
    ls_mod.G2PCatalogueListService._apply_draft_meta = _patched_apply_draft_meta
    print("[standalone] Patched G2PCatalogueListService with independent table_type and catalog certification support", file=sys.stderr)

    # ---- Create-only entries (G2R-814) ----
    # upsert_draft_values matches an entry sent without a value_id by its code and updates it; CSV
    # import and API sync rely on that. The New entry dialog sends create_only: true instead, and such
    # an entry is refused (G2P-CAT-409, the API's own "already used by value" wording) when its code,
    # or its value_id, is already in the draft: it never updates another entry. The check runs on the
    # draft's values that upsert_draft_values reads (_values_map) right after it locks the list row
    # (_get_list(lock=True)), in the same transaction, so two concurrent creates of one code cannot
    # both pass: the second waits for the lock and then sees the first. value_id keeps its default,
    # the code (registries read value_id).
    import contextvars
    from openg2p_gen2_master_data.services.catalogue_common import CatalogueError as _CatalogueError

    _create_only_entries = contextvars.ContextVar("mds_create_only_entries", default=None)
    _orig_upsert_draft_values = ls_mod.G2PCatalogueListService.upsert_draft_values
    _orig_values_map = ls_mod.G2PCatalogueListService._values_map

    def _create_only_conflicts(rows, wanted):
        """The first (code, taken by value_id) clash of the create-only entries with the draft's rows."""
        by_code = {r.value_code: r for r in rows.values()}
        seen = set()
        for code, value_id in wanted:
            taken = by_code.get(code) or (rows.get(value_id) if value_id else None)
            if taken is not None:
                return code, taken.value_id
            if code in seen:  # the same new code twice in one request
                return code, code
            seen.add(code)
        return None

    async def _patched_upsert_draft_values(self, list_code, values, *args, **kwargs):
        wanted = [((v.value_code or "").strip(), v.value_id) for v in (values or []) if getattr(v, "create_only", None)]
        if not wanted:
            return await _orig_upsert_draft_values(self, list_code, values, *args, **kwargs)
        token = _create_only_entries.set(wanted)
        try:
            return await _orig_upsert_draft_values(self, list_code, values, *args, **kwargs)
        finally:
            _create_only_entries.reset(token)

    async def _patched_values_map(self, session, list_id, version_no):
        rows = await _orig_values_map(self, session, list_id, version_no)
        wanted = _create_only_entries.get()
        if wanted:
            # Only the upsert's own read, the first after the lock, is checked.
            _create_only_entries.set(None)
            clash = _create_only_conflicts(rows, wanted)
            if clash:
                raise _CatalogueError("G2P-CAT-409", f"value_code {clash[0]} is already used by value {clash[1]}")
        return rows

    ls_mod.G2PCatalogueListService.upsert_draft_values = _patched_upsert_draft_values
    ls_mod.G2PCatalogueListService._values_map = _patched_values_map
    print("[standalone] Patched upsert_draft_values: create_only entries never update another entry", file=sys.stderr)

    # ---- Geolocation unit attributes extension ----
    import openg2p_gen2_master_data.services.g2p_catalogue_geo_service as gs_mod

    _orig_geo_unit_fn = gs_mod._unit
    _orig_geo_get_versions = gs_mod.G2PCatalogueGeoService.get_geo_versions
    _orig_geo_get_levels = gs_mod.G2PCatalogueGeoService.get_geo_levels
    _orig_geo_get_units = gs_mod.G2PCatalogueGeoService.get_geo_units
    _orig_geo_get_unit = gs_mod.G2PCatalogueGeoService.get_geo_unit
    _orig_geo_create_draft = gs_mod.G2PCatalogueGeoService._create_draft
    _orig_geo_upsert_units = gs_mod.G2PCatalogueGeoService._upsert_units

    def _patched_geo_unit_fn(u):
        unit = _orig_geo_unit_fn(u)
        unit.attributes = getattr(u, "attributes", None)
        return unit

    async def _patched_geo_get_versions(self):
        await _ensure_extension_ddl()
        return await _orig_geo_get_versions(self)

    async def _patched_geo_get_levels(self, *args, **kwargs):
        await _ensure_extension_ddl()
        return await _orig_geo_get_levels(self, *args, **kwargs)

    async def _patched_geo_get_units(self, *args, **kwargs):
        await _ensure_extension_ddl()
        return await _orig_geo_get_units(self, *args, **kwargs)

    async def _patched_geo_get_unit(self, *args, **kwargs):
        await _ensure_extension_ddl()
        return await _orig_geo_get_unit(self, *args, **kwargs)

    async def _patched_geo_create_draft(self, uow, *, base_version="latest", copy_from_version=None, change_note=None, effective_from=None, owner_org=None):
        await _ensure_extension_ddl()
        draft = await _orig_geo_create_draft(
            self,
            uow,
            base_version=base_version,
            copy_from_version=copy_from_version,
            change_note=change_note,
            effective_from=effective_from,
            owner_org=owner_org,
        )
        src_ver = copy_from_version if copy_from_version is not None else draft.base_version_no
        if src_ver is not None:
            await uow.session.execute(
                text(
                    "UPDATE g2p_geo_version_units d SET attributes = s.attributes "
                    "FROM g2p_geo_version_units s "
                    "WHERE d.version_no = :dst AND s.version_no = :src AND d.unit_id = s.unit_id AND s.attributes IS NOT NULL"
                ),
                {"dst": draft.version_no, "src": src_ver},
            )
        return draft

    async def _patched_geo_upsert_units(self, s, draft, units):
        out = await _orig_geo_upsert_units(self, s, draft, units)
        by_uid = {(u.unit_id or "").strip(): u for u in units}
        for row in out:
            item = by_uid.get(row.unit_id)
            if item is not None and "attributes" in (getattr(item, "model_fields_set", set()) or set()):
                row.attributes = item.attributes
        await s.flush()
        return out

    gs_mod._unit = _patched_geo_unit_fn
    gs_mod.G2PCatalogueGeoService.get_geo_versions = _patched_geo_get_versions
    gs_mod.G2PCatalogueGeoService.get_geo_levels = _patched_geo_get_levels
    gs_mod.G2PCatalogueGeoService.get_geo_units = _patched_geo_get_units
    gs_mod.G2PCatalogueGeoService.get_geo_unit = _patched_geo_get_unit
    gs_mod.G2PCatalogueGeoService._create_draft = _patched_geo_create_draft
    gs_mod.G2PCatalogueGeoService._upsert_units = _patched_geo_upsert_units
    print("[standalone] Patched G2PCatalogueGeoService with attributes support", file=sys.stderr)
except Exception as exc:
    print(f"[standalone] Failed to patch extension hooks: {exc!r}", file=sys.stderr)
