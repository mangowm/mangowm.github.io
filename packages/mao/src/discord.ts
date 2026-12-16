import { fetchWithRetry, type RetryOptions } from "./retry.ts";

const API = "https://discord.com/api/v10";
const USER_AGENT = "DiscordBot (https://mangowm.github.io, 1.0)";

export type DiscordEnv = { DISCORD_BOT_TOKEN: string };

export type DiscordUser = {
  id?: string;
  username?: string | null;
  global_name?: string | null;
  avatar?: string | null;
  discriminator?: string | null;
  bot?: boolean;
};

export type DiscordMember = {
  user?: DiscordUser | null;
  nick?: string | null;
  avatar?: string | null;
  roles?: unknown;
};

export type DiscordFile = {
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

export type DiscordWebhook = {
  id: string;
  token: string;
};

export async function call(env: DiscordEnv, path: string, init: CallInit = {}): Promise<Response> {
  const { quiet = false, auth = true, retry, ...request } = init;
  const multipart = request.body instanceof FormData;
  const response = await fetchWithRetry(
    `${API}${path}`,
    {
      ...request,
      headers: {
        ...(auth ? { authorization: `Bot ${env.DISCORD_BOT_TOKEN}` } : {}),
        "user-agent": USER_AGENT,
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
    console.error("discord request failed", request.method ?? "GET", path, response.status, detail);
  }

  return response;
}

export function post(env: DiscordEnv, channelId: string, body: unknown): Promise<Response> {
  return call(env, `/channels/${channelId}/messages`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function postFiles(
  env: DiscordEnv,
  channelId: string,
  body: unknown,
  files: readonly DiscordFile[],
): Promise<Response> {
  return call(env, `/channels/${channelId}/messages`, {
    method: "POST",
    body: form(body, files),
  });
}

export function createForumThread(
  env: DiscordEnv,
  channelId: string,
  body: unknown,
): Promise<Response> {
  return call(env, `/channels/${channelId}/threads`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function createForumThreadFiles(
  env: DiscordEnv,
  channelId: string,
  body: unknown,
  files: readonly DiscordFile[],
): Promise<Response> {
  return call(env, `/channels/${channelId}/threads`, {
    method: "POST",
    body: form(body, files),
  });
}

export function getChannel(env: DiscordEnv, channelId: string): Promise<Response> {
  return call(env, `/channels/${channelId}`, { quiet: true });
}

export function listMessages(
  env: DiscordEnv,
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

export function createWebhook(
  env: DiscordEnv,
  channelId: string,
  body: unknown,
): Promise<Response> {
  return call(env, `/channels/${channelId}/webhooks`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function executeWebhook(
  env: DiscordEnv,
  webhook: DiscordWebhook,
  body: unknown,
  files: readonly DiscordFile[] = [],
  wait = true,
): Promise<Response> {
  return call(env, `/webhooks/${webhook.id}/${webhook.token}${wait ? "?wait=true" : ""}`, {
    method: "POST",
    auth: false,
    body: files.length > 0 ? form(body, files) : JSON.stringify(body),
  });
}

export function editWebhookMessage(
  env: DiscordEnv,
  webhook: DiscordWebhook,
  messageId: string,
  body: unknown,
  files: readonly DiscordFile[] = [],
): Promise<Response> {
  return call(env, `/webhooks/${webhook.id}/${webhook.token}/messages/${messageId}`, {
    method: "PATCH",
    auth: false,
    body: files.length > 0 ? form(body, files) : JSON.stringify(body),
  });
}

export function deleteWebhookMessage(
  env: DiscordEnv,
  webhook: DiscordWebhook,
  messageId: string,
): Promise<Response> {
  return call(env, `/webhooks/${webhook.id}/${webhook.token}/messages/${messageId}`, {
    method: "DELETE",
    auth: false,
    quiet: true,
  });
}

export function deleteMessage(
  env: DiscordEnv,
  channelId: string,
  messageId: string,
): Promise<Response> {
  return call(env, `/channels/${channelId}/messages/${messageId}`, {
    method: "DELETE",
    quiet: true,
  });
}

export function edit(
  env: DiscordEnv,
  channelId: string,
  messageId: string,
  body: unknown,
): Promise<Response> {
  return call(env, `/channels/${channelId}/messages/${messageId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function editOriginal(
  env: DiscordEnv,
  applicationId: string,
  token: string,
  body: unknown,
): Promise<Response> {
  return call(env, `/webhooks/${applicationId}/${token}/messages/@original`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function editOriginalFiles(
  env: DiscordEnv,
  applicationId: string,
  token: string,
  body: unknown,
  files: readonly DiscordFile[],
): Promise<Response> {
  return call(env, `/webhooks/${applicationId}/${token}/messages/@original`, {
    method: "PATCH",
    body: form(body, files),
  });
}

export async function guildMember(
  env: DiscordEnv,
  guildId: string,
  userId: string,
): Promise<DiscordMember> {
  const response = await call(env, `/guilds/${guildId}/members/${userId}`, { quiet: true });
  if (!response.ok) throw new Error(`guild member ${response.status}`);
  return (await response.json()) as DiscordMember;
}

export async function getUser(env: DiscordEnv, userId: string): Promise<DiscordUser> {
  const response = await call(env, `/users/${userId}`, { quiet: true });
  if (!response.ok) throw new Error(`user ${response.status}`);
  return (await response.json()) as DiscordUser;
}

function form(body: unknown, files: readonly DiscordFile[]): FormData {
  const data = new FormData();
  data.set("payload_json", JSON.stringify(body));

  files.forEach((file, index) => {
    data.set(`files[${index}]`, new Blob([file.data], { type: file.type }), file.filename);
  });

  return data;
}
