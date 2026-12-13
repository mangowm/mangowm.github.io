import { render, type RenderOptions } from "takumi-js";
import {
  container,
  googleFonts,
  image,
  text,
  type ContainerNode,
  type FetchOptions,
  type FontSubset,
  type GoogleFontFamily,
  type ImageNode,
  type Node,
} from "takumi-js/helpers";
import { post, postFiles } from "./discord.ts";

const CARD_WIDTH = 800;
const CARD_HEIGHT = 240;

const COLORS = {
  background: "#090705",
  ink: "#f7eed8",
  muted: "rgba(247,238,216,0.56)",
  accent: "#ffba1d",
  ring: "rgba(247,238,216,0.16)",
};

const IMAGES: FetchOptions & { throwOnError: boolean } = {
  timeout: 3000,
  maxBytes: 2 * 1024 * 1024,
  allowUrl: (url) => {
    try {
      const host = new URL(url).hostname;
      return host === "cdn.discordapp.com" || host === "cdn.jsdelivr.net";
    } catch {
      return false;
    }
  },
  throwOnError: false,
};

const BODY_FONT = "Geist";
const DISPLAY_FONT = "Bricolage Grotesque";
const MONO_FONT = "Geist Mono";

const NOTO_FONTS = [
  "Noto Sans",
  "Noto Sans JP",
  "Noto Sans KR",
  "Noto Sans SC",
  "Noto Sans TC",
  "Noto Sans Arabic",
  "Noto Sans Hebrew",
  "Noto Sans Thai",
  "Noto Sans Devanagari",
] as const;

const FONT_FAMILIES: readonly string[] = [BODY_FONT, ...NOTO_FONTS];

export const FONT_FAMILY = FONT_FAMILIES.join(", ");
export const DISPLAY_FAMILY = [DISPLAY_FONT, ...FONT_FAMILIES].join(", ");
export const MONO_FAMILY = [MONO_FONT, ...FONT_FAMILIES].join(", ");

// Geist ships with Takumi. Every other family is fetched explicitly.
const WEB_FONTS: GoogleFontFamily[] = [
  { name: DISPLAY_FONT, weight: 700 },
  { name: MONO_FONT, weight: "400..700" },
  ...NOTO_FONTS.map((name) => ({ name, weight: "400..700" as const })),
];

const OPTIONS = {
  format: "webp",
  images: IMAGES,
} as const;

export type AvatarUser = {
  id?: string;
  avatar?: string | null;
  discriminator?: string | null;
};

export type AvatarMember = {
  avatar?: string | null;
  guild_id?: string | null;
  user?: AvatarUser | null;
};

export type GraphicFile = {
  data: Uint8Array;
  filename: string;
  type: string;
};

export type CardEmbed = {
  color?: number;
  description?: string;
  image?: { url: string };
};

export type CardBody = {
  content?: string;
  embeds?: CardEmbed[];
};

export type CardProps = {
  eyebrow?: string;
  title: string;
  subtitle?: string | null;
  avatar?: string | null;
};

let fontsPromise: Promise<FontSubset[]> | undefined;

function webFonts(): Promise<FontSubset[]> {
  fontsPromise ??= googleFonts({ families: WEB_FONTS }).catch((error) => {
    fontsPromise = undefined;
    throw error;
  });

  return fontsPromise;
}

function renderOptions(width: number, height: number): RenderOptions {
  return {
    ...OPTIONS,
    width,
    height,
    fonts: webFonts(),
  };
}

const LIMITS = { eyebrow: 32, title: 64, subtitle: 120 };
const AVATAR_SIZE = 128;

export function avatarUrl(user: AvatarUser | null | undefined): string | null {
  if (!user?.id) return null;

  if (user.avatar) {
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=${AVATAR_SIZE}`;
  }

  const legacy = user.discriminator && user.discriminator !== "0";
  const index = legacy ? Number(user.discriminator) % 5 : Number((BigInt(user.id) >> 22n) % 6n);

  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

export function memberAvatarUrl(member: AvatarMember | null | undefined): string | null {
  if (!member) return null;
  const user = member.user;
  if (!user?.id) return null;

  if (member.avatar && member.guild_id) {
    return `https://cdn.discordapp.com/guilds/${member.guild_id}/users/${user.id}/avatars/${member.avatar}.png?size=${AVATAR_SIZE}`;
  }

  return avatarUrl(user);
}

export function renderCard(props: CardProps) {
  return renderGraphic(cardTree(props), CARD_WIDTH, CARD_HEIGHT);
}

export function renderGraphic(tree: Node, width: number, height: number) {
  return render(tree, renderOptions(width, height));
}

export async function graphicAttachment(
  tree: Node,
  width: number,
  height: number,
  filename: string,
): Promise<GraphicFile | null> {
  try {
    const data = await renderGraphic(tree, width, height);
    return { data, filename, type: "image/webp" };
  } catch (error) {
    console.error("card render failed", (error as { message?: unknown } | null)?.message ?? error);
    return null;
  }
}

export function cardAttachment(props: CardProps): Promise<GraphicFile | null> {
  return graphicAttachment(cardTree(props), CARD_WIDTH, CARD_HEIGHT, "card.webp");
}

export function postCard(
  env: { DISCORD_BOT_TOKEN: string },
  channelId: string,
  body: CardBody,
  card: GraphicFile | null,
): Promise<Response> {
  if (!card) return post(env, channelId, body);

  const url = `attachment://${card.filename}`;
  const [first, ...rest] = body.embeds ?? [];
  const embeds = first ? [{ ...first, image: { url } }, ...rest] : [{ image: { url } }];

  return postFiles(
    env,
    channelId,
    { ...body, embeds, attachments: [{ id: 0, filename: card.filename }] },
    [card],
  );
}

function cardTree({ eyebrow, title, subtitle, avatar }: CardProps): ContainerNode {
  const children: Node[] = [details({ eyebrow, title, subtitle })];
  if (avatar) children.unshift(avatarNode(avatar));

  return container({
    style: {
      width: CARD_WIDTH,
      height: CARD_HEIGHT,
      display: "flex",
      alignItems: "center",
      gap: 28,
      padding: "0 44px",
      overflow: "hidden",
      backgroundColor: COLORS.background,
      fontFamily: FONT_FAMILY,
    },
    children,
  });
}

function avatarNode(src: string): ImageNode {
  return image({
    src,
    width: 104,
    height: 104,
    style: {
      flexShrink: 0,
      borderRadius: 52,
      border: `1px solid ${COLORS.ring}`,
      boxSizing: "border-box",
      objectFit: "cover",
    },
  });
}

function details({ eyebrow, title, subtitle }: CardProps): ContainerNode {
  const label = clean(eyebrow, LIMITS.eyebrow);
  const heading = clean(title, LIMITS.title);
  const detail = clean(subtitle, LIMITS.subtitle);

  const children: Node[] = [];
  if (label) children.push(eyebrowNode(label));
  children.push(
    text(heading, {
      fontFamily: DISPLAY_FAMILY,
      fontSize: 40,
      fontWeight: 700,
      letterSpacing: "-0.02em",
      lineHeight: 1.1,
      color: COLORS.ink,
      lineClamp: 1,
    }),
  );
  if (detail) {
    children.push(
      text(detail, {
        marginTop: 10,
        fontSize: 17,
        lineHeight: 1.4,
        color: COLORS.muted,
        lineClamp: 1,
      }),
    );
  }

  return container({
    style: {
      display: "flex",
      flexDirection: "column",
      justifyContent: "center",
      minWidth: 0,
    },
    children,
  });
}

function eyebrowNode(label: string): ContainerNode {
  return container({
    style: { display: "flex", alignItems: "center", gap: 10, marginBottom: 12 },
    children: [
      container({
        style: {
          width: 16,
          height: 2,
          flexShrink: 0,
          borderRadius: 1,
          backgroundColor: COLORS.accent,
        },
      }),
      text(label, {
        fontFamily: MONO_FAMILY,
        fontSize: 12,
        fontWeight: 600,
        letterSpacing: "0.16em",
        textTransform: "uppercase",
        color: COLORS.accent,
      }),
    ],
  });
}

function clean(value: string | null | undefined, max: number): string {
  const cleaned = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();

  return cleaned.length > max ? `${cleaned.slice(0, max - 1).trimEnd()}…` : cleaned;
}
