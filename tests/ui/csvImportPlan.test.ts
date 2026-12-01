// CSV import: exact match against a list's fields, or schema creation for a fresh list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planCsvImport } from "../../ui/overrides/src/features/attributes/csvImport.ts";
import { CERTIFICATION_PROPERTY } from "../../ui/overrides/src/features/catalogue/certification.ts";

const CATALOG = { isCatalog: true, certificationProperty: CERTIFICATION_PROPERTY };
const SCHEMA = {
    type: "object",
    properties: {
        species: { type: "string" },
        breed_code: { type: "string" },
        in_national_standard: { type: "boolean" },
        certification_status: { type: "string", enum: ["CERTIFIED", "UNCERTIFIED", "PROVISIONAL"] },
    },
    additionalProperties: false,
};

test("list with fields: columns that match exactly are imported", () => {
    const csv = "code,display,species,breed_code,in_national_standard\nBREED_BORAN,Boran,CATTLE,BOR,true\n";
    const plan = planCsvImport(csv, SCHEMA, CATALOG);
    assert.equal(plan.createdSchema, null);
    assert.deepEqual(plan.values[0].attributes, {
        species: "CATTLE",
        breed_code: "BOR",
        in_national_standard: true,
        certification_status: "UNCERTIFIED",
    });
});

test("list with fields: a column not in the schema stops the import", () => {
    const csv = "code,display,species,breed_code,in_national_standard,colour\nB,Boran,CATTLE,BOR,true,red\n";
    assert.throws(() => planCsvImport(csv, SCHEMA, CATALOG), /not in the schema: colour/);
});

test("list with fields: a schema field missing from the CSV stops the import", () => {
    const csv = "code,display,species\nB,Boran,CATTLE\n";
    assert.throws(() => planCsvImport(csv, SCHEMA, CATALOG), /missing from the CSV: breed_code, in_national_standard/);
});

test("list with fields: names must match exactly (no case or space folding)", () => {
    const csv = "code,display,Species,breed_code,in_national_standard\nB,Boran,CATTLE,BOR,true\n";
    assert.throws(() => planCsvImport(csv, SCHEMA, CATALOG), /not in the schema: Species.*missing from the CSV: species/);
});

test("certification_status may be left out or given in any letter case", () => {
    const csv = "code,display,species,breed_code,in_national_standard,certification_status\nA,A,CATTLE,X,false,certified\nB,B,CATTLE,Y,false,\n";
    const plan = planCsvImport(csv, SCHEMA, CATALOG);
    assert.equal(plan.values[0].attributes?.certification_status, "CERTIFIED");
    assert.equal(plan.values[1].attributes?.certification_status, "UNCERTIFIED");
});

test("an mds_id column is ignored (the database assigns it)", () => {
    const csv = "code,display,mds_id,species,breed_code,in_national_standard\nA,A,LB-9,CATTLE,X,false\n";
    const plan = planCsvImport(csv, SCHEMA, CATALOG);
    assert.equal(plan.values[0].attributes?.mds_id, undefined);
});

test("fresh catalog: the CSV columns become the schema, typed from the values", () => {
    const csv = [
        "code,display,Trade Name,Recommended Dosage,License No,in_stock,price",
        "FERT-UREA,Urea,Urea 46-0-0,100 kg/ha,0012,true,10.5",
        "FERT-DAP,DAP,DAP 18-46-0,100 kg/ha,0013,false,12",
    ].join("\n");
    const plan = planCsvImport(csv, null, CATALOG);
    assert.deepEqual(Object.keys(plan.createdSchema!.properties), [
        "trade_name", "recommended_dosage", "license_no", "in_stock", "price", "certification_status",
    ]);
    const p = plan.createdSchema!.properties;
    assert.deepEqual(p.trade_name, { type: "string", title: "Trade Name" });
    assert.equal(p.license_no.type, "string", "leading zeros keep a code as text");
    assert.equal(p.in_stock.type, "boolean");
    assert.equal(p.price.type, "number");
    assert.equal(p.certification_status.default, "UNCERTIFIED");
    assert.deepEqual(plan.values[0].attributes, {
        trade_name: "Urea 46-0-0", recommended_dosage: "100 kg/ha", license_no: "0012",
        in_stock: true, price: 10.5, certification_status: "UNCERTIFIED",
    });
});

test("fresh catalog whose schema only has certification_status still gets the CSV's fields", () => {
    const schema = { type: "object", properties: { certification_status: CERTIFICATION_PROPERTY } };
    const plan = planCsvImport("code,display,manufacturer\nA,A,Yara\n", schema, CATALOG);
    assert.deepEqual(Object.keys(plan.createdSchema!.properties), ["certification_status", "manufacturer"]);
});

test("fresh lookup: no certification, and no schema when there are no field columns", () => {
    const withFields = planCsvImport("code,display,years\nA,A,3\n", null, { isCatalog: false });
    assert.deepEqual(withFields.createdSchema, { type: "object", properties: { years: { type: "integer", title: "years" } } });
    assert.deepEqual(withFields.values[0].attributes, { years: 3 });
    const plain = planCsvImport("code,display\nA,A\n", null, { isCatalog: false });
    assert.equal(plain.createdSchema, null);
    assert.equal(plain.values[0].attributes, undefined);
});

test("errors: duplicate or blank column names", () => {
    assert.throws(() => planCsvImport("code,display,Trade Name,trade_name\nA,A,x,y\n", null, CATALOG), /appears twice/);
    assert.throws(() => planCsvImport("code,display,,x\nA,A,1,2\n", null, CATALOG), /has no header/);
});
