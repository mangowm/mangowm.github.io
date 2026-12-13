import { post, postFiles } from "./discord.ts";
import { readMultipartRequest } from "./uploads.ts";
import { buildEmbeds } from "./embed.ts";
import { json } from "./responses.ts";

const CHANNEL = /^\d{17,20}$/;

export type SendEnv = { DISCORD_BOT_TOKEN: string };

export async function sendMessage(request: Request, env: SendEnv): Promise<Response> {
  const parsed = await readMultipartRequest(request, { maxFiles: 10 });
  if (parsed.error !== undefined) return bad(parsed.error);

  const { body, files } = parsed;

  if (!isRecord(body)) {
    return bad("expected an object");
  }

  const { channelId, embeds } = body;
  if (typeof channelId !== "string" || !CHANNEL.test(channelId)) {
    return bad("invalid channelId");
  }

  const unsupported = Object.keys(body).filter((key) => key !== "channelId" && key !== "embeds");
  if (unsupported.length > 0) {
    return bad(`unsupported fields: ${unsupported.join(", ")}`);
  }

  const built = buildEmbeds(embeds, { attachmentNames: files.map((file) => file.filename) });
  if (built.error !== undefined) return bad(built.error);

  let response: Response;
  try {
    const payload = {
      embeds: built.embeds,
      ...(files.length > 0
        ? { attachments: files.map((file, id) => ({ id, filename: file.filename })) }
        : {}),
    };
    response =
      files.length > 0
        ? await postFiles(env, channelId, payload, files)
        : await post(env, channelId, payload);
  } catch (error) {
    console.error("send failed", error);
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
