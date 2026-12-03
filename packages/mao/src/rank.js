import { memberAvatarUrl } from "./card.js";
import { editOriginal, editOriginalFiles, getUser, guildMember } from "./discord.js";
import { LEVEL_COLOR } from "./level.js";
import { leaderboardCard, memberCard } from "./rankcard.js";
import { deferred, ephemeral } from "./responses.js";
import { levelFromXp, xpForLevel } from "./xp.js";

const TOP_LIMIT = 10;

export async function leaderboard(interaction, env, deps) {
  if (!interaction.guild_id) return ephemeral("The leaderboard only works inside the server.");

  const caller = interaction.member?.user?.id;
  if (!caller) return ephemeral("The leaderboard only works inside the server.");

  const target = interaction.data?.options?.find((option) => option.name === "user")?.value;
  const work = respond(interaction, env, deps, caller, target);

  if (deps.ctx?.waitUntil) {
    deps.ctx.waitUntil(work);
    return deferred();
  }

  await work;
  return deferred();
}

async function respond(interaction, env, deps, caller, target) {
  const applicationId = interaction.application_id;
  const token = interaction.token;
  const resolved = interaction.data?.resolved;

  try {
    const rows = await deps.getGateway(env).exportLevels();
    const ranked = rankRows(rows);

    if (resolved?.users?.[target]?.bot) {
      return editOriginal(env, applicationId, token, { content: "Bots don't earn XP." });
    }

    if (!ranked.length) {
      return editOriginal(env, applicationId, token, { content: "No one has earned XP yet." });
    }

    let members;
    try {
      const ids = target ? [target] : ranked.slice(0, TOP_LIMIT).map((row) => row.user_id);
      members = await memberMap(env, interaction.guild_id, ids);
    } catch (error) {
      console.error("leaderboard members failed", error);
      return editOriginal(
        env,
        applicationId,
        token,
        fallbackBody(interaction, ranked, caller, target),
      );
    }

    const card = target
      ? await memberCard(ranked, target, members, resolved?.users?.[target])
      : await leaderboardCard(ranked, caller, members);

    if (!card) {
      return editOriginal(
        env,
        applicationId,
        token,
        fallbackBody(interaction, ranked, caller, target),
      );
    }

    return editOriginalFiles(
      env,
      applicationId,
      token,
      {
        embeds: [{ color: LEVEL_COLOR, image: { url: `attachment://${card.filename}` } }],
        attachments: [{ id: 0, filename: card.filename }],
      },
      [card],
    );
  } catch (error) {
    console.error("leaderboard failed", error);
    return editOriginal(env, applicationId, token, {
      content: "The leaderboard is unavailable right now. Try again in a moment.",
    });
  }
}

async function memberMap(env, guildId, ids) {
  const unique = [...new Set(ids)].filter(Boolean);
  const entries = await Promise.all(
    unique.map(async (id) => {
      try {
        const member = await guildMember(env, guildId, id);
        return [id, { ...member, guild_id: guildId }];
      } catch {
        try {
          const user = await getUser(env, id);
          return [id, { user, guild_id: guildId }];
        } catch {
          return null;
        }
      }
    }),
  );

  return new Map(entries.filter(Boolean));
}

function fallbackBody(interaction, ranked, caller, target) {
  const body = target
    ? memberFallback(interaction, ranked, target)
    : leaderboardFallback(ranked, caller);

  return { ...body, allowed_mentions: { parse: [] } };
}

function leaderboardFallback(ranked, caller) {
  const embed = {
    color: LEVEL_COLOR,
    title: "XP leaderboard",
    description: topLines(ranked),
  };

  const index = ranked.findIndex((row) => row.user_id === caller);
  if (index < 0 || index >= TOP_LIMIT) embed.footer = { text: callerLine(ranked, caller) };

  return { embeds: [embed] };
}

function memberFallback(interaction, ranked, target) {
  const user = interaction.data?.resolved?.users?.[target];
  const row = ranked.find((entry) => entry.user_id === target);
  const xp = row?.xp ?? 0;
  const level = levelFromXp(xp);
  const member = interaction.data?.resolved?.members?.[target];
  const avatar = memberAvatarUrl({ ...member, guild_id: interaction.guild_id, user });

  const embed = {
    color: LEVEL_COLOR,
    title: row ? `Rank #${row.rank} of ${ranked.length}` : "Unranked",
    description: `<@${target}>\n${row ? `Level ${level} · ${formatXp(xp)} XP` : "No XP yet."}`,
    footer: { text: row ? progressLine(xp, level) : "Messages and reactions earn XP." },
  };

  if (avatar) embed.thumbnail = { url: avatar };

  return { embeds: [embed] };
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
  return ranked
    .slice(0, TOP_LIMIT)
    .map(
      (row) =>
        `**${row.rank}** <@${row.user_id}> · Level ${levelFromXp(row.xp)} · ${formatXp(row.xp)} XP`,
    )
    .join("\n");
}

function callerLine(ranked, caller) {
  const row = ranked.find((entry) => entry.user_id === caller);
  if (!row) return "You are unranked.";

  return `Your rank: #${row.rank} of ${ranked.length} · Level ${levelFromXp(row.xp)} · ${formatXp(row.xp)} XP`;
}

function progressLine(xp, level) {
  const start = xpForLevel(level);
  const next = xpForLevel(level + 1);
  return `${formatXp(xp - start)} / ${formatXp(next - start)} XP to level ${level + 1}`;
}

function formatXp(xp) {
  return String(xp).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
