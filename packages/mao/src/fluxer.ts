import { fetchWithRetry, type RetryOptions } from "./retry.ts";

const DISCOVERY = "https://fluxer.com/.well-known/fluxer";
const DISCOVERY_TIMEOUT_MS = 10_000;
const USER_AGENT = "mao (https://mangowm.github.io)";
export const DEFAULT_FLUXER_MEDIA_URL = "https://fluxerusercontent.com";
export const DEFAULT_FLUXER_WEBAPP_URL = "https://fluxer.com";

export type FluxerEnv = {
  FLUXER_BOT_TOKEN?: string;
  FLUXER_API_URL?: string;
  FLUXER_GATEWAY_URL?: string;
  FLUXER_MEDIA_URL?: string;
};

export type FluxerEndpoints = {
  api: string;
  gateway: string;
  media: string;
  webapp: string;
};

export type FluxerUser = {
  id?: string;
  username?: string | null;
  global_name?: string | null;
  avatar?: string | null;
  bot?: boolean;
};

export type FluxerMember = {
  nick?: string | null;
  avatar?: string | null;
  roles?: string[] | null;
  user?: FluxerUser | null;
};

export type FluxerEmoji = {
  id: string;
  name: string;
  animated?: boolean;
};

export type FluxerAttachment = {
  id?: string;
  filename?: string | null;
  content_type?: string | null;
  size?: number | null;
  url?: string | null;
  description?: string | null;
  title?: string | null;
  flags?: number | null;
  spoiler?: boolean;
};

export type FluxerMentionChannel = {
  id?: string | null;
  name?: string | null;
  type?: number | null;
};

export type FluxerMentionRole =
  | string
  | {
      id?: string | null;
      name?: string | null;
    };

export type FluxerMessage = {
  id: string;
  channel_id?: string;
  guild_id?: string | null;
  author?: FluxerUser | null;
  member?: FluxerMember | null;
  webhook_id?: string | null;
  type?: number | null;
  content?: string | null;
  attachments?: FluxerAttachment[] | null;
  message_reference?: { message_id?: string | null } | null;
  mentions?: FluxerUser[] | null;
  mention_roles?: FluxerMentionRole[] | null;
  mention_channels?: FluxerMentionChannel[] | null;
};

export type FluxerWebhook = {
  id: string;
  token: string;
  channel_id?: string;
};

export type FluxerFile = {
  data: Uint8Array;
  filename: string;
  type: string;
};

export type CallInit = Omit<RequestInit, "headers"> & {
  quiet?: boolean;
  auth?: boolean;
  headers?: Record<string, string>;
  retry?: RetryOptions | false;
};

let discovery: Promise<FluxerEndpoints> | undefined;

export async function fluxerEndpoints(env: FluxerEnv): Promise<FluxerEndpoints> {
  const discovered = await discover();
  return {
    api: stripSlash(env.FLUXER_API_URL ?? discovered.api),
    gateway: env.FLUXER_GATEWAY_URL ?? discovered.gateway,
    media: stripSlash(env.FLUXER_MEDIA_URL ?? discovered.media),
    webapp: discovered.webapp,
  };
}

export async function fluxerMediaBase(env: FluxerEnv = {}): Promise<string> {
  if (env.FLUXER_MEDIA_URL) return stripSlash(env.FLUXER_MEDIA_URL);
  try {
    return (await fluxerEndpoints(env)).media;
  } catch (error) {
    console.error("fluxer media discovery failed", error);
    return DEFAULT_FLUXER_MEDIA_URL;
  }
}

export function resetFluxerDiscovery(): void {
  discovery = undefined;
}

export function discover(): Promise<FluxerEndpoints> {
  discovery ??= fetch(DISCOVERY, {
    headers: { "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
  })
    .then(async (response) => {
      if (!response.ok) throw new Error(`fluxer discovery ${response.status}`);
      return parseDiscovery(await response.json());
    })
    .catch((error) => {
      discovery = undefined;
      throw error;
    });

  return discovery;
}

type DiscoveryBody = {
  endpoints?: {
    api?: unknown;
    api_public?: unknown;
    gateway?: unknown;
    media?: unknown;
    webapp?: unknown;
  };
};

export function parseDiscovery(body: unknown): FluxerEndpoints {
  const { api, api_public, gateway, media, webapp } =
    (body as DiscoveryBody | null)?.endpoints ?? {};
  const base = typeof api_public === "string" ? api_public : api;
  if (typeof base !== "string" || typeof gateway !== "string") {
    throw new Error("fluxer discovery is missing endpoints");
  }
  return {
    api: stripSlash(base),
    gateway,
    media: stripSlash(typeof media === "string" ? media : DEFAULT_FLUXER_MEDIA_URL),
    webapp:
      typeof webapp === "string" && webapp.trim()
        ? stripSlash(webapp.trim())
        : DEFAULT_FLUXER_WEBAPP_URL,
  };
}

export async function fluxerWebappUrl(env: FluxerEnv = {}): Promise<string> {
  try {
    return (await fluxerEndpoints(env)).webapp;
  } catch (error) {
    console.error("fluxer webapp discovery failed", error);
    return DEFAULT_FLUXER_WEBAPP_URL;
  }
}

export async function call(env: FluxerEnv, path: string, init: CallInit = {}): Promise<Response> {
  const { quiet = false, auth = true, retry, ...request } = init;
  const { api } = await fluxerEndpoints(env);
  const multipart = request.body instanceof FormData;
  const response = await fetchWithRetry(
    `${api}${path}`,
    {
      ...request,
      headers: {
        "user-agent": USER_AGENT,
        ...(auth && env.FLUXER_BOT_TOKEN ? { authorization: `Bot ${env.FLUXER_BOT_TOKEN}` } : {}),
        ...(request.body && !multipart ? { "content-type": "application/json" } : {}),
        ...request.headers,
      },
    },
    retry,
  );

  if (!response.ok && !quiet) {
    const detail = await response
      .clone()
      .text()
      .catch(() => "");
    console.error("fluxer request failed", request.method ?? "GET", path, response.status, detail);
  }

  return response;
}

export function post(env: FluxerEnv, channelId: string, body: unknown): Promise<Response> {
  return call(env, `/channels/${channelId}/messages`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function postFiles(
  env: FluxerEnv,
  channelId: string,
  body: unknown,
  files: readonly FluxerFile[],
): Promise<Response> {
  return call(env, `/channels/${channelId}/messages`, {
    method: "POST",
    body: form(body, files),
  });
}

export function edit(
  env: FluxerEnv,
  channelId: string,
  messageId: string,
  body: unknown,
): Promise<Response> {
  return call(env, `/channels/${channelId}/messages/${messageId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function listMessages(
  env: FluxerEnv,
  channelId: string,
  query: { after?: string; before?: string; limit?: number } = {},
): Promise<Response> {
  const params = new URLSearchParams();
  if (query.after) params.set("after", query.after);
  if (query.before) params.set("before", query.before);
  if (query.limit) params.set("limit", String(query.limit));
  const search = params.toString();

  return call(env, `/channels/${channelId}/messages${search ? `?${search}` : ""}`, {
    quiet: true,
  });
}

export function deleteMessage(
  env: FluxerEnv,
  channelId: string,
  messageId: string,
): Promise<Response> {
  return call(env, `/channels/${channelId}/messages/${messageId}`, {
    method: "DELETE",
    quiet: true,
  });
}

export function getMessage(
  env: FluxerEnv,
  channelId: string,
  messageId: string,
): Promise<Response> {
  return call(env, `/channels/${channelId}/messages/${messageId}`, { quiet: true });
}

export function getChannel(env: FluxerEnv, channelId: string): Promise<Response> {
  return call(env, `/channels/${channelId}`, { quiet: true });
}

export function startThreadFromMessage(
  env: FluxerEnv,
  channelId: string,
  messageId: string,
  body: unknown,
): Promise<Response> {
  return call(env, `/channels/${channelId}/messages/${messageId}/threads`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function createThread(env: FluxerEnv, channelId: string, body: unknown): Promise<Response> {
  return call(env, `/channels/${channelId}/threads`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function createForumThread(
  env: FluxerEnv,
  channelId: string,
  body: unknown,
): Promise<Response> {
  return createThread(env, channelId, body);
}

export function createForumThreadFiles(
  env: FluxerEnv,
  channelId: string,
  body: unknown,
  files: readonly FluxerFile[],
): Promise<Response> {
  return call(env, `/channels/${channelId}/threads`, {
    method: "POST",
    body: form(body, files),
  });
}

export function modifyThread(env: FluxerEnv, threadId: string, body: unknown): Promise<Response> {
  return call(env, `/channels/${threadId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function deleteThread(env: FluxerEnv, threadId: string): Promise<Response> {
  return call(env, `/channels/${threadId}`, {
    method: "DELETE",
    quiet: true,
  });
}

export async function guildMember(
  env: FluxerEnv,
  guildId: string,
  userId: string,
): Promise<FluxerMember> {
  const response = await call(env, `/guilds/${guildId}/members/${userId}`, { quiet: true });
  if (!response.ok) throw new Error(`guild member ${response.status}`);
  return (await response.json()) as FluxerMember;
}

export function guildRoles(env: FluxerEnv, guildId: string): Promise<Response> {
  return call(env, `/guilds/${guildId}/roles`, { quiet: true });
}

export function guildEmojis(env: FluxerEnv, guildId: string): Promise<Response> {
  return call(env, `/guilds/${guildId}/emojis`, { quiet: true });
}

export function updateMemberRoles(
  env: FluxerEnv,
  guildId: string,
  userId: string,
  roles: string[],
  reason?: string,
): Promise<Response> {
  return call(env, `/guilds/${guildId}/members/${userId}`, {
    method: "PATCH",
    body: JSON.stringify({ roles }),
    ...(reason ? { headers: { "x-audit-log-reason": encodeURIComponent(reason) } } : {}),
  });
}

function reactionPath(channelId: string, messageId: string, emoji: string, target: string): string {
  return `/channels/${channelId}/messages/${messageId}/reactions/${encodeURIComponent(emoji)}/${target}`;
}

export function addOwnReaction(
  env: FluxerEnv,
  channelId: string,
  messageId: string,
  emoji: string,
): Promise<Response> {
  return call(env, reactionPath(channelId, messageId, emoji, "@me"), {
    method: "PUT",
    quiet: true,
  });
}

export function removeOwnReaction(
  env: FluxerEnv,
  channelId: string,
  messageId: string,
  emoji: string,
): Promise<Response> {
  return call(env, reactionPath(channelId, messageId, emoji, "@me"), {
    method: "DELETE",
    quiet: true,
  });
}

export function removeUserReaction(
  env: FluxerEnv,
  channelId: string,
  messageId: string,
  emoji: string,
  userId: string,
): Promise<Response> {
  return call(env, reactionPath(channelId, messageId, emoji, encodeURIComponent(userId)), {
    method: "DELETE",
    quiet: true,
  });
}

export async function getUser(env: FluxerEnv, userId: string): Promise<FluxerUser> {
  const response = await call(env, `/users/${userId}`, { quiet: true });
  if (!response.ok) throw new Error(`user ${response.status}`);
  return (await response.json()) as FluxerUser;
}

export async function currentUser(env: FluxerEnv): Promise<FluxerUser> {
  const response = await call(env, "/users/@me", { quiet: true });
  if (!response.ok) throw new Error(`current user ${response.status}`);
  return (await response.json()) as FluxerUser;
}

export function createWebhook(env: FluxerEnv, channelId: string, body: unknown): Promise<Response> {
  return call(env, `/channels/${channelId}/webhooks`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function executeWebhook(
  env: FluxerEnv,
  webhook: FluxerWebhook,
  body: unknown,
  files: readonly FluxerFile[] = [],
  wait = true,
  threadId?: string,
): Promise<Response> {
  const query = webhookQuery(wait, threadId);
  const path = `/webhooks/${webhook.id}/${webhook.token}${query}`;
  return call(env, path, {
    method: "POST",
    auth: false,
    body: files.length > 0 ? form(body, files) : JSON.stringify(body),
  });
}

// Fluxer's webhook message edit schema accepts only content, embeds, flags and
// allowed_mentions; it has no attachment upload or attachment metadata fields.
export function editWebhookMessage(
  env: FluxerEnv,
  webhook: FluxerWebhook,
  messageId: string,
  body: unknown,
  threadId?: string,
): Promise<Response> {
  const query = threadQuery(threadId);
  return call(env, `/webhooks/${webhook.id}/${webhook.token}/messages/${messageId}${query}`, {
    method: "PATCH",
    auth: false,
    body: JSON.stringify(body),
  });
}

export function deleteWebhookMessage(
  env: FluxerEnv,
  webhook: FluxerWebhook,
  messageId: string,
  threadId?: string,
): Promise<Response> {
  const query = threadQuery(threadId);
  return call(env, `/webhooks/${webhook.id}/${webhook.token}/messages/${messageId}${query}`, {
    method: "DELETE",
    auth: false,
    quiet: true,
  });
}

function webhookQuery(wait: boolean, threadId?: string): string {
  const params = new URLSearchParams();
  if (wait) params.set("wait", "true");
  if (threadId) params.set("thread_id", threadId);
  const search = params.toString();
  return search ? `?${search}` : "";
}

function threadQuery(threadId?: string): string {
  if (!threadId) return "";
  const params = new URLSearchParams();
  params.set("thread_id", threadId);
  return `?${params.toString()}`;
}

export function form(body: unknown, files: readonly FluxerFile[]): FormData {
  const data = new FormData();
  data.set("payload_json", JSON.stringify(body));

  files.forEach((file, index) => {
    data.set(`files[${index}]`, new Blob([file.data], { type: file.type }), file.filename);
  });

  return data;
}

function stripSlash(value: string): string {
  return value.replace(/\/+$/, "");
}
