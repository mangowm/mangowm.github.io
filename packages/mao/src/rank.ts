import { memberAvatarUrl, type AvatarUser } from "./card.ts";
import { editOriginal, editOriginalFiles, getUser, guildMember } from "./discord.ts";
import { LEVEL_COLOR } from "./level.ts";
import type { Platform } from "./platform.ts";
import { leaderboardCard, memberCard, type CardMember, type RankedRow } from "./rankcard.ts";
import { deferred, ephemeral } from "./responses.ts";
import { levelFromXp, xpForLevel } from "./xp.ts";

const TOP_LIMIT = 10;

type XpRow = {
  user_id: string;
  xp: number;
};

type ResolvedUser = AvatarUser & {
  global_name?: string | null;
  username?: string | null;
  bot?: boolean;
};

type RankInteraction = {
  guild_id?: string;
  application_id: string;
  token: string;
  member?: { user?: { id?: string } | null } | null;
  data?: {
    name?: string;
    options?: { name: string; value?: unknown }[];
    resolved?: {
      users?: Record<string, ResolvedUser>;
      members?: Record<string, CardMember>;
    };
  };
};

type RankEnv = { DISCORD_BOT_TOKEN: string };

type RankDeps = {
  ctx?: { waitUntil(work: Promise<unknown>): void };
  getGateway(env: RankEnv): {
    exportLevels(platform: Platform): XpRow[] | Promise<XpRow[]>;
  };
};

type FallbackEmbed = {
  color: number;
  title: string;
  description: string;
  footer?: { text: string };
  thumbnail?: { url: string };
};

export async function leaderboard(
  interaction: RankInteraction,
  env: RankEnv,
  deps: RankDeps,
): Promise<Response> {
  if (!interaction.guild_id) return ephemeral("The leaderboard only works inside the server.");

  const caller = interaction.member?.user?.id;
  if (!caller) return ephemeral("The leaderboard only works inside the server.");

  const target = interaction.data?.options?.find((option) => option.name === "user")?.value as
    | string
    | undefined;
  const work = respond(interaction, env, deps, caller, target, interaction.guild_id);

  if (deps.ctx?.waitUntil) {
    deps.ctx.waitUntil(work);
    return deferred();
  }

  await work;
  return deferred();
}

async function respond(
  interaction: RankInteraction,
  env: RankEnv,
  deps: RankDeps,
  caller: string,
  target: string | undefined,
  guildId: string,
): Promise<Response> {
  const applicationId = interaction.application_id;
  const token = interaction.token;
  const resolved = interaction.data?.resolved;

  try {
    const rows = await deps.getGateway(env).exportLevels("discord");
    const ranked = rankRows(rows);

    if (resolved?.users?.[target as string]?.bot) {
      return editOriginal(env, applicationId, token, { content: "Bots don't earn XP." });
    }

    if (!ranked.length) {
      return editOriginal(env, applicationId, token, { content: "No one has earned XP yet." });
    }

    let members: Map<string, CardMember>;
    try {
      const ids = target ? [target] : ranked.slice(0, TOP_LIMIT).map((row) => row.user_id);
      members = await memberMap(env, guildId, ids);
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

async function memberMap(
  env: RankEnv,
  guildId: string,
  ids: (string | undefined)[],
): Promise<Map<string, CardMember>> {
  const unique = [...new Set(ids)].filter((id): id is string => Boolean(id));
  const entries = await Promise.all(
    unique.map(async (id): Promise<[string, CardMember] | null> => {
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

  return new Map(entries.filter((entry): entry is [string, CardMember] => entry !== null));
}

function fallbackBody(
  interaction: RankInteraction,
  ranked: readonly RankedRow[],
  caller: string,
  target: string | undefined,
) {
  const body = target
    ? memberFallback(interaction, ranked, target)
    : leaderboardFallback(ranked, caller);

  return { ...body, allowed_mentions: { parse: [] } };
}

function leaderboardFallback(
  ranked: readonly RankedRow[],
  caller: string,
): { embeds: FallbackEmbed[] } {
  const embed: FallbackEmbed = {
    color: LEVEL_COLOR,
    title: "XP leaderboard",
    description: topLines(ranked),
  };

  const index = ranked.findIndex((row) => row.user_id === caller);
  if (index < 0 || index >= TOP_LIMIT) embed.footer = { text: callerLine(ranked, caller) };

  return { embeds: [embed] };
}

function memberFallback(
  interaction: RankInteraction,
  ranked: readonly RankedRow[],
  target: string,
): { embeds: FallbackEmbed[] } {
  const user = interaction.data?.resolved?.users?.[target];
  const row = ranked.find((entry) => entry.user_id === target);
  const xp = row?.xp ?? 0;
  const level = levelFromXp(xp);
  const member = interaction.data?.resolved?.members?.[target];
  const avatar = memberAvatarUrl({ ...member, guild_id: interaction.guild_id, user });

  const embed: FallbackEmbed = {
    color: LEVEL_COLOR,
    title: row ? `Rank #${row.rank} of ${ranked.length}` : "Unranked",
    description: `<@${target}>\n${row ? `Level ${level} · ${formatXp(xp)} XP` : "No XP yet."}`,
    footer: { text: row ? progressLine(xp, level) : "Messages and reactions earn XP." },
  };

  if (avatar) embed.thumbnail = { url: avatar };

  return { embeds: [embed] };
}

function rankRows(rows: readonly XpRow[]): RankedRow[] {
  const sorted = [...rows].sort(
    (a, b) => b.xp - a.xp || (a.user_id < b.user_id ? -1 : a.user_id > b.user_id ? 1 : 0),
  );

  let rank = 0;
  let previous: number | null = null;

  return sorted.map((row, index) => {
    if (row.xp !== previous) {
      rank = index + 1;
      previous = row.xp;
    }
    return { ...row, rank };
  });
}

function topLines(ranked: readonly RankedRow[]): string {
  return ranked
    .slice(0, TOP_LIMIT)
    .map(
      (row) =>
        `**${row.rank}** <@${row.user_id}> · Level ${levelFromXp(row.xp)} · ${formatXp(row.xp)} XP`,
    )
    .join("\n");
}

function callerLine(ranked: readonly RankedRow[], caller: string): string {
  const row = ranked.find((entry) => entry.user_id === caller);
  if (!row) return "You are unranked.";

  return `Your rank: #${row.rank} of ${ranked.length} · Level ${levelFromXp(row.xp)} · ${formatXp(row.xp)} XP`;
}

function progressLine(xp: number, level: number): string {
  const start = xpForLevel(level);
  const next = xpForLevel(level + 1);
  return `${formatXp(xp - start)} / ${formatXp(next - start)} XP to level ${level + 1}`;
}

function formatXp(xp: number): string {
  return String(xp).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
