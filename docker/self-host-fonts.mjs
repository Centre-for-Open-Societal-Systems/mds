// Swap upstream's next/font/google Roboto for the @fontsource/roboto package,
// so `next build` never downloads from fonts.googleapis.com. The CI agents
// can't always reach Google Fonts, and the UI build failed when they couldn't.
// The weights and the latin subset are the ones upstream asks Google for.
// globals.css already names "Roboto" as the body font, so the page looks the same.
//
// Usage (in the UI build stage, from the app directory): node self-host-fonts.mjs
// Fails the build if upstream's layout no longer matches, so a change upstream
// is noticed rather than silently going back to Google Fonts.
import { readFileSync, writeFileSync } from "node:fs";

const file = "src/app/[locale]/layout.tsx";
let src = readFileSync(file, "utf8");

const importLine = 'import { Roboto } from "next/font/google";';
const callRe = /const roboto = Roboto\(\{[^}]*\}\);/;
const weights = ["300", "400", "500", "700"];

if (!src.includes(importLine) || !callRe.test(src)) {
  console.error(`${file}: the upstream Roboto setup changed; update docker/self-host-fonts.mjs`);
  process.exit(1);
}

src = src
  .replace(importLine, weights.map((w) => `import "@fontsource/roboto/latin-${w}.css";`).join("\n"))
  .replace(callRe, 'const roboto = { className: "" };');

if (src.includes("next/font/google")) {
  console.error(`${file}: still imports next/font/google`);
  process.exit(1);
}
writeFileSync(file, src);
console.log(`${file}: Roboto ${weights.join("/")} now served from @fontsource/roboto`);
