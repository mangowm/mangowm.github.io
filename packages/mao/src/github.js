import { post } from "./discord.js";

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
const CHANNEL_ID = /^\d{17,20}$/;
const SILENT = 1 << 12;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export async function handleGithub(request, env) {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 });

  const bytes = new Uint8Array(await request.arrayBuffer());
  const signature = request.headers.get("x-hub-signature-256");
  if (!(await verify(bytes, signature, env.GITHUB_WEBHOOK_SECRET))) {
    return new Response("invalid signature", { status: 401 });
  }

  const event = (request.headers.get("x-github-event") ?? "").toLowerCase();
  if (event === "ping") return new Response("pong", { status: 200 });

  let payload;
  try {
    payload = parsePayload(decoder.decode(bytes), request.headers.get("content-type"));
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

  const channelId = channelFor(repo, event, env);
  if (!channelId) return new Response("no channel configured", { status: 503 });

  const message = { embeds: [embed], allowed_mentions: { parse: [] } };
  if (event === "push" && env.GITHUB_SILENT_PUSH === "true") message.flags = SILENT;

  let response;
  try {
    response = await post(env, channelId, message);
  } catch (error) {
    console.error("discord post failed", error);
    return new Response("discord failed", { status: 502 });
  }

  if (!response.ok) return new Response("discord failed", { status: 502 });

  return new Response("accepted", { status: 202 });
}

function ignored() {
  return new Response(null, { status: 204 });
}

async function verify(bytes, header, secret) {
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

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function parsePayload(raw, type = "") {
  if (type.includes("application/x-www-form-urlencoded")) {
    const encoded = new URLSearchParams(raw).get("payload");
    if (encoded === null) throw new Error("missing payload");
    return JSON.parse(encoded);
  }

  return JSON.parse(raw);
}

function orgAllowed(payload, repo, env) {
  const org = (env.GITHUB_ORG || "mangowm").toLowerCase();
  if (org === "*") return true;

  const owner = payload.organization?.login ?? repo.owner?.login ?? "";
  return owner.toLowerCase() === org;
}

function repoAllowed(repo, env) {
  const repos = list(env.GITHUB_REPOS).map((item) => item.toLowerCase());
  if (repos.length === 0) return true;

  return repos.includes((repo.full_name ?? "").toLowerCase());
}

function branchAllowed(payload, env) {
  const branches = list(env.GITHUB_BRANCHES);
  if (branches.length === 0) return true;

  return branches.includes(branchName(payload.ref));
}

function channelFor(repo, event, env) {
  let feeds = {};
  try {
    feeds = JSON.parse(env.GITHUB_FEEDS || "{}");
  } catch {
    feeds = {};
  }

  if (!feeds || typeof feeds !== "object") feeds = {};

  const normalized = {};
  for (const [name, value] of Object.entries(feeds)) {
    normalized[name.toLowerCase()] = value;
  }

  const key = (repo.full_name ?? "").toLowerCase();
  const route = normalized[key] ?? normalized["*"];
  const fallback = validChannel(env.GITHUB_CHANNEL_ID) ? env.GITHUB_CHANNEL_ID : null;

  if (typeof route === "string") return validChannel(route) ? route : fallback;
  if (route && typeof route === "object") {
    const selected = route[event] ?? route.default;
    if (validChannel(selected)) return selected;
  }

  return fallback;
}

function validChannel(value) {
  return typeof value === "string" && CHANNEL_ID.test(value);
}

function list(value) {
  if (typeof value !== "string") return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function formatEvent(event, payload) {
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

function formatPush(payload) {
  const repo = payload.repository;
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

function formatRelease(payload) {
  if (payload.action !== "published") return null;

  const repo = payload.repository;
  const release = payload.release;
  if (!release) return null;

  const name = release.name || release.tag_name || "release";
  const fields = [
    { name: "Tag", value: truncate(inline(release.tag_name) || "—", LIMITS.field), inline: true },
    { name: "Pre-release", value: release.prerelease ? "yes" : "no", inline: true },
  ];
  if (release.author?.login) {
    fields.push({ name: "Author", value: inline(release.author.login), inline: true });
  }

  return {
    author: userAuthor(payload.sender),
    title: truncate(`${repo.full_name} · ${name}`, LIMITS.title),
    url: release.html_url ?? repo.html_url,
    description: body(release.body, 3000) || "No release notes.",
    color: release.prerelease ? COLORS.prerelease : COLORS.release,
    fields,
    timestamp: release.published_at ?? release.created_at,
    footer: repoFooter(repo),
  };
}

function formatPullRequest(payload) {
  if (!["opened", "closed", "reopened"].includes(payload.action)) return null;

  const repo = payload.repository;
  const pr = payload.pull_request;
  if (!pr) return null;

  const merged = payload.action === "closed" && Boolean(pr.merged);
  const state = merged ? "merged" : payload.action;
  const fields = [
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
  if (payload.action === "closed" && !merged) color = COLORS.closed;
  if (payload.action === "reopened") color = COLORS.reopened;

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

function formatIssue(payload) {
  if (!["opened", "closed", "reopened"].includes(payload.action)) return null;

  const repo = payload.repository;
  const issue = payload.issue;
  if (!issue) return null;

  const labels = (issue.labels ?? []).map((label) => label?.name).filter(Boolean);
  const fields = [{ name: "State", value: payload.action, inline: true }];
  if (labels.length > 0) {
    fields.push({ name: "Labels", value: truncate(labels.join(", "), LIMITS.field), inline: true });
  }
  fields.push({ name: "Comments", value: String(issue.comments ?? 0), inline: true });

  let color = COLORS.issue;
  if (payload.action === "closed") color = COLORS.closed;
  if (payload.action === "reopened") color = COLORS.reopened;

  return {
    author: userAuthor(payload.sender),
    title: truncate(`${repo.full_name} · Issue #${issue.number} ${payload.action}`, LIMITS.title),
    url: issue.html_url ?? repo.html_url,
    description: body(issue.body, 1500) || truncate(inline(issue.title), 1500),
    color,
    fields,
    timestamp: issue.closed_at ?? issue.updated_at ?? issue.created_at,
    footer: repoFooter(repo),
  };
}

function formatDiscussion(payload) {
  if (!["created", "answered", "closed", "reopened"].includes(payload.action)) return null;

  const repo = payload.repository;
  const discussion = payload.discussion;
  if (!discussion) return null;

  const fields = [{ name: "State", value: payload.action, inline: true }];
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
  if (payload.action === "answered") color = COLORS.release;
  if (payload.action === "closed") color = COLORS.closed;
  if (payload.action === "reopened") color = COLORS.reopened;

  return {
    author: userAuthor(payload.sender),
    title: truncate(
      `${repo.full_name} · Discussion #${discussion.number} ${payload.action}`,
      LIMITS.title,
    ),
    url: discussion.html_url ?? repo.html_url,
    description: body(discussion.body, 1500) || truncate(inline(discussion.title), 1500),
    color,
    fields,
    timestamp: discussion.updated_at ?? discussion.created_at,
    footer: repoFooter(repo),
  };
}

function userAuthor(user) {
  const name = inline(user?.login) || "github";
  return {
    name: truncate(name, LIMITS.title),
    ...(user?.avatar_url ? { icon_url: user.avatar_url } : {}),
  };
}

function repoFooter(repo) {
  return { text: repo.full_name ?? "github" };
}

function branchName(ref = "") {
  return String(ref).replace(/^refs\/heads\//, "");
}

function inline(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function body(value, max) {
  if (!value) return "";

  const cleaned = String(value)
    .replace(/\r\n?/g, "\n")
    .replaceAll("\u0000", "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return truncate(cleaned, max);
}

function truncate(value, max) {
  const text = String(value ?? "");
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}
