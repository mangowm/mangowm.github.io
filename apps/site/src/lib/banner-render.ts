import logoRaw from "@mangowm/assets/logos/mangowm.svg?raw";
import {
  bannerTree,
  BANNER_HEIGHT,
  BANNER_WIDTH,
  type BannerField,
  type BannerFormat,
  type BannerMark,
} from "./banner";

const FONT_URL = "/fonts/bricolage-grotesque-latin-opsz-700.woff2";
const LOGO = `data:image/svg+xml,${encodeURIComponent(logoRaw)}`;

let engine: Promise<typeof import("takumi-js")> | undefined;
let font: Promise<ArrayBuffer> | undefined;

function loadEngine() {
  engine ??= import("takumi-js");
  return engine;
}

function loadFont() {
  font ??= fetch(FONT_URL).then((response) => {
    if (!response.ok) throw new Error(`Font request failed: ${response.status}`);
    return response.arrayBuffer();
  });
  return font;
}

export interface RenderBannerOptions {
  field: BannerField;
  mark: BannerMark;
  format?: BannerFormat;
}

export async function renderBanner({
  field,
  mark,
  format = "webp",
}: RenderBannerOptions): Promise<Blob> {
  const [{ render }, fontData] = await Promise.all([loadEngine(), loadFont()]);

  const tree = bannerTree(field, mark, LOGO);
  const fonts = [{ name: "Bricolage Grotesque", data: fontData, weight: 700 }];
  const dimensions = { width: BANNER_WIDTH, height: BANNER_HEIGHT, fonts };
  const bytes =
    format === "webp"
      ? await render(tree, { ...dimensions, format, lossless: true })
      : await render(tree, { ...dimensions, format: "png" });

  return new Blob([bytes], { type: `image/${format}` });
}
