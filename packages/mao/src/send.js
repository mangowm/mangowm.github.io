import { post, postFiles } from "./discord.js";
import { readMultipartRequest } from "./uploads.js";
import { buildEmbeds } from "./embed.js";
import { json } from "./responses.js";

const CHANNEL = /^\d{17,20}$/;

export async function sendMessage(request, env) {
  const parsed = await readMultipartRequest(request, { maxFiles: 10 });
  if (parsed.error) return bad(parsed.error);

  const { body, files } = parsed;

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

  const built = buildEmbeds(embeds, { attachmentNames: files.map((file) => file.filename) });
  if (built.error) return bad(built.error);

  let response;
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

function bad(error) {
  return json({ error }, 400);
}
