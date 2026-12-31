// New catalogue / lookup: a Label is required and no code is invented (G2R-889).
import { test } from "node:test";
import assert from "node:assert/strict";
import { codeFromLabel, newListCode, newListProblems } from "../../ui/overrides/src/features/attributes/listCreate.ts";

test("the code is derived from the label", () => {
    assert.equal(codeFromLabel("Crop Variety"), "CROP_VARIETY");
    assert.equal(codeFromLabel("  Water source / type  "), "WATER_SOURCE_TYPE");
    assert.equal(codeFromLabel("ቀበሌ"), "");
});

test("a typed code wins over the derived one", () => {
    assert.equal(newListCode("Crop Variety", "SEED_VARIETY"), "SEED_VARIETY");
    assert.equal(newListCode("Crop Variety", "  "), "CROP_VARIETY");
});

test("nothing typed: label and code are both required, no CAT_ code is made up", () => {
    assert.deepEqual(newListProblems("", ""), { label: "required", code: "required" });
    assert.equal(newListCode("", ""), "");
});

test("a code without a label is still refused", () => {
    assert.deepEqual(newListProblems("", "MY_LIST"), { label: "required" });
});

test("a label that gives no code (e.g. only Amharic) needs a typed code", () => {
    assert.deepEqual(newListProblems("ቀበሌ", ""), { code: "required" });
    assert.deepEqual(newListProblems("ቀበሌ", "KEBELE_TYPE"), {});
});

test("label alone is enough", () => {
    assert.deepEqual(newListProblems("Crop Variety", ""), {});
});
