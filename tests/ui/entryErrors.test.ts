// Readable, per-field errors for a list entry (G2R-810).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    checkEntryAttributes,
    duplicateCodeMessage,
    explainSaveError,
    fieldLabel,
    ownFieldProblems,
    problemText,
} from "../../ui/overrides/src/features/catalogue/entryErrors.ts";

const SEED = {
    type: "object",
    required: ["official_name"],
    additionalProperties: false,
    properties: {
        official_name: { type: "string", title: "Official name" },
        research_centre: { type: "string", title: "Research centre", maxLength: 5 },
        crop: { type: "string", title: "Crop", "x-list-ref": "CROP_COMMODITY" },
        regions: { type: "array", title: "Regions", items: { type: "string", "x-list-ref": "REGION" } },
        isolation_distance: { type: "integer", title: "Isolation Distance (m)", minimum: 0 },
        yield: { type: "number", title: "Yield", maximum: 100 },
        seed_class: { type: "string", title: "Seed class", enum: ["BASIC", "CERTIFIED"] },
        release_year: { type: "string", title: "Release year", pattern: "^[0-9]{4}$" },
        no_title_field: { type: "string" },
    },
};

test("the ticket's message names Certification Status and says what to do", () => {
    const raw =
        "value 'DESS': attributes invalid at (root): Additional properties are not allowed ('certification_status' was unexpected) (G2P-CAT-400)";
    const [p, ...rest] = explainSaveError(raw, SEED);
    assert.equal(rest.length, 0);
    assert.equal(p.field, "certification_status");
    assert.equal(p.label, "Certification Status");
    assert.match(problemText(p), /^Certification Status is not one of this catalogue's fields.*Add Fields & Rules/);
    assert.doesNotMatch(problemText(p), /G2P-CAT|DESS|\(root\)/);
});

test("several unexpected fields: one problem each", () => {
    const raw = "value 'X': attributes invalid at (root): Additional properties are not allowed ('a_b', 'mds_id' were unexpected)";
    assert.deepEqual(
        explainSaveError(raw, SEED).map((p) => p.label),
        ["A b", "ID"],
    );
});

test("required, type, range, allowed values, length and pattern messages from the API", () => {
    const at = (where: string, msg: string) =>
        problemText(explainSaveError(`value 'X': attributes invalid at ${where}: ${msg} (G2P-CAT-400)`, SEED)[0]);
    assert.equal(at("(root)", "'official_name' is a required property"), "Official name is required");
    assert.equal(at("isolation_distance", "'abc' is not of type 'integer'"), "Isolation Distance (m) must be a whole number");
    assert.equal(at("isolation_distance", "-1 is less than the minimum of 0"), "Isolation Distance (m) must be at least 0");
    assert.equal(at("yield", "120 is greater than the maximum of 100"), "Yield must be at most 100");
    assert.equal(at("seed_class", "'X' is not one of ['BASIC', 'CERTIFIED']"), "Seed class must be one of: BASIC, CERTIFIED");
    assert.equal(at("research_centre", "'DDSSXX' is too long"), "Research centre must be at most 5 characters");
    assert.equal(at("release_year", "'20x5' does not match '^[0-9]{4}$'"), "Release year is not in the expected format");
    assert.equal(at("regions/0", "5 is not of type 'string'"), "Regions must be text");
});

test("an unknown code in a referenced list names the field that refers to it", () => {
    const [p] = explainSaveError("value 'X': ['TEF'] are not values of list CROP_COMMODITY (version 6, in effect now) (G2P-CAT-400)", SEED);
    assert.equal(p.field, "crop");
    assert.equal(problemText(p), "Crop [TEF] is not in the published CROP_COMMODITY list. Pick a value from the list");
    const [q] = explainSaveError(
        "value 'X': ['ET99'] are not values of list REGION (version 2, in effect now); ['ET99'] exist only in the unpublished draft (version 3) of REGION — publish REGION first",
        SEED,
    );
    assert.equal(q.field, "regions");
    assert.match(problemText(q), /publish REGION first/);
});

test("Code and Label errors go to the dialog's own fields", () => {
    assert.deepEqual(explainSaveError("value_code TEFF is already used by value teff (G2P-CAT-409)", SEED)[0].field, "value_code");
    assert.deepEqual(explainSaveError("display is required for new value TEFF (G2P-CAT-400)", SEED)[0], {
        field: "display",
        label: "Label",
        message: "is required",
    });
});

test("API messages that span several lines are still understood", () => {
    const [p] = explainSaveError("value 'X': attributes invalid at seed_class: 'X' is not one of ['BASIC',\n 'CERTIFIED'] (G2P-CAT-400)", SEED);
    assert.equal(problemText(p), "Seed class must be one of: BASIC,\n CERTIFIED");
});

test("anything else is kept, without the error code", () => {
    assert.deepEqual(explainSaveError("list CROP has no open draft (G2P-CAT-404)", SEED), [
        { field: null, label: "", message: "list CROP has no open draft" },
    ]);
});

test("checks before saving: missing, type, range, allowed values, length", () => {
    const problems = checkEntryAttributes(SEED, {
        research_centre: "DDSSXX",
        isolation_distance: 1.5,
        yield: 120,
        seed_class: "OTHER",
        release_year: "20x5",
        crop: "",
    });
    assert.deepEqual(problems.map(problemText), [
        "Official name is required",
        "Research centre must be at most 5 characters",
        "Isolation Distance (m) must be a whole number",
        "Yield must be at most 100",
        "Seed class must be one of: BASIC, CERTIFIED",
    ]);
    assert.deepEqual(checkEntryAttributes(SEED, { official_name: "SDEW", isolation_distance: 0, release_year: "2025" }), []);
});

// Review of #33: the check must never block what the API (python-jsonschema) accepts.
test("never stricter than the server: [] and \"\" are present, unions accept each type, length counts code points", () => {
    const schema = {
        required: ["regions", "note"],
        properties: {
            regions: { type: "array", items: { type: "string" } },
            note: { type: "string" },
            initial: { type: "string", maxLength: 1 },
            size: { type: ["integer", "string"] },
            maybe: { type: ["number", "null"], minimum: 0 },
            code: { type: "string", pattern: "^[A-Z]+$" },
        },
    };
    assert.deepEqual(checkEntryAttributes(schema, { regions: [], note: "", initial: "😀", size: "large", maybe: null, code: "abc" }), []);
    assert.deepEqual(checkEntryAttributes(schema, { regions: [], note: "", size: 3 }), []);
    assert.deepEqual(checkEntryAttributes(schema, { regions: [], note: "", initial: "😀😀" }).map(problemText), [
        "Initial must be at most 1 characters",
    ]);
    assert.deepEqual(checkEntryAttributes(schema, { regions: [], note: "", size: true }).map(problemText), [
        "Size must be a whole number or text",
    ]);
    assert.deepEqual(checkEntryAttributes(schema, {}).map(problemText), ["Regions is required", "Note is required"]);
});

test("skipped fields and schemas without properties", () => {
    const schema = { required: ["certification_status"], properties: { certification_status: { enum: ["CERTIFIED"] } } };
    assert.deepEqual(checkEntryAttributes(schema, {}, ["certification_status"]), []);
    assert.deepEqual(checkEntryAttributes(null, { a: 1 }), []);
    assert.equal(fieldLabel(SEED, "no_title_field"), "No title field");
});

test("G2R-814: a new entry with a code in use names the entry it would overwrite", () => {
    assert.equal(
        duplicateCodeMessage("BREED_CATTLE_FOGERA", { display: "Fogera", status: "ACTIVE" }),
        'Code BREED_CATTLE_FOGERA is already used by "Fogera". Use a different code, or edit that entry instead.',
    );
    assert.equal(
        duplicateCodeMessage("OLD", { display: "Old breed", status: "RETIRED" }),
        'Code OLD is already used by "Old breed" (inactive). Use a different code, or make that entry active again.',
    );
    assert.equal(
        duplicateCodeMessage("X", { display: "X" }),
        "Code X is already used by another entry. Use a different code, or edit that entry instead.",
    );
});

test("the API's code-in-use errors (new or changed code) go under Code", () => {
    for (const raw of [
        "value_code TEFF is already used by value teff (G2P-CAT-409)",
        "value_code TEFF is already used in this list (G2P-CAT-409)",
    ]) {
        const [p] = explainSaveError(raw, SEED);
        assert.equal(p.field, "value_code");
        assert.equal(problemText(p), "Code TEFF is already used by another entry. Use a different code.");
    }
});

// G2R-812 follow-up: Label and Code are named in the list next to Save, before the schema fields.

test("a new entry with no label and no code lists both, Label first", () => {
    assert.deepEqual(ownFieldProblems(true, true), [
        { field: "display", label: "Label", message: "is required" },
        { field: "value_code", label: "Code", message: "is required" },
    ]);
});

test("a filled label and code add nothing to the list", () => {
    assert.deepEqual(ownFieldProblems(false, false), []);
    assert.deepEqual(ownFieldProblems(false, true), [{ field: "value_code", label: "Code", message: "is required" }]);
});
