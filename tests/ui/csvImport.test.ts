// CSV parsing used by the "Import CSV" dialog on a list draft.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildImportValues, parseCSVLine } from "../../ui/overrides/src/features/attributes/csvImport.ts";

test("parseCSVLine splits and trims plain cells", () => {
    assert.deepEqual(parseCSVLine("a, b ,c"), ["a", "b", "c"]);
    assert.deepEqual(parseCSVLine("a,,c,"), ["a", "", "c", ""]);
});

test("parseCSVLine keeps commas inside double or single quotes", () => {
    assert.deepEqual(parseCSVLine('X,"Wheat, Teff",1'), ["X", "Wheat, Teff", "1"]);
    assert.deepEqual(parseCSVLine("X,'Wheat, Teff',1"), ["X", "Wheat, Teff", "1"]);
});

test("parseCSVLine reads a doubled quote as one literal quote", () => {
    assert.deepEqual(parseCSVLine('X,"say ""hi""",1'), ["X", 'say "hi"', "1"]);
});

test("parseCSVLine: a lone apostrophe opens a quote (known limitation)", () => {
    // Unquoted, "farmer's" swallows the following comma, so the row loses a column
    // (the import reports such a row). Put the cell in double quotes: "farmer's choice".
    assert.deepEqual(parseCSVLine("X,farmer's choice,1"), ["X", "farmers choice,1"]);
    assert.deepEqual(parseCSVLine(`X,'farmer''s choice',1`), ["X", "farmer's choice", "1"]);
});

test("parseCSVLine: only the quote that opened a cell closes it", () => {
    assert.deepEqual(parseCSVLine(`X,"farmer's choice",1`), ["X", "farmer's choice", "1"]);
    assert.deepEqual(parseCSVLine(`A,"ATI's sheet gives 30 Feb, stored as 28 Feb.",2`), ["A", "ATI's sheet gives 30 Feb, stored as 28 Feb.", "2"]);
    assert.deepEqual(parseCSVLine(`A,'say "hi", then go',2`), ["A", 'say "hi", then go', "2"]);
});

test("code and display columns map to value_code and display", () => {
    const rows = buildImportValues("value_code,display\nFERT-UREA,Urea 46-0-0\n");
    assert.deepEqual(rows, [
        { value_code: "FERT-UREA", display: "Urea 46-0-0", parent_code: undefined, sort_order: 1, status: "ACTIVE", attributes: undefined },
    ]);
});

test("header aliases are accepted and matched case-insensitively", () => {
    const rows = buildImportValues("Code,Name,Parent,Sort\nA,Alpha,P1,7\n");
    assert.equal(rows[0].value_code, "A");
    assert.equal(rows[0].display, "Alpha");
    assert.equal(rows[0].parent_code, "P1");
    assert.equal(rows[0].sort_order, 7);
});

test("display falls back to the code, sort_order to the row number", () => {
    const rows = buildImportValues("code,display,sort_order\nA,,\nB,Bee,abc\n");
    assert.equal(rows[0].display, "A");
    assert.equal(rows[0].sort_order, 1);
    assert.equal(rows[1].display, "Bee");
    assert.equal(rows[1].sort_order, 2, "a non-numeric sort_order falls back to the row number");
});

test("other columns become attributes, typed from the list schema", () => {
    const schema = {
        isolation_distance: { type: "integer" },
        ratio: { type: "number" },
        in_national_standard: { type: "boolean" },
        in_etlits_registry: { type: "boolean" },
        es_code: { type: "string" },
    };
    const csv = [
        "code,display,isolation_distance,ratio,in_national_standard,in_etlits_registry,es_code,unknown_col",
        "CROP_MAIZE,Maize,300,0.5,TRUE,0,1,extra",
    ].join("\n");
    const [row] = buildImportValues(csv, schema);
    assert.deepEqual(row.attributes, {
        isolation_distance: 300,
        ratio: 0.5,
        in_national_standard: true,
        in_etlits_registry: false,
        es_code: "1",
        unknown_col: "extra",
    });
});

test("a non-numeric value in a numeric column is kept as text", () => {
    const [row] = buildImportValues("code,isolation_distance\nA,n/a\n", { isolation_distance: { type: "integer" } });
    assert.deepEqual(row.attributes, { isolation_distance: "n/a" });
});

test("empty cells are not sent as attributes", () => {
    const [row] = buildImportValues("code,display,es_code,known_for\nA,Alpha,,\n");
    assert.equal(row.attributes, undefined);
});

test("attribute keys keep the header exactly as written", () => {
    // Only the standard columns are matched loosely; an attribute header must match the schema key.
    const [row] = buildImportValues("code,Es Code\nA,1\n", { es_code: { type: "string" } });
    assert.deepEqual(row.attributes, { "Es Code": "1" });
});

test("rows with an empty code and blank lines are skipped; CRLF works", () => {
    const rows = buildImportValues("code,display\r\nA,Alpha\r\n\r\n,NoCode\r\nB,Beta\r\n");
    assert.deepEqual(rows.map((r) => r.value_code), ["A", "B"]);
    // Blank lines are dropped before numbering; the skipped no-code row still counts.
    assert.equal(rows[1].sort_order, 3);
});

test("errors: missing code column, header only, no usable rows", () => {
    assert.throws(() => buildImportValues("name,display\nA,Alpha\n"), /must have a "code" or "value_code" column/);
    assert.throws(() => buildImportValues("code,display\n"), /at least a header row and one data row/);
    assert.throws(() => buildImportValues("code,display\n,Alpha\n"), /No valid data rows/);
});
