import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "takumi-js";
import { bannerTree, BANNER_HEIGHT, BANNER_WIDTH } from "../src/lib/banner.ts";

const require = createRequire(import.meta.url);
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const [logo, font] = await Promise.all([
  readFile(require.resolve("@mangowm/assets/logos/mangowm.svg"), "utf8"),
  readFile(resolve(appDir, "public/fonts/bricolage-grotesque-latin-opsz-700.woff2")),
]);

const image = await render(bannerTree("black", "color", svgDataUri(logo)), {
  width: BANNER_WIDTH,
  height: BANNER_HEIGHT,
  format: "webp",
  lossless: true,
  fonts: [{ name: "Bricolage Grotesque", data: font, weight: 700 }],
});

const output = resolve(appDir, "public/banner.webp");
await writeFile(output, image);
console.log(`Generated ${output}`);

function svgDataUri(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
