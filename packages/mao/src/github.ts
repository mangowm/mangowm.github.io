import { post } from "./messaging.ts";
import { isPlatform, validPlatformId, type Destination, type MessagingEnv } from "./platform.ts";
import { releaseEmbed, type ReleaseInfo } from "./release.ts";

const EVENTS = new Set(["push", "release", "pull_request", "issues", "discussion"]);

const COLORS = {
  push: 0xd97706,
  release: 0x3fb950,
  prerelease: 0xbf8700,
  pr: 0x8250df,
  issue: 0x3fb950,
  discussion: 0x8957e5,
  closed: 0xda3633,
  reopened: 0xd29922,
};

const LIMITS = { title: 256, description: 4096, field: 1024 };
const MAX_COMMITS = 5;
const SILENT = 1 << 12;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

type GithubEnv = MessagingEnv & {
  GITHUB_WEBHOOK_SECRET?: string;
  GITHUB_ORG?: string;
  GITHUB_REPOS?: string;
  GITHUB_BRANCHES?: string;
  GITHUB_FEEDS?: string;
  GITHUB_INCLUDE_PRIVATE?: string;
  GITHUB_SILENT_PUSH?: string;
};

type GithubUser = {
  login?: string;
  avatar_url?: string;
};

type GithubRepo = {
  full_name?: string;
  name?: string;
  private?: boolean;
  html_url?: string;
  owner?: GithubUser;
  pushed_at?: string;
};

type GithubCommit = {
  id?: string;
  url?: string;
  message?: string;
};

type GithubRelease = ReleaseInfo;

type GithubPullRequest = {
  number?: number;
  title?: string;
  body?: string;
  merged?: boolean;
  merged_at?: string;
  closed_at?: string;
  updated_at?: string;
  created_at?: string;
  html_url?: string;
  additions?: number;
  deletions?: number;
  head?: { ref?: string };
  base?: { ref?: string };
};

type GithubIssue = {
  number?: number;
  title?: string;
  body?: string;
  html_url?: string;
  comments?: number;
  labels?: ({ name?: string } | null)[];
  closed_at?: string;
  updated_at?: string;
  created_at?: string;
};

type GithubDiscussion = {
  number?: number;
  title?: string;
  body?: string;
  html_url?: string;
  comments?: number;
  category?: { name?: string };
  updated_at?: string;
  created_at?: string;
};

type GithubPayload = {
  repository?: GithubRepo;
  organization?: { login?: string };
  sender?: GithubUser;
  ref?: string;
  deleted?: boolean;
  compare?: string;
  commits?: GithubCommit[];
  head_commit?: { timestamp?: string };
  action?: string;
  release?: GithubRelease;
  pull_request?: GithubPullRequest;
  issue?: GithubIssue;
  discussion?: GithubDiscussion;
};

type GithubField = {
  name: string;
  value: string;
  inline?: boolean;
};

type GithubEmbed = {
  author?: { name: string; icon_url?: string };
  title: string;
  url?: string;
  description?: string;
  color?: number;
  fields?: GithubField[];
  timestamp?: string;
  footer?: { text: string };
};

type DiscordMessage = {
  embeds: GithubEmbed[];
  allowed_mentions: { parse: never[] };
  flags?: number;
};

export async function handleGithub(request: Request, env: GithubEnv): Promise<Response> {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 });

  const bytes = new Uint8Array(await request.arrayBuffer());
  const signature = request.headers.get("x-hub-signature-256");
  if (!(await verify(bytes, signature, env.GITHUB_WEBHOOK_SECRET))) {
    return new Response("invalid signature", { status: 401 });
  }

  const event = (request.headers.get("x-github-event") ?? "").toLowerCase();
  if (event === "ping") return new Response("pong", { status: 200 });

  let payload: GithubPayload;
  try {
    payload = parsePayload(
      decoder.decode(bytes),
      request.headers.get("content-type"),
    ) as GithubPayload;
  } catch {
    return new Response("invalid payload", { status: 400 });
  }

  const repo = payload?.repository;
  if (!repo || !EVENTS.has(event)) return ignored();

  if (!orgAllowed(payload, repo, env)) return ignored();
  if (repo.private && env.GITHUB_INCLUDE_PRIVATE !== "true") return ignored();
  if (!repoAllowed(repo, env)) return ignored();
  if (event === "push" && !branchAllowed(payload, env)) return ignored();

  const embed = formatEvent(event, payload);
  if (!embed) return ignored();

  const destinations = channelFor(repo, event, env);
  if (destinations.length === 0) return new Response("no channel configured", { status: 503 });

  const message: DiscordMessage = { embeds: [embed], allowed_mentions: { parse: [] } };
  if (event === "push" && env.GITHUB_SILENT_PUSH === "true") message.flags = SILENT;

  let delivered = 0;
  for (const destination of destinations) {
    try {
      const response = await post(env, destination, message);
      if (response.ok) {
        delivered += 1;
        continue;
      }
      console.error(
        "github post failed",
        destination.platform,
        destination.channelId,
        response.status,
      );
    } catch (error) {
      console.error("github post failed", destination.platform, destination.channelId, error);
    }
  }

  if (delivered === 0) {
    const only = destinations.length === 1 ? destinations[0] : null;
    return new Response(only ? `${only.platform} failed` : "delivery failed", { status: 502 });
  }

  return new Response("accepted", { status: 202 });
}

function ignored(): Response {
  return new Response(null, { status: 204 });
}

async function verify(
  bytes: Uint8Array<ArrayBuffer>,
  header: string | null,
  secret: string | undefined,
): Promise<boolean> {
  if (!secret || typeof header !== "string" || !header.startsWith("sha256=")) return false;

  const value = header.slice(7);
  if (!/^[0-9a-f]{64}$/i.test(value)) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );

  return crypto.subtle.verify("HMAC", key, hexToBytes(value), bytes);
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function parsePayload(raw: string, type: string | null = ""): unknown {
  if ((type as string).includes("application/x-www-form-urlencoded")) {
    const encoded = new URLSearchParams(raw).get("payload");
    if (encoded === null) throw new Error("missing payload");
    return JSON.parse(encoded) as unknown;
  }

  return JSON.parse(raw) as unknown;
}

function orgAllowed(payload: GithubPayload, repo: GithubRepo, env: GithubEnv): boolean {
  const org = (env.GITHUB_ORG || "mangowm").toLowerCase();
  if (org === "*") return true;

  const owner = payload.organization?.login ?? repo.owner?.login ?? "";
  return owner.toLowerCase() === org;
}

function repoAllowed(repo: GithubRepo, env: GithubEnv): boolean {
  const repos = list(env.GITHUB_REPOS).map((item) => item.toLowerCase());
  if (repos.length === 0) return true;

  return repos.includes((repo.full_name ?? "").toLowerCase());
}

function branchAllowed(payload: GithubPayload, env: GithubEnv): boolean {
  const branches = list(env.GITHUB_BRANCHES);
  if (branches.length === 0) return true;

  return branches.includes(branchName(payload.ref));
}

function channelFor(repo: GithubRepo, event: string, env: GithubEnv): Destination[] {
  const route = feedRoute(repo, env);
  if (route === undefined || route === null) return [];

  const entries = Array.isArray(route)
    ? route
    : isRecord(route)
      ? (route[event] ?? route.default)
      : undefined;

  return parseDestinations(entries);
}

function feedRoute(repo: GithubRepo, env: GithubEnv): unknown {
  let feeds: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(env.GITHUB_FEEDS || "{}");
    if (!isRecord(parsed)) return undefined;
    feeds = parsed;
  } catch {
    return undefined;
  }

  const normalized: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(feeds)) {
    normalized[name.toLowerCase()] = value;
  }

  const key = (repo.full_name ?? "").toLowerCase();
  return normalized[key] ?? normalized["*"];
}

function parseDestinations(value: unknown): Destination[] {
  if (!Array.isArray(value)) return [];

  const destinations: Destination[] = [];
  const seen = new Set<string>();

  for (const entry of value) {
    if (!isRecord(entry)) {
      console.error("github feed route skipped an invalid destination", entry);
      continue;
    }

    const platform = entry.platform;
    const channelId = entry.channelId;
    if (
      !isPlatform(platform) ||
      typeof channelId !== "string" ||
      !validPlatformId(platform, channelId)
    ) {
      console.error("github feed route skipped an invalid destination", entry);
      continue;
    }

    const key = `${platform}:${channelId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    destinations.push({ platform, channelId });
  }

  return destinations;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function list(value: string | undefined): string[] {
  if (typeof value !== "string") return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function formatEvent(event: string, payload: GithubPayload): GithubEmbed | null {
  switch (event) {
    case "push":
      return formatPush(payload);
    case "release":
      return formatRelease(payload);
    case "pull_request":
      return formatPullRequest(payload);
    case "issues":
      return formatIssue(payload);
    case "discussion":
      return formatDiscussion(payload);
    default:
      return null;
  }
}

function formatPush(payload: GithubPayload): GithubEmbed | null {
  const repo = payload.repository;
  if (!repo) return null;
  const branch = branchName(payload.ref);

  if (!payload.ref?.startsWith("refs/heads/")) return null;
  if (payload.deleted) return null;

  const commits = Array.isArray(payload.commits) ? payload.commits : [];
  if (commits.length === 0) return null;

  const shown = commits.slice(0, MAX_COMMITS);
  const lines = shown.map((commit) => {
    const sha = String(commit.id ?? "").slice(0, 7);
    const url = commit.url ?? `${repo.html_url}/commit/${commit.id}`;
    return `[\`${sha}\`](${url}) ${inline(commit.message) || "(no message)"}`;
  });

  if (commits.length > shown.length) {
    lines.push(`…and ${commits.length - shown.length} more`);
  }

  const count = commits.length;
  return {
    author: userAuthor(payload.sender),
    title: truncate(
      `${repo.full_name}: ${count} commit${count === 1 ? "" : "s"} to ${branch}`,
      LIMITS.title,
    ),
    url: payload.compare ?? `${repo.html_url}/commits/${branch}`,
    description: truncate(lines.join("\n"), LIMITS.description),
    color: COLORS.push,
    timestamp: payload.head_commit?.timestamp ?? repo.pushed_at,
    footer: repoFooter(repo),
  };
}

function formatRelease(payload: GithubPayload): GithubEmbed | null {
  if (payload.action !== "published") return null;
  return releaseEmbed(payload.repository, payload.release, payload.sender);
}

function formatPullRequest(payload: GithubPayload): GithubEmbed | null {
  const action = payload.action;
  if (action !== "opened" && action !== "closed" && action !== "reopened") return null;

  const repo = payload.repository;
  if (!repo) return null;
  const pr = payload.pull_request;
  if (!pr) return null;

  const merged = action === "closed" && Boolean(pr.merged);
  const state = merged ? "merged" : action;
  const fields: GithubField[] = [
    {
      name: "Branch",
      value: truncate(
        `${inline(pr.head?.ref) || "?"} → ${inline(pr.base?.ref) || "?"}`,
        LIMITS.field,
      ),
      inline: true,
    },
  ];

  if (Number.isFinite(pr.additions) || Number.isFinite(pr.deletions)) {
    fields.push({
      name: "Changes",
      value: `+${pr.additions ?? 0} −${pr.deletions ?? 0}`,
      inline: true,
    });
  }

  let color = COLORS.pr;
  if (action === "closed" && !merged) color = COLORS.closed;
  if (action === "reopened") color = COLORS.reopened;

  return {
    author: userAuthor(payload.sender),
    title: truncate(`${repo.full_name} · PR #${pr.number} ${state}`, LIMITS.title),
    url: pr.html_url ?? repo.html_url,
    description: body(pr.body, 1500) || truncate(`#${pr.number} ${inline(pr.title)}`, 1500),
    color,
    fields,
    timestamp: pr.merged_at ?? pr.closed_at ?? pr.updated_at ?? pr.created_at,
    footer: repoFooter(repo),
  };
}

function formatIssue(payload: GithubPayload): GithubEmbed | null {
  const action = payload.action;
  if (action !== "opened" && action !== "closed" && action !== "reopened") return null;

  const repo = payload.repository;
  if (!repo) return null;
  const issue = payload.issue;
  if (!issue) return null;

  const labels = (issue.labels ?? [])
    .map((label) => label?.name)
    .filter((name): name is string => Boolean(name));
  const fields: GithubField[] = [{ name: "State", value: action, inline: true }];
  if (labels.length > 0) {
    fields.push({ name: "Labels", value: truncate(labels.join(", "), LIMITS.field), inline: true });
  }
  fields.push({ name: "Comments", value: String(issue.comments ?? 0), inline: true });

  let color = COLORS.issue;
  if (action === "closed") color = COLORS.closed;
  if (action === "reopened") color = COLORS.reopened;

  return {
    author: userAuthor(payload.sender),
    title: truncate(`${repo.full_name} · Issue #${issue.number} ${action}`, LIMITS.title),
    url: issue.html_url ?? repo.html_url,
    description: body(issue.body, 1500) || truncate(inline(issue.title), 1500),
    color,
    fields,
    timestamp: issue.closed_at ?? issue.updated_at ?? issue.created_at,
    footer: repoFooter(repo),
  };
}

function formatDiscussion(payload: GithubPayload): GithubEmbed | null {
  const action = payload.action;
  if (
    action !== "created" &&
    action !== "answered" &&
    action !== "closed" &&
    action !== "reopened"
  ) {
    return null;
  }

  const repo = payload.repository;
  if (!repo) return null;
  const discussion = payload.discussion;
  if (!discussion) return null;

  const fields: GithubField[] = [{ name: "State", value: action, inline: true }];
  if (discussion.category?.name) {
    fields.push({
      name: "Category",
      value: truncate(inline(discussion.category.name), LIMITS.field),
      inline: true,
    });
  }
  if (discussion.comments !== undefined) {
    fields.push({ name: "Comments", value: String(discussion.comments), inline: true });
  }

  let color = COLORS.discussion;
  if (action === "answered") color = COLORS.release;
  if (action === "closed") color = COLORS.closed;
  if (action === "reopened") color = COLORS.reopened;

  return {
    author: userAuthor(payload.sender),
    title: truncate(`${repo.full_name} · Discussion #${discussion.number} ${action}`, LIMITS.title),
    url: discussion.html_url ?? repo.html_url,
    description: body(discussion.body, 1500) || truncate(inline(discussion.title), 1500),
    color,
    fields,
    timestamp: discussion.updated_at ?? discussion.created_at,
    footer: repoFooter(repo),
  };
}

function userAuthor(user: GithubUser | undefined): { name: string; icon_url?: string } {
  const name = inline(user?.login) || "github";
  return {
    name: truncate(name, LIMITS.title),
    ...(user?.avatar_url ? { icon_url: user.avatar_url } : {}),
  };
}

function repoFooter(repo: GithubRepo): { text: string } {
  return { text: repo.full_name ?? "github" };
}

function branchName(ref = ""): string {
  return String(ref).replace(/^refs\/heads\//, "");
}

function inline(value: string | null | undefined): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function body(value: string | null | undefined, max: number): string {
  if (!value) return "";

  const cleaned = String(value)
    .replace(/\r\n?/g, "\n")
    .replaceAll("\u0000", "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return truncate(cleaned, max);
}

function truncate(value: string | null | undefined, max: number): string {
  const text = String(value ?? "");
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}
