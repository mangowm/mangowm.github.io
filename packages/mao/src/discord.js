const API = "https://discord.com/api/v10";
const USER_AGENT = "DiscordBot (https://mangowm.github.io, 1.0)";

export async function call(env, path, init = {}) {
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

export function post(env, channelId, body) {
  return call(env, `/channels/${channelId}/messages`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function postFiles(env, channelId, body, files) {
  return call(env, `/channels/${channelId}/messages`, {
    method: "POST",
    body: form(body, files),
  });
}

export function createForumThread(env, channelId, body) {
  return call(env, `/channels/${channelId}/threads`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function createForumThreadFiles(env, channelId, body, files) {
  return call(env, `/channels/${channelId}/threads`, {
    method: "POST",
    body: form(body, files),
  });
}

export function getChannel(env, channelId) {
  return call(env, `/channels/${channelId}`, { quiet: true });
}

export function edit(env, channelId, messageId, body) {
  return call(env, `/channels/${channelId}/messages/${messageId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function editOriginal(env, applicationId, token, body) {
  return call(env, `/webhooks/${applicationId}/${token}/messages/@original`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function editOriginalFiles(env, applicationId, token, body, files) {
  return call(env, `/webhooks/${applicationId}/${token}/messages/@original`, {
    method: "PATCH",
    body: form(body, files),
  });
}

export async function guildMember(env, guildId, userId) {
  const response = await call(env, `/guilds/${guildId}/members/${userId}`, { quiet: true });
  if (!response.ok) throw new Error(`guild member ${response.status}`);
  return response.json();
}

export async function getUser(env, userId) {
  const response = await call(env, `/users/${userId}`, { quiet: true });
  if (!response.ok) throw new Error(`user ${response.status}`);
  return response.json();
}

function form(body, files) {
  const data = new FormData();
  data.set("payload_json", JSON.stringify(body));

  files.forEach((file, index) => {
    data.set(`files[${index}]`, new Blob([file.data], { type: file.type }), file.filename);
  });

  return data;
}
