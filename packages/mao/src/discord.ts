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
  headers?: Record<string, string>;
};

export async function call(env: DiscordEnv, path: string, init: CallInit = {}): Promise<Response> {
  const { quiet = false, ...request } = init;
  const multipart = request.body instanceof FormData;
  const response = await fetch(`${API}${path}`, {
    ...request,
    headers: {
      authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
      "user-agent": USER_AGENT,
      ...(request.body && !multipart ? { "content-type": "application/json" } : {}),
      ...request.headers,
    },
  });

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
