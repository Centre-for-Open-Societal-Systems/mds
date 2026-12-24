// Geography levels are shown by their display name, not their key (G2R-889).
import { test } from "node:test";
import assert from "node:assert/strict";
import { getLevelLabel } from "../../ui/overrides/src/features/geo/utils/geoHierarchy.ts";

const level = (over: Record<string, unknown>) => ({ level_id: "l1", level_mnemonic: "region", parent_level_id: "l0", ...over }) as any;

test("the display name is shown when the level has one", () => {
    assert.equal(getLevelLabel(level({ display: "Region" })), "Region");
});

test("no display name: the key, then the id, then the fallback", () => {
    assert.equal(getLevelLabel(level({ display: null })), "region");
    assert.equal(getLevelLabel(level({ display: "  " })), "region");
    assert.equal(getLevelLabel(level({ display: null, level_mnemonic: "" })), "l1");
    assert.equal(getLevelLabel(undefined), "Level");
});
