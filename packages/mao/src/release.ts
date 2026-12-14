import type { BuiltEmbed, BuiltEmbedField } from "./embed.ts";

const LIMITS = { title: 256, description: 3500 };
const STABLE_COLOR = 0xd97706;
const PRERELEASE_COLOR = 0xbf8700;

export type ReleaseRepository = {
  full_name?: string;
  name?: string;
  html_url?: string;
};

export type ReleaseUser = {
  login?: string;
  avatar_url?: string;
};

export type ReleaseInfo = {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  prerelease?: boolean;
  published_at?: string;
  created_at?: string;
  author?: ReleaseUser;
};

export type ReleaseEmbed = BuiltEmbed & { title: string };

export function releaseEmbed(
  repository: ReleaseRepository | undefined,
  release: ReleaseInfo | undefined,
  sender?: ReleaseUser,
): ReleaseEmbed | null {
  if (!repository || !release) return null;

  const tag = inline(release.tag_name);
  const name = inline(release.name);
  if (!tag && !name) return null;

  const url = webUrl(release.html_url) ?? webUrl(repository.html_url);

  const repo = inline(repository.name) || inline(repository.full_name).split("/").pop() || "";
  const fields: BuiltEmbedField[] = [];
  if (repo) fields.push({ name: "Project", value: repo, inline: true });
  fields.push({
    name: "Channel",
    value: release.prerelease ? "Pre-release" : "Stable",
    inline: true,
  });

  const published = release.published_at ?? release.created_at;
  const unix = unixSeconds(published);
  if (unix !== null) {
    fields.push({ name: "Published", value: `<t:${unix}:R>`, inline: true });
  }

  const author = releaseUser(release.author) ?? releaseUser(sender);

  return {
    ...(author ? { author } : {}),
    title: truncate(`RELEASE - ${releaseVersion(tag, name)}`, LIMITS.title),
    ...(url ? { url } : {}),
    description: releaseBody(release.body, LIMITS.description),
    color: release.prerelease ? PRERELEASE_COLOR : STABLE_COLOR,
    fields,
  };
}

function releaseVersion(tag: string, name: string): string {
  const value = tag || name;
  const normalized = value.replace(/^V(?=\d)/, "v");
  return /^\d/.test(normalized) ? `v${normalized}` : normalized;
}

function releaseUser(
  user: ReleaseUser | undefined,
): { name: string; icon_url?: string } | undefined {
  const name = inline(user?.login);
  if (!name) return undefined;

  const icon = webUrl(user?.avatar_url);
  return {
    name: truncate(name, LIMITS.title),
    ...(icon ? { icon_url: icon } : {}),
  };
}

function unixSeconds(value: string | undefined): number | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return Math.floor(date.getTime() / 1000);
}

function releaseBody(value: string | undefined, max: number): string {
  if (!value) return "No release notes.";

  const lines = String(value)
    .replace(/\r\n?/g, "\n")
    .replaceAll("\u0000", "")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/, "").replace(/^[-*]\s+/, "• "));

  const cleaned = lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return truncate(cleaned, max) || "No release notes.";
}

function inline(value: string | null | undefined): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function webUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}
