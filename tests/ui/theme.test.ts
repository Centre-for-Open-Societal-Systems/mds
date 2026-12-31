// ATI colour theme applied to the UI at build time (docker/ati-theme.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error: plain ESM build script, no type declarations
import { ATI, COLOUR_MAP, CSS_BLOCK, recolour } from "../../docker/ati-theme.mjs";

const PALETTE = ["#009147", "#FAA819", "#DB2727", "#FFDB00", "#91AC34", "#625641", "#6FCCDD"];

function luminance(hex: string): number {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

test("the palette is the ATI palette", () => {
    for (const hex of PALETTE) assert.ok(Object.values(ATI).includes(hex), hex);
});

test("every upstream brand colour maps to an ATI colour", () => {
    for (const [from, to] of Object.entries(COLOUR_MAP)) {
        assert.ok(Object.values(ATI).includes(to as string), `${from} -> ${to}`);
    }
});

test("recolour replaces mapped colours in any case and leaves others", () => {
    const { text, counts } = recolour('a bg-[#f4bb1b]/15 text-[#ED7C22] hover:bg-[#e5ad10] border-[#123456]');
    assert.equal(text, `a bg-[${ATI.yellow}]/15 text-[${ATI.green2Dark}] hover:bg-[${ATI.yellowDark}] border-[#123456]`);
    assert.deepEqual(counts, { "#f4bb1b": 1, "#ed7c22": 1, "#e5ad10": 1 });
});

test("yellow text becomes dark green; yellow backgrounds stay", () => {
    const { text } = recolour('a bg-(--color-yellow)/20 text-(--color-yellow) hover:text-(--color-yellow)');
    assert.equal(text, 'a bg-(--color-yellow)/20 text-(--color-ati-green-dark) hover:text-(--color-ati-green-dark)');
});

test("text stays readable (WCAG AA 4.5:1)", () => {
    assert.ok(contrast("#FFFFFF", ATI.green2Dark) >= 4.5, "white text on sidebar and primary buttons");
    assert.ok(contrast(ATI.yellow, ATI.green2Dark) >= 4.5, "active nav item on sidebar");
    assert.ok(contrast("#000000", ATI.yellow) >= 4.5, "black text on yellow buttons");
    assert.ok(contrast("#000000", ATI.yellowDark) >= 4.5, "black text on hovered yellow buttons");
    assert.ok(contrast(ATI.green2Dark, "#FFFFFF") >= 4.5, "green headers and links on white");
});

test("globals.css gets the sidebar variables the layout uses", () => {
    assert.match(CSS_BLOCK, /--color-sidebar: #00703A;/);
    assert.match(CSS_BLOCK, /--color-sidebar-active: #FFDB00;/);
});
