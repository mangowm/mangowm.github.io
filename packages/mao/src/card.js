import { render } from "takumi-js";
import { container, image, text } from "takumi-js/helpers";
import { post, postFiles } from "./discord.js";

const CARD_WIDTH = 800;
const CARD_HEIGHT = 240;

const COLORS = {
  background: "#090705",
  ink: "#f7eed8",
  muted: "rgba(247,238,216,0.56)",
  accent: "#ffba1d",
  ring: "rgba(247,238,216,0.16)",
};

const IMAGES = {
  timeout: 3000,
  maxBytes: 2 * 1024 * 1024,
  allowUrl: (url) => {
    try {
      return new URL(url).hostname === "cdn.discordapp.com";
    } catch {
      return false;
    }
  },
  throwOnError: false,
};

const OPTIONS = {
  width: CARD_WIDTH,
  height: CARD_HEIGHT,
  format: "webp",
  images: IMAGES,
};

const LIMITS = { eyebrow: 32, title: 64, subtitle: 120 };

export function avatarUrl(user, size = 128) {
  if (!user?.id) return null;

  if (user.avatar) {
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=${size}`;
  }

  const legacy = user.discriminator && user.discriminator !== "0";
  const index = legacy ? Number(user.discriminator) % 5 : Number((BigInt(user.id) >> 22n) % 6n);

  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

export function memberAvatarUrl(member, size = 128) {
  const user = member?.user;
  if (!user?.id) return null;

  if (member.avatar && member.guild_id) {
    return `https://cdn.discordapp.com/guilds/${member.guild_id}/users/${user.id}/avatars/${member.avatar}.png?size=${size}`;
  }

  return avatarUrl(user, size);
}

export function renderCard(props) {
  return render(cardTree(props), OPTIONS);
}

export async function cardAttachment(props) {
  try {
    const data = await renderCard(props);
    return { data, filename: "card.webp", type: "image/webp" };
  } catch (error) {
    console.error("card render failed", error?.message ?? error);
    return null;
  }
}

export function postCard(env, channelId, body, card) {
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

function cardTree({ eyebrow, title, subtitle, avatar }) {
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
      fontFamily: "Geist",
    },
    children: [avatar && avatarNode(avatar), details({ eyebrow, title, subtitle })].filter(Boolean),
  });
}

function avatarNode(src) {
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

function details({ eyebrow, title, subtitle }) {
  const label = clean(eyebrow, LIMITS.eyebrow);
  const heading = clean(title, LIMITS.title);
  const detail = clean(subtitle, LIMITS.subtitle);

  return container({
    style: {
      display: "flex",
      flexDirection: "column",
      justifyContent: "center",
      minWidth: 0,
    },
    children: [
      label && eyebrowNode(label),
      text(heading, {
        fontSize: 40,
        fontWeight: 700,
        letterSpacing: "-0.02em",
        lineHeight: 1.1,
        color: COLORS.ink,
        lineClamp: 1,
      }),
      detail &&
        text(detail, {
          marginTop: 10,
          fontSize: 17,
          lineHeight: 1.4,
          color: COLORS.muted,
          lineClamp: 1,
        }),
    ].filter(Boolean),
  });
}

function eyebrowNode(label) {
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
        fontSize: 12,
        fontWeight: 600,
        letterSpacing: "0.16em",
        textTransform: "uppercase",
        color: COLORS.accent,
      }),
    ],
  });
}

function clean(value, max) {
  const cleaned = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();

  return cleaned.length > max ? `${cleaned.slice(0, max - 1).trimEnd()}…` : cleaned;
}
