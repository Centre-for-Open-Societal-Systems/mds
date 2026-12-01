// Certification Status dropdown and table badge.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    CERTIFICATION_PROPERTY,
    certificationLabel,
    certificationOptions,
    certificationState,
    initialCertification,
    matchCertification,
} from "../../ui/overrides/src/features/catalogue/certification.ts";

test("options come from the schema enum, else the standard upper-case three", () => {
    assert.deepEqual(certificationOptions(null), ["CERTIFIED", "UNCERTIFIED", "PROVISIONAL"]);
    assert.deepEqual(certificationOptions({ certification_status: { type: "string" } }), ["CERTIFIED", "UNCERTIFIED", "PROVISIONAL"]);
    assert.deepEqual(
        certificationOptions({ certification_status: { enum: ["Certified", "Uncertified"] } }),
        ["Certified", "Uncertified"],
    );
    assert.deepEqual(certificationOptions({ certification_status: { enum: [] } }), ["CERTIFIED", "UNCERTIFIED", "PROVISIONAL"]);
});

test("any spelling reads as the same state", () => {
    assert.equal(certificationState("CERTIFIED"), "certified");
    assert.equal(certificationState(" Certified "), "certified");
    assert.equal(certificationState("uncertified"), "uncertified");
    assert.equal(certificationState("PROVISIONAL"), "provisional");
    assert.equal(certificationState(""), "unknown");
    assert.equal(certificationState(undefined), "unknown");
});

test("labels are friendly whatever the stored spelling", () => {
    assert.equal(certificationLabel("CERTIFIED"), "Certified");
    assert.equal(certificationLabel("Uncertified"), "Uncertified");
    assert.equal(certificationLabel("PROVISIONAL"), "Provisional");
    assert.equal(certificationLabel("pending"), "pending");
    assert.equal(certificationLabel(null), "—");
});

test("new values start uncertified, existing values without a status start certified", () => {
    const opts = ["CERTIFIED", "UNCERTIFIED", "PROVISIONAL"];
    assert.equal(initialCertification(opts, undefined, "add"), "UNCERTIFIED");
    assert.equal(initialCertification(opts, undefined, "edit"), "CERTIFIED");
});

test("an existing value is matched to the option with the schema's spelling", () => {
    // Old data "Certified" on an upper-case schema is saved back as "CERTIFIED".
    assert.equal(initialCertification(["CERTIFIED", "UNCERTIFIED", "PROVISIONAL"], "Certified", "edit"), "CERTIFIED");
    assert.equal(initialCertification(["Certified", "Uncertified"], "UNCERTIFIED", "edit"), "Uncertified");
    assert.equal(initialCertification(["CERTIFIED", "UNCERTIFIED"], "pending", "edit"), "pending");
});

test("catalog field definition: three values, new entries UNCERTIFIED", () => {
    assert.deepEqual(CERTIFICATION_PROPERTY.enum, ["CERTIFIED", "UNCERTIFIED", "PROVISIONAL"]);
    assert.equal(CERTIFICATION_PROPERTY.default, "UNCERTIFIED");
});

test("matchCertification maps any spelling to the schema's option", () => {
    assert.equal(matchCertification("certified", ["CERTIFIED", "UNCERTIFIED"]), "CERTIFIED");
    assert.equal(matchCertification("UNCERTIFIED", ["Certified", "Uncertified"]), "Uncertified");
    assert.equal(matchCertification("pending", ["CERTIFIED"]), "pending");
});
