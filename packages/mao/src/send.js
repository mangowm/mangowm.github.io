import { post } from "./discord.js";
import { buildEmbeds } from "./embed.js";
import { json } from "./responses.js";

const CHANNEL = /^\d{17,20}$/;

export async function sendMessage(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return bad("invalid json");
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return bad("expected an object");
  }

  const { channelId, embeds } = body;
  if (typeof channelId !== "string" || !CHANNEL.test(channelId)) {
    return bad("invalid channelId");
  }

  const unknown = Object.keys(body).filter((key) => key !== "channelId" && key !== "embeds");
  if (unknown.length > 0) {
    return bad(`unsupported fields: ${unknown.join(", ")}`);
  }

  const built = buildEmbeds(embeds);
  if (built.error) return bad(built.error);

  let response;
  try {
    response = await post(env, channelId, { embeds: built.embeds });
  } catch (error) {
    console.error("send failed", error);
    return json({ error: "discord unavailable" }, 502);
  }

  return new Response(await response.text(), {
    status: response.status,
    headers: { "content-type": "application/json" },
  });
}

function bad(error) {
  return json({ error }, 400);
}
