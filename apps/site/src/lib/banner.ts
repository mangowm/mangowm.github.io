import type { Node } from "takumi-js";
import { container, em, text } from "takumi-js/helpers";

export const BANNER_WIDTH = 1920;
export const BANNER_HEIGHT = 1080;

// 9.5vw × 1920px = 182.4px, capped at the footer's 9rem × 16px = 144px.
const FONT_SIZE = 345;

// Measured against the footer lockup at this font size, in canvas pixels.
const BASELINE = 622.5;
const DX = -4.54;

// The footer uses 0.631em for the fruit box and 0.489em for the "o" advance.
const SLOT = 0.48947;
const MARK = 0.63132;
// The SVG fruit axis is -32.93deg; -57.07deg makes it vertical.
const MARK_X = 0.2;
const MARK_Y = -0.35553;
const ROTATION = -57.07;

export const BANNER_FIELDS = ["black", "cream"] as const;
export type BannerField = (typeof BANNER_FIELDS)[number];

export const BANNER_MARKS = ["color", "mono"] as const;
export type BannerMark = (typeof BANNER_MARKS)[number];

export const BANNER_FORMATS = ["webp", "png"] as const;
export type BannerFormat = (typeof BANNER_FORMATS)[number];

export const BANNER_FIELD_LABELS: Record<BannerField, string> = {
  black: "Black",
  cream: "Cream",
};

export const BANNER_MARK_LABELS: Record<BannerMark, string> = {
  color: "Color",
  mono: "Mono",
};

const PALETTE: Record<BannerField, { background: string; ink: string }> = {
  black: { background: "oklch(0.13 0.008 74)", ink: "oklch(0.95 0.03 86)" },
  cream: { background: "oklch(0.94 0.04 86)", ink: "oklch(0.24 0.03 68)" },
};

export function bannerFilename(field: BannerField, mark: BannerMark, format: BannerFormat): string {
  return `mangowm-16x9-${field}-${mark}.${format}`;
}

export function bannerTree(field: BannerField, mark: BannerMark, logo: string): Node {
  const { background, ink } = PALETTE[field];

  return container({
    style: {
      position: "relative",
      width: BANNER_WIDTH,
      height: BANNER_HEIGHT,
      overflow: "hidden",
      backgroundColor: background,
    },
    children: [
      container({
        style: {
          position: "absolute",
          left: `calc(50% + ${DX}px)`,
          top: BASELINE,
          transform: "translateX(-50%) translateY(-0.8em)",
          display: "flex",
          alignItems: "baseline",
          fontFamily: "Bricolage Grotesque",
          fontSize: FONT_SIZE,
          fontWeight: 700,
          lineHeight: 1,
          letterSpacing: em(-0.02),
          whiteSpace: "nowrap",
          color: ink,
        },
        children: [
          text("mang"),
          container({
            style: { position: "relative", width: em(SLOT), height: 0 },
            children: [markNode(logo, ink, mark === "mono")],
          }),
          text("wm"),
        ],
      }),
    ],
  });
}

function markNode(logo: string, ink: string, mono: boolean): Node {
  return container({
    style: {
      position: "absolute",
      left: em(MARK_X),
      top: em(MARK_Y),
      width: em(MARK),
      height: em(MARK),
      transform: `translate(-50%, -50%) rotate(${ROTATION}deg)`,
      ...(mono
        ? {
            backgroundColor: ink,
            maskImage: `url("${logo}")`,
            maskSize: "contain",
            maskRepeat: "no-repeat",
            maskPosition: "center",
          }
        : {
            backgroundImage: `url("${logo}")`,
            backgroundSize: "contain",
            backgroundRepeat: "no-repeat",
            backgroundPosition: "center",
          }),
    },
  });
}

export function bannerAltText(field: BannerField, mark: BannerMark): string {
  return `mangowm banner, ${BANNER_FIELD_LABELS[field].toLowerCase()} field, ${BANNER_MARK_LABELS[
    mark
  ].toLowerCase()} mark`;
}
