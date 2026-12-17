import { post, postFiles } from "./messaging.ts";
import { parseDestination, platformUnavailable, type MessagingEnv } from "./platform.ts";
import { readMultipartRequest } from "./uploads.ts";
import { buildEmbeds } from "./embed.ts";
import { json } from "./responses.ts";

export type SendEnv = MessagingEnv;

export async function sendMessage(request: Request, env: SendEnv): Promise<Response> {
  const parsed = await readMultipartRequest(request, { maxFiles: 10 });
  if (parsed.error !== undefined) return bad(parsed.error);

  const { body, files } = parsed;

  if (!isRecord(body)) {
    return bad("expected an object");
  }

  const { channelId, platform, embeds } = body;
  const destination = parseDestination(platform, channelId);
  if (destination.error !== undefined) return bad(destination.error);
  const dest = destination.destination;

  const unsupported = Object.keys(body).filter(
    (key) => key !== "channelId" && key !== "platform" && key !== "embeds",
  );
  if (unsupported.length > 0) {
    return bad(`unsupported fields: ${unsupported.join(", ")}`);
  }

  const built = buildEmbeds(embeds, { attachmentNames: files.map((file) => file.filename) });
  if (built.error !== undefined) return bad(built.error);

  if (dest.platform === "fluxer" && !env.FLUXER_BOT_TOKEN) {
    console.error("send failed", "missing FLUXER_BOT_TOKEN");
    return json({ error: platformUnavailable(dest.platform) }, 502);
  }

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
        ? await postFiles(env, dest, payload, files)
        : await post(env, dest, payload);
  } catch (error) {
    console.error("send failed", error);
    return json({ error: platformUnavailable(dest.platform) }, 502);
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
