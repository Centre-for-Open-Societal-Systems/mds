"""End-to-end check of the catalog rules against a running master-data-api with the hook.

Run inside the API container (python only, no extra packages):
    docker exec -i <api-container> python - < tests/e2e/catalog_rules_e2e.py
Creates lists named E2E_*; use a throwaway database (tests/run.sh e2e does).
"""

import json
import sys
import urllib.request
import uuid

BASE = "http://localhost:8000/catalogue"
RUN = uuid.uuid4().hex[:6].upper()
CAT, LOOKUP = f"E2E_CAT_{RUN}", f"E2E_LOOKUP_{RUN}"
results = []


def call(op, payload, pagination=None, expect_error=False):
    body = {
        "request_header": {"sender_app_mnemonic": "e2e", "sender_app_url": "http://localhost", "request_id": str(uuid.uuid4()), "request_timestamp": "2026-01-01T00:00:00Z"},
        "request_body": {"request_payload": payload, **({"pagination_request": pagination} if pagination else {})},
    }
    req = urllib.request.Request(f"{BASE}/{op}", data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            out = json.loads(r.read())
    except urllib.error.HTTPError as e:
        out = json.loads(e.read() or b"{}")
        if not expect_error:
            raise RuntimeError(f"{op} failed: {json.dumps(out)[:400]}")
        return out
    if expect_error:
        raise RuntimeError(f"{op} should have failed")
    return (out.get("response_body") or {}).get("response_payload")


def check(name, ok, detail=""):
    results.append((ok, name, detail))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail and not ok else ""))


def draft_schema(code):
    return (call("get_list", {"list_code": code, "version": "draft"}) or {}).get("list", {}).get("attribute_schema") or {}


def draft_values(code):
    return {v["value_code"]: v for v in call("get_list_values", {"list_code": code, "version": "draft", "include_inactive": True},
                                            {"current_page": 1, "page_size": 500})["values"]}


def table_type(code):
    return next(l for l in call("get_lists", {"include_unpublished": True})["lists"] if l["list_code"] == code)["table_type"]


# 1. New catalog: its first draft has certification_status in the schema.
call("create_list", {"list_code": CAT, "display": "E2E catalog", "domain": "agriculture", "table_type": "catalog"})
props = draft_schema(CAT).get("properties", {})
check("new catalog draft has certification_status", "certification_status" in props, json.dumps(props))
check("certification default is UNCERTIFIED", props.get("certification_status", {}).get("default") == "UNCERTIFIED")
check("new catalog shows as catalog", table_type(CAT) == "catalog")

# 2. Fresh catalog: a schema created from CSV columns keeps certification_status (the UI saves it, hook re-adds).
call("update_list", {"list_code": CAT, "attribute_schema": {"type": "object", "properties": {"manufacturer": {"type": "string"}}}})
props = draft_schema(CAT).get("properties", {})
check("saving a schema without the field puts it back", set(props) == {"manufacturer", "certification_status"}, json.dumps(props))

# 3. Entries: UI entry keeps its own status; an API/sync entry without one becomes CERTIFIED.
call("upsert_draft_values", {"list_code": CAT, "values": [
    {"value_code": "UI_NEW", "display": "UI entry", "attributes": {"manufacturer": "Yara", "certification_status": "UNCERTIFIED"}},
    {"value_code": "SYNCED", "display": "Synced entry", "attributes": {"manufacturer": "OCP"}},
    {"value_code": "NO_FIELDS", "display": "No fields", "attributes": None},
]})
vals = draft_values(CAT)
check("UI entry keeps UNCERTIFIED", vals["UI_NEW"]["attributes"].get("certification_status") == "UNCERTIFIED")
check("API entry without a status is CERTIFIED", vals["SYNCED"]["attributes"].get("certification_status") == "CERTIFIED", json.dumps(vals["SYNCED"]))
check("entry saved with null fields is an object", isinstance(vals["NO_FIELDS"]["attributes"], dict), json.dumps(vals["NO_FIELDS"]))

# 4. Strict schema + lower-case status still validates; submit publishes.
call("update_list", {"list_code": CAT, "attribute_schema": {"type": "object", "additionalProperties": False,
                                                                 "properties": {"manufacturer": {"type": "string"}}}})
call("upsert_draft_values", {"list_code": CAT, "values": [
    {"value_code": "LOWER", "display": "lower", "attributes": {"manufacturer": "X", "certification_status": "Certified"}}]})
call("submit_draft", {"list_code": CAT, "change_note": "e2e"})
call("approve_draft", {"list_code": CAT, "note": "e2e"})
lst = call("get_list", {"list_code": CAT, "version": "latest"})["list"]
check("strict catalog with certification submits and publishes", lst.get("current_version_no") is not None, json.dumps(lst)[:300])

# 5. A lookup gets no certification field.
call("create_list", {"list_code": LOOKUP, "display": "E2E lookup", "domain": "crop", "table_type": "lookup"})
check("new lookup has no certification_status", "certification_status" not in draft_schema(LOOKUP).get("properties", {}))
check("Group 'crop' does not make it a catalog", table_type(LOOKUP) == "lookup")

# 6. Changing only the Group never changes the type; changing only the type does.
call("update_list", {"list_code": LOOKUP, "domain": "catalog"})
check("Group-only change keeps the type", table_type(LOOKUP) == "lookup")
call("update_list", {"list_code": LOOKUP, "table_type": "catalog"})
check("type-only change to catalog takes effect", table_type(LOOKUP) == "catalog")
check("...and its open draft gets certification_status", "certification_status" in draft_schema(LOOKUP).get("properties", {}))
call("update_list", {"list_code": LOOKUP, "table_type": "lookup"})
check("type-only change back to lookup takes effect", table_type(LOOKUP) == "lookup")

# 7. A published pack list switched to catalog: its next draft certifies the existing entries.
call("update_list", {"list_code": "ASSET_TYPE", "table_type": "catalog"})
call("create_list_draft", {"list_code": "ASSET_TYPE", "change_note": "e2e"})
vals = draft_values("ASSET_TYPE")
check("existing entries become CERTIFIED in the new draft",
      vals and all(v["attributes"].get("certification_status") == "CERTIFIED" for v in vals.values()),
      json.dumps({k: v["attributes"] for k, v in vals.items()})[:300])
check("...and the draft schema has the field", "certification_status" in draft_schema("ASSET_TYPE").get("properties", {}))
call("discard_draft", {"list_code": "ASSET_TYPE"})
call("update_list", {"list_code": "ASSET_TYPE", "table_type": "lookup"})

# 8. Empty shell: first draft discarded -> no version in effect; "Start a draft" works again.
SHELL = f"E2E_SHELL_{RUN}"
call("create_list", {"list_code": SHELL, "display": "E2E shell", "table_type": "catalog"})
call("discard_draft", {"list_code": SHELL})
vers = call("get_list_versions", {"list_code": SHELL})["versions"]
check("discarded first draft leaves a list with no published or open version",
      not any(v["status"] in ("PUBLISHED", "DRAFT", "SUBMITTED") for v in vers), json.dumps(vers)[:300])
call("create_list_draft", {"list_code": SHELL, "change_note": "start again"})
check("Start a draft works on the empty list, with certification_status",
      "certification_status" in draft_schema(SHELL).get("properties", {}))

failed = [r for r in results if not r[0]]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
sys.exit(1 if failed else 0)
