// ATI colour theme for the Master Data UI.
//
// Upstream's colours are not one set of variables: most screens write the hex value in the
// class (bg-[#f4bb1b], text-[#ED7C22], ...). So the UI build runs this step after the overrides
// are copied in: every upstream brand colour below becomes its ATI palette colour, in upstream
// files and override files alike, and globals.css gets the ATI variables the sidebar uses.
//
// ATI palette (ATI COLOR PALETTE, "for use in all ATI printed materials and documents"):
//   Green 2 #009147, Orange #FAA819, Red #DB2727, Yellow #FFDB00,
//   Green 1 #91AC34, Soil #625641, Aqua Cyan #6FCCDD
// Two tones are derived from Green 2 and Yellow, because the palette colours alone do not give
// readable text: white on Green 2 is 4.1:1, under the 4.5:1 that normal-size text needs.
//   Green 2 dark  #00703A  (sidebar, primary buttons, headers: white on it 6.2:1)
//   Yellow dark   #E6C500  (hover of yellow buttons)
//   Green 2 deep  #00552C  (bottom of the sidebar gradient)
//
// Usage (in the UI build stage, from the app directory): node ati-theme.mjs
// Fails the build if upstream no longer uses the colours it maps, so an upstream restyle is
// noticed rather than leaving half the screens in the old colours.
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const ATI = {
  green2: "#009147",
  green2Dark: "#00703A",
  green2Deep: "#00552C",
  orange: "#FAA819",
  red: "#DB2727",
  yellow: "#FFDB00",
  yellowDark: "#E6C500",
  green1: "#91AC34",
  soil: "#625641",
  aquaCyan: "#6FCCDD",
};

// Upstream colour (lower case) -> ATI colour, by the role it plays upstream.
export const COLOUR_MAP = {
  // Yellow accent: primary action buttons (black text), chips, selected rows, active nav.
  "#f4bb1b": ATI.yellow,
  "#eabb13": ATI.yellow,
  // Its hover shades.
  "#e5ad10": ATI.yellowDark,
  "#e5a818": ATI.yellowDark,
  "#e0a800": ATI.yellowDark,
  // Orange: table headers, links, icons. Text on white, so the readable green.
  "#ed7c22": ATI.green2Dark,
  "#ef7c22": ATI.green2Dark,
  "#d46917": ATI.green2,
  // Focus rings and checkboxes.
  "#f7ba2d": ATI.green2,
  // Status colours.
  "#c0392b": ATI.red,
  "#dc3545": ATI.red,
  "#27ae60": ATI.green2,
  // Brand extras in globals.css.
  "#88498f": ATI.soil,
  "#2a477a": ATI.aquaCyan,
};

// The colours that must still be in upstream for this step to mean anything.
const REQUIRED = ["#f4bb1b", "#ed7c22"];

// Upstream's primary button is black; ATI's is green.
const BUTTON_FILE = "src/components/Button.tsx";
const BUTTON_PRIMARY_OLD = 'primary: "bg-black text-white hover:bg-gray-800"';
const BUTTON_PRIMARY_NEW = `primary: "bg-[${ATI.green2Dark}] text-white hover:bg-[${ATI.green2}]"`;

const CSS_FILE = "src/app/globals.css";
export const CSS_BLOCK = `
/* ATI theme (docker/ati-theme.mjs) */
:root {
  --color-ati-green: ${ATI.green2};
  --color-ati-green-dark: ${ATI.green2Dark};
  --color-ati-yellow: ${ATI.yellow};
  --color-ati-orange: ${ATI.orange};
  --color-ati-red: ${ATI.red};
  --color-ati-green-1: ${ATI.green1};
  --color-ati-soil: ${ATI.soil};
  --color-ati-aqua: ${ATI.aquaCyan};
  --color-sidebar: ${ATI.green2Dark};
  --color-sidebar-deep: ${ATI.green2Deep};
  /* Page background: a light tint of the ATI greens instead of upstream's flat grey. */
  --color-bg: #F3F6F1;
  --color-sidebar-active: ${ATI.yellow};
}
`;

const HEX = /#[0-9a-fA-F]{6}\b/g;

// Upstream also writes text in the accent yellow (the selected geography level, breadcrumbs,
// draft notices). ATI yellow on white is 1.3:1, unreadable, so yellow *text* becomes the dark
// green; yellow backgrounds and borders stay yellow.
const YELLOW_TEXT = /text-\(--color-yellow\)/g;
export const YELLOW_TEXT_TO = "text-(--color-ati-green-dark)";

/** The text with every mapped colour replaced, and how many were replaced, by old colour. */
export function recolour(text) {
  const counts = {};
  const out = text.replace(YELLOW_TEXT, () => {
    counts["text-(--color-yellow)"] = (counts["text-(--color-yellow)"] ?? 0) + 1;
    return YELLOW_TEXT_TO;
  }).replace(HEX, (hex) => {
    const to = COLOUR_MAP[hex.toLowerCase()];
    if (!to) return hex;
    counts[hex.toLowerCase()] = (counts[hex.toLowerCase()] ?? 0) + 1;
    return to;
  });
  return { text: out, counts };
}

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(tsx?|css)$/.test(name) ? [path] : [];
  });
}

function main() {
  const total = {};
  let files = 0;
  for (const file of sourceFiles("src")) {
    const { text, counts } = recolour(readFileSync(file, "utf8"));
    if (Object.keys(counts).length === 0) continue;
    writeFileSync(file, text);
    files += 1;
    for (const [hex, n] of Object.entries(counts)) total[hex] = (total[hex] ?? 0) + n;
  }
  const missing = REQUIRED.filter((hex) => !total[hex]);
  if (missing.length) {
    console.error(`ati-theme: upstream no longer uses ${missing.join(", ")}; update docker/ati-theme.mjs`);
    process.exit(1);
  }

  const button = readFileSync(BUTTON_FILE, "utf8");
  if (!button.includes(BUTTON_PRIMARY_OLD)) {
    console.error(`${BUTTON_FILE}: upstream's primary button changed; update docker/ati-theme.mjs`);
    process.exit(1);
  }
  writeFileSync(BUTTON_FILE, button.replace(BUTTON_PRIMARY_OLD, BUTTON_PRIMARY_NEW));

  writeFileSync(CSS_FILE, readFileSync(CSS_FILE, "utf8") + CSS_BLOCK);

  const summary = Object.entries(total).map(([hex, n]) => `${hex}x${n}`).join(" ");
  console.log(`ati-theme: ${files} files recoloured (${summary}); primary button and sidebar variables set`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
