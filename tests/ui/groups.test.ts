// Group suggestions in the catalogue/lookup settings dialog.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_GROUPS, groupKey, groupOptions } from "../../ui/overrides/src/features/catalogue/groups.ts";

test("no lists: only the defaults, core first", () => {
    assert.deepEqual(groupOptions([]), ["core", "agriculture"]);
    assert.deepEqual(DEFAULT_GROUPS, ["core", "agriculture"]);
});

test("every group in use is offered, once, normalised, core first then alphabetical", () => {
    const lists = [
        { domain: "Seed" },
        { domain: "crop" },
        { domain: " livestock " },
        { domain: "crop" },
        { domain: "core" },
        { domain: null },
        { domain: "" },
        {},
    ];
    assert.deepEqual(groupOptions(lists), ["core", "agriculture", "crop", "livestock", "seed"]);
});

test("a group created on any list shows up for the next one", () => {
    assert.ok(groupOptions([{ domain: "fertilizer" }]).includes("fertilizer"));
});

test("groupKey matches how the dialog saves the group", () => {
    assert.equal(groupKey("  Livestock "), "livestock");
    assert.equal(groupKey(null), "");
});
