"""Tests for the API hook (sitecustomize.py) that adds the COSS extension to master-data-api."""

import asyncio
from types import SimpleNamespace

import pytest

from conftest import HAS_UPSTREAM, REPO, needs_upstream


def run(coro):
    return asyncio.run(coro)


# ---------------------------------------------------------------------------
# Files and start-up
# ---------------------------------------------------------------------------


def test_both_hook_copies_are_identical():
    # The root copy (docker compose) and the Ansible/Helm copy must not drift.
    root = (REPO / "sitecustomize.py").read_bytes()
    deployed = (REPO / "deploy/ansible/files/mds-hooks/sitecustomize.py").read_bytes()
    assert root == deployed


@needs_upstream
def test_master_data_settings_are_registered_before_iam_core():
    # PR #22: without this, iam_core built its own settings, used redis on localhost,
    # and every logged-in request returned 500.
    from openg2p_fastapi_common.config import Settings as BaseSettings
    from openg2p_gen2_master_data.config import Settings as MdsSettings

    assert isinstance(BaseSettings.get_config(strict=False), MdsSettings)


# ---------------------------------------------------------------------------
# table_type rules
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "code, stored, expected",
    [
        ("CROP_COMMODITY", None, "catalog"),
        ("seed_variety", "", "catalog"),
        ("LIVESTOCK_BREED", None, "catalog"),
        ("INPUT_CATALOG", None, "catalog"),
        ("CROP_CATEGORY", None, "lookup"),
        ("GENDER", None, "lookup"),
        ("CROP_COMMODITY", "lookup", "lookup"),
        ("GENDER", " Catalog ", "catalog"),
        ("GENDER", "registry", "lookup"),
        (None, None, "lookup"),
    ],
)
def test_resolve_table_type(hook, code, stored, expected):
    assert hook._resolve_table_type(code, stored) == expected


def test_normalise_table_type_input_accepts_and_blanks(hook):
    assert hook._normalise_table_type_input(None) is None
    assert hook._normalise_table_type_input("   ") is None
    assert hook._normalise_table_type_input(" CATALOG ") == "catalog"
    assert hook._normalise_table_type_input("Lookup") == "lookup"


@needs_upstream
def test_normalise_table_type_input_rejects_other_values(hook):
    from openg2p_gen2_master_data.services.catalogue_common import CatalogueError

    with pytest.raises(CatalogueError) as err:
        hook._normalise_table_type_input("registry")
    assert "G2P-CAT-400" in repr(err.value) or getattr(err.value, "code", "") == "G2P-CAT-400"


# ---------------------------------------------------------------------------
# Standalone / Keycloak helpers
# ---------------------------------------------------------------------------


def test_session_token_matches_mock_iam_derivation(hook, monkeypatch):
    import hashlib

    monkeypatch.delenv("MDS_LOGIN_PASSWORD", raising=False)
    assert hook._session_token() is None

    monkeypatch.setenv("MDS_LOGIN_PASSWORD", "pw")
    monkeypatch.setenv("MDS_LOGIN_USERNAME", "megha")
    assert hook._session_token() == hashlib.sha256(b"mds-standalone-session:megha:pw").hexdigest()

    monkeypatch.delenv("MDS_LOGIN_USERNAME")
    assert hook._session_token() == hashlib.sha256(b"mds-standalone-session:admin:pw").hexdigest()


def test_role_permissions(hook, monkeypatch):
    monkeypatch.delenv("MDS_ROLE_PERMISSIONS", raising=False)
    assert hook._role_permissions() == {"MASTER_DATA_ADMIN": hook._ALL_PERMISSIONS}

    monkeypatch.setenv("MDS_ROLE_PERMISSIONS", '{"VIEWER": [], "EDITOR": ["referenceData:edit"], "X": null}')
    assert hook._role_permissions() == {"VIEWER": set(), "EDITOR": {"referenceData:edit"}, "X": set()}


@needs_upstream
def test_standalone_auth_uses_checker_identity_for_approve_and_reject():
    from iam_core.user_auth.middleware import resolve_permissions, validate_and_refresh

    authenticate = validate_and_refresh.ValidateAndRefreshTokenMiddleware._authenticate_with_refresh

    def request(path):
        return SimpleNamespace(url=SimpleNamespace(path=path), headers={}, cookies={})

    maker, _ = run(authenticate(None, request("/catalogue/upsert_draft_values")))
    checker, _ = run(authenticate(None, request("/catalogue/approve_draft")))
    rejecter, _ = run(authenticate(None, request("/catalogue/reject_geo_draft")))
    assert maker.sub == "standalone-admin"
    assert checker.sub == "standalone-checker"
    assert rejecter.sub == "standalone-checker"

    perms = run(resolve_permissions.ResolvePermissionMiddleware._fetch_permissions_for_roles(None, []))
    assert "referenceData:publish" in perms and "geo:publish" in perms


@needs_upstream
def test_keycloak_roles_grant_permissions_through_iam_core(hook, monkeypatch):
    from iam_core.user_auth.middleware import resolve_permissions, validate_and_refresh

    for owner, name in (
        (validate_and_refresh.ValidateAndRefreshTokenMiddleware, "_authenticate_with_refresh"),
        (validate_and_refresh, "build_logged_in_user"),
        (resolve_permissions.ResolvePermissionMiddleware, "_fetch_permissions_for_roles"),
    ):
        monkeypatch.setattr(owner, name, getattr(owner, name))
    monkeypatch.setenv("MDS_KEYCLOAK_ISSUER", "https://kc.example/realms/mds")
    monkeypatch.setenv("MDS_KEYCLOAK_JWKS_URL", "https://kc.example/realms/mds/certs")
    monkeypatch.setenv("MDS_ROLE_PERMISSIONS", '{"EDITOR": ["referenceData:edit"], "PUBLISHER": ["geo:publish"]}')
    monkeypatch.delenv("MASTER_DATA_API_KEYCLOAK_CLIENT_ID", raising=False)
    hook._install_keycloak()

    middleware = resolve_permissions.ResolvePermissionMiddleware(None, client_id="master-data")
    clients = middleware._clients_from_token({"master-data": ["EDITOR", "PUBLISHER", "UNKNOWN"]})
    assert run(middleware._fetch_permissions_for_roles(clients)) == {"referenceData:edit", "geo:publish"}
    assert run(middleware._fetch_permissions_for_roles(())) == set()


# ---------------------------------------------------------------------------
# Attribute validation patch
# ---------------------------------------------------------------------------

STRICT_SCHEMA = {
    "type": "object",
    "required": ["category"],
    "properties": {
        "category": {"type": "string"},
        "es_code": {"type": "string"},
        "isolation_distance": {"type": "integer"},
    },
    "additionalProperties": False,
}


@needs_upstream
def test_validation_is_patched_where_the_list_service_uses_it():
    import openg2p_gen2_master_data.services.catalogue_common as cc
    import openg2p_gen2_master_data.services.g2p_catalogue_list_service as ls

    assert cc.validate_value_attributes.__name__ == "_clean_and_validate"
    assert ls.validate_value_attributes is cc.validate_value_attributes


@needs_upstream
def test_extension_fields_pass_a_strict_schema_that_does_not_declare_them():
    import openg2p_gen2_master_data.services.catalogue_common as cc

    attrs = {"category": "CROPCAT_CEREAL", "mds_id": "CR-1", "certification_status": "Certified"}
    cc.validate_value_attributes(STRICT_SCHEMA, "CROP_MAIZE", attrs)
    # Only validation skips them: the caller's dict (what gets stored) is untouched.
    assert attrs == {"category": "CROPCAT_CEREAL", "mds_id": "CR-1", "certification_status": "Certified"}


@needs_upstream
def test_unknown_fields_are_still_rejected_by_a_strict_schema():
    import openg2p_gen2_master_data.services.catalogue_common as cc

    with pytest.raises(cc.CatalogueError):
        cc.validate_value_attributes(STRICT_SCHEMA, "CROP_MAIZE", {"category": "C", "colour": "red"})


@needs_upstream
def test_null_optional_fields_are_ignored_but_null_required_fields_fail():
    import openg2p_gen2_master_data.services.catalogue_common as cc

    cc.validate_value_attributes(STRICT_SCHEMA, "A", {"category": "C", "es_code": None, "isolation_distance": None})
    with pytest.raises(cc.CatalogueError):
        cc.validate_value_attributes(STRICT_SCHEMA, "A", {"category": None})


@needs_upstream
def test_certification_status_is_compared_without_letter_case():
    # Data written as "Certified" must not block a draft whose schema says "CERTIFIED",
    # and the reverse (the dev-server submit failure of 2026-12-01).
    import openg2p_gen2_master_data.services.catalogue_common as cc

    upper = {
        "type": "object",
        "properties": {"certification_status": {"type": "string", "enum": ["CERTIFIED", "UNCERTIFIED", "PROVISIONAL"]}},
        "additionalProperties": False,
    }
    title = {
        "type": "object",
        "properties": {"certification_status": {"type": "string", "enum": ["Certified", "Uncertified"]}},
        "additionalProperties": False,
    }
    for value in ("CERTIFIED", "Certified", "certified", "Provisional"):
        attrs = {"certification_status": value}
        cc.validate_value_attributes(upper, "A", attrs)
        assert attrs == {"certification_status": value}, "the stored value is not rewritten"
    cc.validate_value_attributes(title, "A", {"certification_status": "CERTIFIED"})


@needs_upstream
def test_unknown_certification_values_are_still_rejected():
    import openg2p_gen2_master_data.services.catalogue_common as cc

    schema = {"type": "object", "properties": {"certification_status": {"type": "string", "enum": ["CERTIFIED", "UNCERTIFIED"]}}}
    with pytest.raises(cc.CatalogueError):
        cc.validate_value_attributes(schema, "A", {"certification_status": "PENDING"})
    with pytest.raises(cc.CatalogueError):
        cc.validate_value_attributes(schema, "A", {"certification_status": "PROVISIONAL"})


@needs_upstream
def test_validation_returns_list_references_for_x_list_ref_fields():
    import openg2p_gen2_master_data.services.catalogue_common as cc

    schema = {"type": "object", "properties": {"crop": {"type": "string", "x-list-ref": "CROP_COMMODITY"}}}
    refs = cc.validate_value_attributes(schema, "V1", {"crop": "CROP_MAIZE", "mds_id": "SV-1"})
    assert refs == {"CROP_COMMODITY": {"CROP_MAIZE"}}


# ---------------------------------------------------------------------------
# Schemas and ORM models
# ---------------------------------------------------------------------------


@needs_upstream
def test_list_schemas_carry_table_type():
    from openg2p_gen2_master_data.schemas.g2p_catalogue import CreateListPayload, ListSummary, UpdateListPayload

    assert ListSummary.model_fields["table_type"].default == "lookup"
    created = CreateListPayload(list_code="INPUT_CATALOG", display="Inputs", table_type="catalog")
    assert created.table_type == "catalog"

    # A Group-only edit must not carry table_type, or it would overwrite the stored type.
    group_only = UpdateListPayload(list_code="INPUT_CATALOG", domain="input")
    assert group_only.table_type is None
    assert "table_type" not in group_only.model_fields_set


@needs_upstream
def test_geo_schemas_and_models_carry_attributes():
    from openg2p_gen2_master_data.models.g2p_attribute import G2PAttribute
    from openg2p_gen2_master_data.models.g2p_catalogue import G2PGeoVersionUnit
    from openg2p_gen2_master_data.models.g2p_geo import G2PGeoLevelValue
    from openg2p_gen2_master_data.schemas.g2p_catalogue import DraftUnitInput, GeoUnit

    unit = DraftUnitInput(unit_id="ET0101", level_id="ZONE", name="North Western", attributes={"pcode": "ET0101"})
    assert unit.attributes == {"pcode": "ET0101"}
    assert "attributes" not in DraftUnitInput(unit_id="X", level_id="ZONE", name="X").model_fields_set
    assert GeoUnit(unit_id="X", level_id="ZONE", name="X").attributes is None
    assert hasattr(G2PAttribute, "table_type")
    assert hasattr(G2PGeoVersionUnit, "attributes")
    assert hasattr(G2PGeoLevelValue, "attributes")


@needs_upstream
def test_migration_adds_extension_columns_and_geo_attributes_trigger(hook):
    import openg2p_gen2_master_data.catalogue_sql as cat_sql

    alters = "\n".join(cat_sql.legacy_alter_statements())
    assert "g2p_attributes ADD COLUMN IF NOT EXISTS table_type" in alters
    assert "g2p_geo_level_values ADD COLUMN IF NOT EXISTS attributes" in alters
    statements = cat_sql.catalogue_statements()
    assert any("g2p_geo_version_units ADD COLUMN IF NOT EXISTS attributes" in s for s in statements)
    assert any("CREATE TRIGGER trg_g2p_coss_geo_level_value_attributes" in s for s in statements)


@needs_upstream
def test_legacy_alters_only_touch_tables_created_before_them(hook):
    # migrate_catalogue() runs legacy_alter_statements() after creating the legacy tables and
    # before the catalogue tables; altering a catalogue table there breaks a fresh database.
    import re
    import openg2p_gen2_master_data.catalogue_sql as cat_sql
    from openg2p_gen2_master_data.models.g2p_attribute import G2PAttribute
    from openg2p_gen2_master_data.models.g2p_geo import G2PGeoLevelValue

    created_before = {G2PAttribute.__tablename__, G2PGeoLevelValue.__tablename__}
    for stmt in hook._EXT_LEGACY_ALTER_SQL:
        table = re.match(r"ALTER TABLE (\w+)", stmt).group(1)
        assert table in created_before, stmt
    assert all(s in cat_sql.legacy_alter_statements() for s in hook._EXT_LEGACY_ALTER_SQL)
    assert not any("g2p_geo_version_units" in s for s in cat_sql.legacy_alter_statements())


@needs_upstream
def test_no_core_statement_is_changed_or_replaced(hook):
    # The extension only appends its own statements; every core statement is kept as is, in order.
    statements = list(hook._orig_catalogue_stmts())
    patched = list(__import__("openg2p_gen2_master_data.catalogue_sql", fromlist=["x"]).catalogue_statements())
    assert patched[: len(statements)] == statements
    added = patched[len(statements):]
    assert added == [*hook._EXT_CATALOGUE_ALTER_SQL, *hook._EXT_GEO_ATTR_TRIGGER_SQL, *hook._EXT_LIST_VALUE_TRIGGER_SQL]
    for extra in added:
        assert "g2p_catalogue_" not in extra.split("RETURNS")[0], "no core function name is (re)defined"


# ---------------------------------------------------------------------------
# List service patches
# ---------------------------------------------------------------------------


class _FakeSession:
    def __init__(self, log, rows=None):
        self.log = log
        self.rows = rows or []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def execute(self, stmt):
        self.log.append(stmt)
        return SimpleNamespace(all=lambda: self.rows)

    async def commit(self):
        self.log.append("commit")


def _fake_session_maker(log, rows=None):
    return lambda: (lambda: _FakeSession(log, rows))


@pytest.fixture
def list_service(hook, monkeypatch):
    if not HAS_UPSTREAM:
        pytest.skip("needs the openg2p/master-data-api image")
    import openg2p_gen2_master_data.services.g2p_catalogue_list_service as ls

    monkeypatch.setattr(hook, "_EXT_DDL_DONE", True)
    return ls


def test_get_list_passes_arguments_through_unchanged(hook, list_service, monkeypatch):
    # Regression: the hook used to call get_list(..., version=...), which upstream does not
    # accept, so opening any list returned 500.
    seen = {}

    async def fake_get_list(self, *args, **kwargs):
        seen["args"], seen["kwargs"] = args, kwargs
        return "summary", "version"

    monkeypatch.setattr(hook, "orig_get_list", fake_get_list)
    sel = object()
    assert run(list_service.G2PCatalogueListService.get_list(None, "CROP_COMMODITY", sel)) == ("summary", "version")
    assert seen == {"args": ("CROP_COMMODITY", sel), "kwargs": {}}
    run(list_service.G2PCatalogueListService.get_list(None, list_code="X", sel=None))
    assert seen == {"args": (), "kwargs": {"list_code": "X", "sel": None}}


def test_get_lists_uses_stored_table_type_then_code_default(hook, list_service, monkeypatch):
    items = [SimpleNamespace(list_id=c, list_code=c, table_type=None) for c in ("CROP_COMMODITY", "GENDER", "INPUT_CATALOG", "NEW_LIST")]

    async def fake_get_lists(self, include_unpublished=True):
        return items

    stored = [("CROP_COMMODITY", "CROP_COMMODITY", None), ("GENDER", "GENDER", "catalog"), ("INPUT_CATALOG", "INPUT_CATALOG", "lookup")]
    monkeypatch.setattr(hook, "orig_get_lists", fake_get_lists)
    monkeypatch.setattr(list_service, "get_async_session_maker", _fake_session_maker([], stored))

    out = run(list_service.G2PCatalogueListService.get_lists(None))
    assert {i.list_id: i.table_type for i in out} == {
        "CROP_COMMODITY": "catalog",
        "GENDER": "catalog",
        "INPUT_CATALOG": "lookup",
        "NEW_LIST": "lookup",
    }


def test_get_lists_falls_back_to_code_defaults_when_the_db_query_fails(hook, list_service, monkeypatch):
    items = [SimpleNamespace(list_id="SEED_VARIETY", list_code="SEED_VARIETY", table_type=None),
             SimpleNamespace(list_id="SEED_TYPE", list_code="SEED_TYPE", table_type=None)]

    async def fake_get_lists(self, include_unpublished=True):
        return items

    def broken_maker():
        raise RuntimeError("no db")

    monkeypatch.setattr(hook, "orig_get_lists", fake_get_lists)
    monkeypatch.setattr(list_service, "get_async_session_maker", broken_maker)
    out = run(list_service.G2PCatalogueListService.get_lists(None))
    assert [i.table_type for i in out] == ["catalog", "lookup"]


def _stmt_values(stmt):
    return stmt.compile().params


@pytest.mark.parametrize(
    "code, sent, expected",
    [("INPUT_CATALOG", None, "catalog"), ("MY_LIST", None, "lookup"), ("MY_LIST", "Catalog", "catalog"), ("SEED_VARIETY", "lookup", "lookup")],
)
def test_create_list_stores_table_type(hook, list_service, monkeypatch, code, sent, expected):
    from openg2p_gen2_master_data.schemas.g2p_catalogue import CreateListPayload

    async def fake_create(self, payload, actor):
        return SimpleNamespace(list_id=code, list_code=code, table_type=None), None

    log = []
    monkeypatch.setattr(hook, "orig_create_list", fake_create)
    monkeypatch.setattr(list_service, "get_async_session_maker", _fake_session_maker(log))
    kwargs = {"table_type": sent} if sent is not None else {}
    payload = CreateListPayload(list_code=code, display=code, **kwargs)

    res, _ = run(list_service.G2PCatalogueListService.create_list(None, payload, actor=None))
    assert res.table_type == expected
    assert _stmt_values(log[0])["table_type"] == expected
    assert log[-1] == "commit"


def test_create_list_rejects_an_invalid_table_type_before_creating(hook, list_service, monkeypatch):
    from openg2p_gen2_master_data.schemas.g2p_catalogue import CreateListPayload
    from openg2p_gen2_master_data.services.catalogue_common import CatalogueError

    async def must_not_run(self, payload, actor):
        raise AssertionError("upstream create_list was called")

    monkeypatch.setattr(hook, "orig_create_list", must_not_run)
    with pytest.raises(CatalogueError):
        run(list_service.G2PCatalogueListService.create_list(
            None, CreateListPayload(list_code="X", display="X", table_type="table"), actor=None))


def test_group_only_update_does_not_touch_table_type(hook, list_service, monkeypatch):
    from openg2p_gen2_master_data.schemas.g2p_catalogue import UpdateListPayload

    calls, log = [], []

    async def fake_update(self, payload, actor):
        calls.append(payload)
        return SimpleNamespace(list_id="INPUT_CATALOG", table_type="catalog"), None

    monkeypatch.setattr(hook, "orig_update_list", fake_update)
    monkeypatch.setattr(list_service, "get_async_session_maker", _fake_session_maker(log))
    res, _ = run(list_service.G2PCatalogueListService.update_list(
        None, UpdateListPayload(list_code="INPUT_CATALOG", domain="input"), actor=None))
    assert len(calls) == 1 and res.table_type == "catalog"
    assert log == [], "no table_type write for a Group-only edit"


def test_update_with_table_type_and_other_fields_writes_both(hook, list_service, monkeypatch):
    from openg2p_gen2_master_data.schemas.g2p_catalogue import UpdateListPayload

    log = []

    async def fake_update(self, payload, actor):
        return SimpleNamespace(list_id="INPUT_CATALOG", table_type=None), None

    monkeypatch.setattr(hook, "orig_update_list", fake_update)
    monkeypatch.setattr(list_service, "get_async_session_maker", _fake_session_maker(log))
    res, _ = run(list_service.G2PCatalogueListService.update_list(
        None, UpdateListPayload(list_code="INPUT_CATALOG", domain="input", table_type="CATALOG"), actor=None))
    assert res.table_type == "catalog"
    assert _stmt_values(log[0])["table_type"] == "catalog"


# ---------------------------------------------------------------------------
# Geo service patches
# ---------------------------------------------------------------------------


@needs_upstream
def test_geo_unit_response_includes_attributes():
    import openg2p_gen2_master_data.services.g2p_catalogue_geo_service as gs

    row = SimpleNamespace(unit_id="ET0101", level_id="ZONE", name="North Western", name_i18n=None,
                          parent_unit_id="ET01", status="ACTIVE", valid_from=None, valid_to=None,
                          attributes={"pcode": "ET0101", "admin1_name": "Tigray"})
    unit = gs._unit(row)
    assert unit.attributes == {"pcode": "ET0101", "admin1_name": "Tigray"}
    assert unit.model_dump()["attributes"]["admin1_name"] == "Tigray"


@needs_upstream
def test_geo_upsert_only_overwrites_attributes_that_were_sent(hook, monkeypatch):
    import openg2p_gen2_master_data.services.g2p_catalogue_geo_service as gs
    from openg2p_gen2_master_data.schemas.g2p_catalogue import DraftUnitInput

    rows = {u: SimpleNamespace(unit_id=u, attributes={"pcode": u}) for u in ("A", "B", "C")}

    async def fake_upsert(self, s, draft, units):
        return list(rows.values())

    flushed = []

    class Session:
        async def flush(self):
            flushed.append(True)

    monkeypatch.setattr(hook, "_orig_geo_upsert_units", fake_upsert)
    units = [
        DraftUnitInput(unit_id="A", level_id="ZONE", name="A", attributes={"pcode": "NEW"}),
        DraftUnitInput(unit_id="B", level_id="ZONE", name="B"),
        DraftUnitInput(unit_id="C", level_id="ZONE", name="C", attributes=None),
    ]
    run(gs.G2PCatalogueGeoService._upsert_units(None, Session(), None, units))
    assert rows["A"].attributes == {"pcode": "NEW"}
    assert rows["B"].attributes == {"pcode": "B"}, "not sent, so kept"
    assert rows["C"].attributes is None, "sent as null, so cleared"
    assert flushed


# ---------------------------------------------------------------------------
# Catalog certification (every catalog carries certification_status)
# ---------------------------------------------------------------------------


def test_with_certification_adds_the_field_and_keeps_the_rest(hook):
    added = hook._with_certification({"type": "object", "properties": {"species": {"type": "string"}}, "additionalProperties": False})
    assert added["properties"]["species"] == {"type": "string"}
    assert added["additionalProperties"] is False
    assert added["properties"]["certification_status"]["enum"] == ["CERTIFIED", "UNCERTIFIED", "PROVISIONAL"]
    assert added["properties"]["certification_status"]["default"] == "UNCERTIFIED"

    assert hook._with_certification(None) == {"type": "object", "properties": {"certification_status": hook.CERTIFICATION_PROPERTY}}
    assert hook._with_certification({})["properties"].keys() == {"certification_status"}

    own = {"type": "object", "properties": {"certification_status": {"type": "string", "enum": ["A"]}}}
    assert hook._with_certification(own) is own, "an existing definition is left alone"


class _Recorder:
    """Session stand-in that records SQL and flushes."""

    def __init__(self, first=None):
        self.sql, self.flushed, self._first = [], 0, first

    async def execute(self, stmt, params=None):
        self.sql.append((str(stmt), params))
        first = self._first
        return SimpleNamespace(first=lambda: first)

    async def flush(self):
        self.flushed += 1

    async def commit(self):
        self.sql.append(("COMMIT", None))

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False


def test_new_catalog_draft_gets_the_field_and_existing_entries_are_certified(hook, list_service, monkeypatch):
    draft = SimpleNamespace(version_no=7, attribute_schema={"type": "object", "properties": {"crop": {"type": "string"}}})

    async def fake_create_draft(self, uow, attr, **kwargs):
        return draft

    monkeypatch.setattr(hook, "orig_create_draft", fake_create_draft)
    session = _Recorder()
    uow = SimpleNamespace(session=session)
    attr = SimpleNamespace(attribute_id="SEED_VARIETY", attribute_code="SEED_VARIETY", table_type="catalog")

    out = run(list_service.G2PCatalogueListService._create_draft(None, uow, attr))
    assert out is draft
    assert "certification_status" in draft.attribute_schema["properties"]
    assert "crop" in draft.attribute_schema["properties"]
    sql, params = session.sql[-1]
    assert "certification_status\": \"CERTIFIED" in sql and params == {"list_id": "SEED_VARIETY", "version_no": 7}


def test_lookup_draft_is_left_alone(hook, list_service, monkeypatch):
    draft = SimpleNamespace(version_no=3, attribute_schema=None)

    async def fake_create_draft(self, uow, attr, **kwargs):
        return draft

    monkeypatch.setattr(hook, "orig_create_draft", fake_create_draft)
    session = _Recorder()
    attr = SimpleNamespace(attribute_id="CROP_SEASON", attribute_code="CROP_SEASON", table_type="lookup")
    run(list_service.G2PCatalogueListService._create_draft(None, SimpleNamespace(session=session), attr))
    assert draft.attribute_schema is None and session.sql == []


def test_type_decides_not_the_code(hook, list_service, monkeypatch):
    # A list chosen as catalog gets certification even though its code is not one of the four;
    # one of the four set to lookup does not.
    async def fake_create_draft(self, uow, attr, **kwargs):
        return SimpleNamespace(version_no=1, attribute_schema=None)

    monkeypatch.setattr(hook, "orig_create_draft", fake_create_draft)
    s1, s2 = _Recorder(), _Recorder()
    run(list_service.G2PCatalogueListService._create_draft(
        None, SimpleNamespace(session=s1), SimpleNamespace(attribute_id="ASSET_TYPE", attribute_code="ASSET_TYPE", table_type="catalog")))
    run(list_service.G2PCatalogueListService._create_draft(
        None, SimpleNamespace(session=s2), SimpleNamespace(attribute_id="SEED_VARIETY", attribute_code="SEED_VARIETY", table_type="lookup")))
    assert s1.sql and not s2.sql


def test_saving_a_catalog_schema_without_the_field_puts_it_back(hook, list_service, monkeypatch):
    draft = SimpleNamespace(version_no=4, attribute_schema=None)

    async def fake_apply(self, s, attr, d, payload, fields):
        d.attribute_schema = {"type": "object", "properties": {"species": {"type": "string"}}}
        return {"attribute_schema": True}

    monkeypatch.setattr(hook, "orig_apply_draft_meta", fake_apply)
    attr = SimpleNamespace(attribute_id="LIVESTOCK_BREED", attribute_code="LIVESTOCK_BREED", table_type="catalog")
    run(list_service.G2PCatalogueListService._apply_draft_meta(None, _Recorder(), attr, draft, None, {"attribute_schema"}))
    assert set(draft.attribute_schema["properties"]) == {"species", "certification_status"}


def test_setting_type_to_catalog_certifies_the_open_draft(hook, list_service, monkeypatch):
    from openg2p_gen2_master_data.schemas.g2p_catalogue import UpdateListPayload

    async def fake_update(self, payload, actor):
        return SimpleNamespace(list_id="ASSET_TYPE", table_type=None), None

    session = _Recorder(first=(5, None))
    monkeypatch.setattr(hook, "orig_update_list", fake_update)
    monkeypatch.setattr(list_service, "get_async_session_maker", lambda: (lambda: session))
    run(list_service.G2PCatalogueListService.update_list(
        None, UpdateListPayload(list_code="ASSET_TYPE", domain="core", table_type="catalog"), actor=None))
    statements = " ".join(sql for sql, _ in session.sql)
    assert "SET attribute_schema" in statements and "certification_status" in statements
    assert session.sql[-1][0] == "COMMIT"


# ---------------------------------------------------------------------------
# Create-only entries (G2R-814, review of #35)
# ---------------------------------------------------------------------------


@needs_upstream
def test_draft_values_accept_create_only():
    from openg2p_gen2_master_data.schemas.g2p_catalogue import DraftValueInput, UpsertDraftValuesPayload

    payload = UpsertDraftValuesPayload(
        list_code="CROP_COMMODITY", values=[{"value_code": "TEFF", "display": "Teff", "create_only": True}]
    )
    assert payload.values[0].create_only is True
    assert payload.values[0].value_id is None  # the API then uses the code as value_id
    plain = DraftValueInput(value_code="TEFF")
    assert plain.create_only is None and "create_only" not in plain.model_fields_set


@needs_upstream
def test_upsert_and_values_map_are_patched():
    import openg2p_gen2_master_data.services.g2p_catalogue_list_service as ls

    assert ls.G2PCatalogueListService.upsert_draft_values.__name__ == "_patched_upsert_draft_values"
    assert ls.G2PCatalogueListService._values_map.__name__ == "_patched_values_map"


class _Row:
    def __init__(self, value_id, value_code):
        self.value_id, self.value_code = value_id, value_code


@needs_upstream
def test_create_only_conflicts(hook):
    rows = {"teff": _Row("teff", "TEFF"), "renamed": _Row("renamed", "OLD_CODE")}
    assert hook._create_only_conflicts(rows, [("TEFF", None)]) == ("TEFF", "teff")  # code in use
    assert hook._create_only_conflicts(rows, [("NEW", "renamed")]) == ("NEW", "renamed")  # id in use
    assert hook._create_only_conflicts(rows, [("NEW", None)]) is None
    assert hook._create_only_conflicts(rows, [("NEW", None), ("NEW", None)]) == ("NEW", "NEW")


class _Session:
    """Answers the select in the upstream _values_map with fixed rows."""

    def __init__(self, rows):
        self._rows = rows

    async def execute(self, _stmt):
        rows = self._rows

        class _Result:
            def scalars(self):
                class _S:
                    def all(self):
                        return rows

                return _S()

        return _Result()


@needs_upstream
def test_values_map_refuses_a_create_only_code_in_use_once(hook):
    import asyncio

    from openg2p_gen2_master_data.services.catalogue_common import CatalogueError
    import openg2p_gen2_master_data.services.g2p_catalogue_list_service as ls

    service = ls.G2PCatalogueListService.__new__(ls.G2PCatalogueListService)
    session = _Session([_Row("teff", "TEFF")])

    async def run():
        # Without create_only (CSV import, API sync): nothing is refused.
        assert set(await service._values_map(session, "CROP_COMMODITY", 2)) == {"teff"}
        token = hook._create_only_entries.set([("TEFF", None)])
        try:
            with pytest.raises(CatalogueError) as err:
                await service._values_map(session, "CROP_COMMODITY", 2)
            assert err.value.code == "G2P-CAT-409"
            assert err.value.message == "value_code TEFF is already used by value teff"
            # Only the upsert's own read is checked: the next read in the same request passes.
            assert set(await service._values_map(session, "CROP_COMMODITY", 2)) == {"teff"}
        finally:
            hook._create_only_entries.reset(token)

    asyncio.run(run())
