import { memberAvatarUrl } from "./card.js";
import { levelFromXp, LEVEL_COLOR, xpForLevel } from "./level.js";
import { ephemeral } from "./responses.js";

const TOP_LIMIT = 10;

export async function leaderboard(interaction, env, deps) {
  if (!interaction.guild_id) return ephemeral("The leaderboard only works inside the server.");

  const caller = interaction.member?.user?.id;
  if (!caller) return ephemeral("The leaderboard only works inside the server.");

  let rows;
  try {
    rows = await deps.getGateway(env).exportLevels();
  } catch (error) {
    console.error("leaderboard failed", error);
    return ephemeral("The leaderboard is unavailable right now. Try again in a moment.");
  }

  const ranked = rankRows(rows);
  const target = interaction.data?.options?.find((option) => option.name === "user")?.value;

  if (target) return memberReply(interaction, ranked, target);

  return ephemeral(undefined, {
    embeds: [
      {
        color: LEVEL_COLOR,
        title: "Leaderboard",
        description: topLines(ranked),
        footer: { text: callerLine(ranked, caller) },
      },
    ],
  });
}

function memberReply(interaction, ranked, target) {
  const user = interaction.data?.resolved?.users?.[target];
  if (user?.bot) return ephemeral("Bots don't earn XP.");

  const row = ranked.find((entry) => entry.user_id === target);
  const xp = row?.xp ?? 0;
  const level = levelFromXp(xp);
  const member = interaction.data?.resolved?.members?.[target];
  const avatar = memberAvatarUrl({ ...member, guild_id: interaction.guild_id, user }, 128);

  const embed = {
    color: LEVEL_COLOR,
    title: row ? `Rank #${row.rank}` : "Unranked",
    description: `<@${target}>`,
    fields: [
      { name: "Level", value: String(level), inline: true },
      { name: "XP", value: formatXp(xp), inline: true },
      {
        name: "To next level",
        value: row ? `${formatXp(xpForLevel(level + 1) - xp)} XP` : "—",
        inline: true,
      },
    ],
    footer: { text: progressLine(xp, level) },
  };

  if (avatar) embed.thumbnail = { url: avatar };

  return ephemeral(undefined, { embeds: [embed] });
}

function rankRows(rows) {
  const sorted = [...rows].sort(
    (a, b) => b.xp - a.xp || (a.user_id < b.user_id ? -1 : a.user_id > b.user_id ? 1 : 0),
  );

  let rank = 0;
  let previous = null;

  return sorted.map((row, index) => {
    if (row.xp !== previous) {
      rank = index + 1;
      previous = row.xp;
    }
    return { ...row, rank };
  });
}

function topLines(ranked) {
  if (!ranked.length) return "No one has earned XP yet.";

  return ranked
    .slice(0, TOP_LIMIT)
    .map(
      (row) =>
        `${row.rank}. <@${row.user_id}> — Level ${levelFromXp(row.xp)} · ${formatXp(row.xp)} XP`,
    )
    .join("\n");
}

function callerLine(ranked, caller) {
  const row = ranked.find((entry) => entry.user_id === caller);
  if (!row) return "You: unranked";
  return `You: #${row.rank} · Level ${levelFromXp(row.xp)} · ${formatXp(row.xp)} XP`;
}

function progressLine(xp, level) {
  if (!xp) return "No XP yet.";

  const start = xpForLevel(level);
  const next = xpForLevel(level + 1);
  return `${formatXp(xp - start)} / ${formatXp(next - start)} XP to level ${level + 1}`;
}

function formatXp(xp) {
  return String(xp).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
