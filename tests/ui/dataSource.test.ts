// "Data Source" label shown on list and geography version pages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveDataSource } from "../../ui/overrides/src/features/catalogue/dataSource.ts";

const v = (over: Record<string, unknown>) => ({ version_no: 2, change_note: null, created_by: null, created_by_name: null, ...over }) as any;

test("no version: owner org or seed default", () => {
    assert.equal(deriveDataSource(null), "System Seed");
    assert.equal(deriveDataSource(null, { isGeo: true }), "OpenAgriNet Ethiopia Country Pack");
    assert.equal(deriveDataSource(undefined, { ownerOrg: "EthioSeed" }), "Ethioseed");
});

test("Ethioseed note or actor", () => {
    assert.equal(deriveDataSource(v({ version_no: 1, change_note: "Ethioseed load" })), "Ethioseed (Initial Seed)");
    assert.equal(deriveDataSource(v({ created_by_name: "ethioseed-sync" })), "Ethioseed API Sync");
});

test("CSV import and API sync notes", () => {
    assert.equal(deriveDataSource(v({ change_note: "CSV import", created_by_name: "megha" })), "CSV Import (megha)");
    assert.equal(deriveDataSource(v({ change_note: "bulk import" })), "CSV / Bulk Import");
    assert.equal(deriveDataSource(v({ change_note: "nightly sync", created_by: "bot" })), "External API Sync (bot)");
});

test("version 1 without an actor is the initial seed", () => {
    assert.equal(deriveDataSource(v({ version_no: 1 })), "Initial Seed / System Import");
    assert.equal(deriveDataSource(v({ version_no: 1 }), { isGeo: true }), "OpenAgriNet Ethiopia Country Pack (CSA)");
});

test("anything else with an actor is a manual UI entry", () => {
    assert.equal(deriveDataSource(v({ created_by_name: "Standalone Admin" })), "Manual Entry (UI — Standalone Admin)");
    assert.equal(deriveDataSource(v({})), "System Import");
});
