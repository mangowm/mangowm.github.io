const API = "https://discord.com/api/v10";

export async function post(env, channelId, body) {
  const response = await fetch(`${API}/channels/${channelId}/messages`, {
    method: "POST",
    headers: {
      authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    console.error("post failed", response.status, await response.text().catch(() => ""));
  }

  return response;
}
