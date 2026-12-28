// CSV import: every row checked before anything is sent, a template per list, a problem list.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    csvProblemReport,
    csvTemplate,
    planCsvImport,
    reviewCsvImport,
} from "../../ui/overrides/src/features/attributes/csvImport.ts";
import { checkEntryAttributes } from "../../ui/overrides/src/features/catalogue/entryErrors.ts";
import { CERTIFICATION_PROPERTY } from "../../ui/overrides/src/features/catalogue/certification.ts";

const SCHEMA = {
    type: "object",
    required: ["crop"],
    properties: {
        crop: { type: "string", title: "Crop", "x-list-ref": "CROP_COMMODITY" },
        release_year: { type: "integer", title: "Release year", minimum: 1950, maximum: 2100 },
        in_stock: { type: "boolean", title: "In stock" },
        certification_status: CERTIFICATION_PROPERTY,
    },
    additionalProperties: false,
};
const CATALOG = { isCatalog: true, certificationProperty: CERTIFICATION_PROPERTY };

function review(csv: string, schema: any = SCHEMA, options: any = CATALOG) {
    const plan = planCsvImport(csv, schema, options);
    return reviewCsvImport(plan, schema, checkEntryAttributes);
}

test("good rows are ready; problems name the file line, blank lines included", () => {
    const csv = [
        "code,display,crop,release_year,in_stock",
        "V1,Quncho,teff,2006,yes",
        "",
        "V2,Kuncho,teff,old,no",
        ",No code,teff,2001,yes",
        "V3,,teff,2001,yes",
        "V4,Dursi,teff,1900,maybe",
        "V1,Again,teff,2010,no",
    ].join("\n");
    const r = review(csv);
    assert.deepEqual(r.ready.map((v) => v.value_code), ["V1"]);
    assert.deepEqual(r.readyLines, [2]);
    assert.deepEqual(r.ready[0].attributes, { crop: "teff", release_year: 2006, in_stock: true, certification_status: "UNCERTIFIED" });
    assert.deepEqual(r.problems, [
        { line: 4, code: "V2", problems: ["Release year must be a whole number"] },
        { line: 5, code: "", problems: ["Code is empty"] },
        { line: 6, code: "V3", problems: ["Label is empty"] },
        { line: 7, code: "V4", problems: ["Release year must be at least 1950", "In stock must be Yes or No"] },
        { line: 8, code: "V1", problems: ["Code V1 is already on line 2"] },
    ]);
});

test("a required field left empty, a value outside the allowed list, too many cells", () => {
    const csv = [
        "code,display,crop,release_year,in_stock,certification_status",
        "A,Alpha,,2000,true,",
        "B,Beta,teff,2000,true,approved",
        "C,Gamma,teff,2000,true,,extra",
    ].join("\n");
    const r = review(csv);
    assert.equal(r.ready.length, 0);
    assert.deepEqual(r.problems.map((p) => [p.line, p.code]), [[2, "A"], [3, "B"], [4, "C"]]);
    assert.deepEqual(r.problems[0].problems, ["Crop is required"]);
    assert.match(r.problems[1].problems[0], /^Certification Status must be one of: CERTIFIED, UNCERTIFIED, PROVISIONAL$/);
    assert.match(r.problems[2].problems[0], /has 7 cells but the header has 6 columns/);
});

test("without a label column the code is the label; a fresh list is checked against the schema the CSV makes", () => {
    const r = review("code,years\nA,3\nB,4\n", null, { isCatalog: false });
    assert.deepEqual(r.ready.map((v) => [v.value_code, v.display, v.attributes]), [["A", "A", { years: 3 }], ["B", "B", { years: 4 }]]);
    assert.deepEqual(r.problems, []);
});

test("a file whose rows all have problems is reported, not refused", () => {
    const r = review("code,display\n,Alpha\nB,\n", null, { isCatalog: false });
    assert.equal(r.ready.length, 0);
    assert.deepEqual(r.problems.map((p) => p.problems[0]), ["Code is empty", "Label is empty"]);
});

test("template: the list's own columns, parent_code for a hierarchy, certification for a catalog", () => {
    assert.equal(csvTemplate(SCHEMA, { isCatalog: true }), "code,display,sort_order,crop,release_year,in_stock,certification_status\n");
    assert.equal(csvTemplate(null, { hierarchical: true }), "code,display,parent_code,sort_order\n");
    const plan = planCsvImport(csvTemplate(SCHEMA, { isCatalog: true }) + "X,Ex,teff,2000,true,certified\n", SCHEMA, CATALOG);
    assert.equal(plan.values.length, 1, "a filled-in template imports as it is");
});

test("problem list CSV: one line per row, cells quoted where needed", () => {
    const text = csvProblemReport([
        { line: 4, code: "V2", problems: ["Release year must be a whole number"] },
        { line: 7, code: "V,4", problems: ["a", 'say "x"'] },
    ]);
    assert.equal(text, 'line,code,problem\n4,V2,Release year must be a whole number\n7,"V,4","a; say ""x"""\n');
});
