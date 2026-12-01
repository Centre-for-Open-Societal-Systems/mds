// Catalog vs lookup classification used by All Catalogs, All Lookups, Home and the edit dialogs.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
    isCatalogDataset,
    isCropCatalogDataset,
    normalizeDatasetCode,
    resolveTableType,
} from "../../ui/overrides/src/features/catalogue/classification.ts";

test("explicit table_type wins over the dataset code", () => {
    assert.equal(resolveTableType({ list_id: "CROP_COMMODITY", table_type: "lookup" }), "lookup");
    assert.equal(resolveTableType({ list_id: "GENDER", table_type: "catalog" }), "catalog");
});

test("table_type is read case- and space-insensitively", () => {
    assert.equal(resolveTableType({ list_id: "GENDER", table_type: "  CATALOG " }), "catalog");
    assert.equal(resolveTableType({ list_id: "INPUT_CATALOG", table_type: "Lookup" }), "lookup");
});

test("without table_type, the four COSS catalogs default to catalog", () => {
    for (const code of ["CROP_COMMODITY", "SEED_VARIETY", "LIVESTOCK_BREED", "INPUT_CATALOG"]) {
        assert.equal(resolveTableType({ list_id: code }), "catalog", code);
        assert.equal(resolveTableType({ list_id: code, table_type: null }), "catalog", code);
    }
});

test("without table_type, every other list is a lookup", () => {
    for (const code of ["CROP_CATEGORY", "SEED_TYPE", "AGRO_ECOLOGICAL_ZONE", "LIVESTOCK_SPECIES", "GENDER"]) {
        assert.equal(resolveTableType({ list_id: code }), "lookup", code);
    }
});

test("an unknown table_type value falls back to the code default", () => {
    assert.equal(resolveTableType({ list_id: "SEED_VARIETY", table_type: "registry" }), "catalog");
    assert.equal(resolveTableType({ list_id: "GENDER", table_type: "registry" }), "lookup");
});

test("Group (domain) does not make a list a catalog", () => {
    // The old staging UI used domain as a fallback; this extension does not.
    const item = { list_id: "MY_LIST", domain: "crop" } as { list_id: string };
    assert.equal(resolveTableType(item), "lookup");
});

test("list_code is preferred over list_id and is normalised", () => {
    assert.equal(normalizeDatasetCode({ list_id: "x", list_code: " seed_variety " }), "SEED_VARIETY");
    assert.equal(normalizeDatasetCode({ list_id: "input_catalog" }), "INPUT_CATALOG");
    assert.equal(normalizeDatasetCode(null), "");
    assert.equal(resolveTableType({ list_id: "ignored", list_code: "livestock_breed" }), "catalog");
});

test("isCatalogDataset handles missing items", () => {
    assert.equal(isCatalogDataset(null), false);
    assert.equal(isCatalogDataset(undefined), false);
    assert.equal(isCatalogDataset({ list_id: "INPUT_CATALOG" }), true);
    assert.equal(isCatalogDataset({ list_id: "CROP_CATEGORY" }), false);
});

test("isCropCatalogDataset matches the ETH and legacy crop lists only", () => {
    assert.equal(isCropCatalogDataset({ list_id: "CROP_COMMODITY" }), true);
    assert.equal(isCropCatalogDataset({ list_id: "crop_catalog" }), true);
    assert.equal(isCropCatalogDataset({ list_id: "SEED_VARIETY" }), false);
    assert.equal(isCropCatalogDataset(null), false);
});
