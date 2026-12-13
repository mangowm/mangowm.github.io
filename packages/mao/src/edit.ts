import { edit } from "./discord.js";
import { buildEmbeds } from "./embed.ts";
import { json } from "./responses.js";

const SNOWFLAKE = /^\d{17,20}$/;

export type EditEnv = { DISCORD_BOT_TOKEN: string };

export async function editMessage(request: Request, env: EditEnv): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bad("invalid json");
  }

  if (!isRecord(body)) {
    return bad("expected an object");
  }

  const { channelId, messageId, embeds } = body;
  if (typeof channelId !== "string" || !SNOWFLAKE.test(channelId)) {
    return bad("invalid channelId");
  }
  if (typeof messageId !== "string" || !SNOWFLAKE.test(messageId)) {
    return bad("invalid messageId");
  }

  const unsupported = Object.keys(body).filter(
    (key) => key !== "channelId" && key !== "messageId" && key !== "embeds",
  );
  if (unsupported.length > 0) {
    return bad(`unsupported fields: ${unsupported.join(", ")}`);
  }

  const built = buildEmbeds(embeds);
  if (built.error !== undefined) return bad(built.error);

  let response: Response;
  try {
    response = await edit(env, channelId, messageId, { embeds: built.embeds });
  } catch (error) {
    console.error("edit failed", error);
    return json({ error: "discord unavailable" }, 502);
  }

  return new Response(await response.text(), {
    status: response.status,
    headers: { "content-type": "application/json" },
  });
}

function bad(error: string): Response {
  return json({ error }, 400);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
