import { edit } from "./messaging.ts";
import { isPlatform, platformUnavailable, validPlatformId, type MessagingEnv } from "./platform.ts";
import { buildEmbeds } from "./embed.ts";
import { json } from "./responses.ts";

export type EditEnv = MessagingEnv;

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

  if (!isPlatform(body.platform)) {
    return bad("invalid platform");
  }
  const platform = body.platform;

  const { channelId, messageId, embeds } = body;
  if (!validPlatformId(platform, channelId)) {
    return bad("invalid channelId");
  }
  if (!validPlatformId(platform, messageId)) {
    return bad("invalid messageId");
  }

  const unsupported = Object.keys(body).filter(
    (key) => key !== "channelId" && key !== "messageId" && key !== "platform" && key !== "embeds",
  );
  if (unsupported.length > 0) {
    return bad(`unsupported fields: ${unsupported.join(", ")}`);
  }

  const built = buildEmbeds(embeds);
  if (built.error !== undefined) return bad(built.error);

  if (platform === "fluxer" && !env.FLUXER_BOT_TOKEN) {
    console.error("edit failed", "missing FLUXER_BOT_TOKEN");
    return json({ error: platformUnavailable(platform) }, 502);
  }

  let response: Response;
  try {
    response = await edit(env, { platform, channelId }, messageId, { embeds: built.embeds });
  } catch (error) {
    console.error("edit failed", error);
    return json({ error: platformUnavailable(platform) }, 502);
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
