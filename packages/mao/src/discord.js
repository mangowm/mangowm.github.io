const API = "https://discord.com/api/v10";
const USER_AGENT = "DiscordBot (https://mangowm.github.io, 1.0)";

export async function call(env, path, init = {}) {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
      "user-agent": USER_AGENT,
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...init.headers,
    },
  });

  if (!response.ok) {
    const detail = await response
      .clone()
      .text()
      .catch(() => "");
    console.error("discord request failed", init.method ?? "GET", path, response.status, detail);
  }

  return response;
}

export function post(env, channelId, body) {
  return call(env, `/channels/${channelId}/messages`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function edit(env, channelId, messageId, body) {
  return call(env, `/channels/${channelId}/messages/${messageId}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}
