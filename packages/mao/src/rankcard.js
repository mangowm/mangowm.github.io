import { container, image, text } from "takumi-js/helpers";
import {
  DISPLAY_FAMILY,
  FONT_FAMILY,
  graphicAttachment,
  memberAvatarUrl,
  MONO_FAMILY,
} from "./card.js";
import { levelFromXp, xpForLevel } from "./level.js";

const WIDTH = 880;
const PAD = 44;
const ROW = 60;
const TOP_LIMIT = 10;

const COLORS = {
  background: "#090705",
  ink: "#f7eed8",
  muted: "rgba(247,238,216,0.56)",
  faint: "rgba(247,238,216,0.34)",
  accent: "#ffba1d",
  line: "rgba(247,238,216,0.1)",
};

export function leaderboardCard(ranked, caller, members) {
  const rows = ranked.slice(0, TOP_LIMIT);
  const callerRow = ranked.find((row) => row.user_id === caller);
  const inTop = rows.some((row) => row.user_id === caller);
  const footer = inTop ? null : footerLine(callerRow, ranked.length);

  const height = PAD + 62 + 27 + rows.length * ROW + (footer ? 46 : 0) + PAD;

  const tree = container({
    style: {
      width: WIDTH,
      height,
      display: "flex",
      flexDirection: "column",
      padding: `${PAD}px`,
      backgroundColor: COLORS.background,
      backgroundImage:
        "radial-gradient(ellipse 70% 45% at 88% -8%, rgba(255,186,29,0.07), transparent 70%)",
      fontFamily: FONT_FAMILY,
    },
    children: [
      header(ranked),
      labels(),
      ...rows.map((row, index) =>
        rowNode(row, members.get(row.user_id), index === rows.length - 1),
      ),
      footer && footerNode(footer),
    ].filter(Boolean),
  });

  return graphicAttachment(tree, WIDTH, height, "leaderboard.webp");
}

export function memberCard(ranked, target, members, resolvedUser) {
  const member = members.get(target) ?? (resolvedUser ? { user: resolvedUser } : null);
  const row = ranked.find((entry) => entry.user_id === target);
  const xp = row?.xp ?? 0;
  const level = levelFromXp(xp);
  const height = 264;

  const tree = container({
    style: {
      width: WIDTH,
      height,
      display: "flex",
      alignItems: "center",
      gap: 30,
      padding: `0 ${PAD}px`,
      backgroundColor: COLORS.background,
      backgroundImage:
        "radial-gradient(ellipse 70% 80% at 92% 0%, rgba(255,186,29,0.07), transparent 70%)",
      fontFamily: FONT_FAMILY,
    },
    children: [
      avatarNode(member, 104, 0),
      container({
        style: { display: "flex", flexDirection: "column", flexGrow: 1, minWidth: 0 },
        children: [
          text(row ? `Rank #${row.rank} of ${ranked.length}` : "Unranked", {
            fontFamily: MONO_FAMILY,
            fontSize: 12,
            fontWeight: 600,
            letterSpacing: "0.14em",
            textTransform: "uppercase",
            color: COLORS.accent,
          }),
          text(displayName(member), {
            fontFamily: DISPLAY_FAMILY,
            marginTop: 10,
            fontSize: 38,
            fontWeight: 700,
            letterSpacing: "-0.02em",
            lineHeight: 1.1,
            lineClamp: 1,
            overflowWrap: "anywhere",
            color: COLORS.ink,
          }),
          text(row ? `Level ${level} · ${formatXp(xp)} XP` : "No XP yet.", {
            marginTop: 8,
            fontSize: 18,
            color: COLORS.muted,
          }),
          row ? progressNode(xp, level) : hintNode(),
        ],
      }),
    ],
  });

  return graphicAttachment(tree, WIDTH, height, "rank.webp");
}

function header(ranked) {
  const meta =
    ranked.length > TOP_LIMIT ? `Top ${TOP_LIMIT} of ${ranked.length}` : `${ranked.length} ranked`;

  return container({
    style: {
      display: "flex",
      alignItems: "baseline",
      justifyContent: "space-between",
      marginBottom: 16,
    },
    children: [
      text("Leaderboard", {
        fontFamily: DISPLAY_FAMILY,
        fontSize: 40,
        fontWeight: 700,
        letterSpacing: "-0.025em",
        lineHeight: 1.1,
        color: COLORS.ink,
      }),
      text(meta, { fontFamily: MONO_FAMILY, fontSize: 13, color: COLORS.muted }),
    ],
  });
}

function labels() {
  const style = {
    fontFamily: MONO_FAMILY,
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: "0.12em",
    textTransform: "uppercase",
    color: COLORS.faint,
  };

  return container({
    style: {
      display: "flex",
      alignItems: "center",
      paddingBottom: 10,
      borderBottom: `1px solid ${COLORS.line}`,
    },
    children: [
      text("Member", { ...style, marginLeft: 100, flexGrow: 1 }),
      text("Level", { ...style, width: 56, textAlign: "right" }),
      text("XP", { ...style, width: 96, textAlign: "right" }),
    ],
  });
}

function rowNode(row, member, last) {
  const level = levelFromXp(row.xp);

  return container({
    style: {
      display: "flex",
      alignItems: "center",
      height: ROW,
      borderBottom: last ? "none" : `1px solid ${COLORS.line}`,
    },
    children: [
      text(String(row.rank), {
        fontFamily: MONO_FAMILY,
        width: 34,
        marginRight: 12,
        textAlign: "right",
        fontSize: 16,
        fontWeight: 600,
        fontVariantNumeric: "tabular-nums",
        color: row.rank === 1 ? COLORS.accent : COLORS.muted,
      }),
      avatarNode(member, 40, 14),
      text(displayName(member), {
        flexGrow: 1,
        minWidth: 0,
        fontSize: 21,
        fontWeight: 500,
        lineClamp: 1,
        overflowWrap: "anywhere",
        color: COLORS.ink,
      }),
      text(`Lv ${level}`, {
        fontFamily: MONO_FAMILY,
        width: 56,
        textAlign: "right",
        fontSize: 14,
        fontVariantNumeric: "tabular-nums",
        color: COLORS.muted,
      }),
      text(formatXp(row.xp), {
        fontFamily: MONO_FAMILY,
        width: 96,
        textAlign: "right",
        fontSize: 18,
        fontWeight: 500,
        fontVariantNumeric: "tabular-nums",
        color: COLORS.ink,
      }),
    ],
  });
}

function footerNode(line) {
  return container({
    style: { display: "flex", alignItems: "center", gap: 8, marginTop: 14 },
    children: [
      container({
        style: {
          width: 6,
          height: 6,
          flexShrink: 0,
          borderRadius: 3,
          backgroundColor: COLORS.accent,
        },
      }),
      text(line, { fontSize: 15, color: COLORS.muted }),
    ],
  });
}

function footerLine(row, total) {
  if (!row) return "You have no XP yet. Messages and reactions earn XP.";
  return `Your rank #${row.rank} of ${total} · Level ${levelFromXp(row.xp)} · ${formatXp(row.xp)} XP`;
}

function progressNode(xp, level) {
  const start = xpForLevel(level);
  const next = xpForLevel(level + 1);
  const percent = Math.min(100, Math.round(((xp - start) / (next - start)) * 100));

  return container({
    style: { display: "flex", flexDirection: "column", marginTop: 20 },
    children: [
      container({
        style: {
          display: "flex",
          height: 4,
          alignSelf: "stretch",
          borderRadius: 2,
          overflow: "hidden",
          backgroundColor: "rgba(247,238,216,0.12)",
        },
        children: [
          container({
            style: {
              height: 4,
              width: `${percent}%`,
              borderRadius: 2,
              backgroundColor: COLORS.accent,
            },
          }),
        ],
      }),
      text(`${formatXp(xp - start)} / ${formatXp(next - start)} XP to level ${level + 1}`, {
        fontFamily: MONO_FAMILY,
        marginTop: 8,
        fontSize: 13,
        color: COLORS.muted,
      }),
    ],
  });
}

function hintNode() {
  return text("Messages and reactions earn XP.", {
    marginTop: 18,
    fontSize: 14,
    color: COLORS.faint,
  });
}

function avatarNode(member, size, marginRight) {
  const src = memberAvatarUrl(member, size);

  if (!src) {
    return container({
      style: {
        width: size,
        height: size,
        flexShrink: 0,
        marginRight,
        borderRadius: size / 2,
        backgroundColor: "rgba(247,238,216,0.08)",
      },
    });
  }

  return image({
    src,
    width: size,
    height: size,
    style: {
      flexShrink: 0,
      marginRight,
      borderRadius: size / 2,
      border: `1px solid ${COLORS.line}`,
      boxSizing: "border-box",
      objectFit: "cover",
    },
  });
}

function displayName(member) {
  return member?.nick || member?.user?.global_name || member?.user?.username || "Former member";
}

function formatXp(xp) {
  return String(xp).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
