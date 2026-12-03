import { createForumThread, createForumThreadFiles, getChannel } from "./discord.js";
import { buildEmbeds } from "./embed.js";
import { json } from "./responses.js";

const SNOWFLAKE = /^\d{17,20}$/;
const FORUM_TYPES = new Set([15, 16]);
const FIELDS = new Set(["channelId", "name", "content", "embeds", "tags"]);
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_PNG = 10 * 1024 * 1024;

export async function createForumPost(request, env) {
  const parsed = await readRequest(request);
  if (parsed.error) return bad(parsed.error);

  const { body, image } = parsed;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return bad("expected an object");
  }

  const unknown = Object.keys(body).filter((key) => !FIELDS.has(key));
  if (unknown.length > 0) {
    return bad(`unsupported fields: ${unknown.join(", ")}`);
  }

  const { channelId, name } = body;
  if (typeof channelId !== "string" || !SNOWFLAKE.test(channelId)) {
    return bad("invalid channelId");
  }
  if (typeof name !== "string") {
    return bad("invalid name");
  }

  const title = name.trim();
  if (title.length === 0 || title.length > 100) {
    return bad("name must be 1-100 characters");
  }

  let content = null;
  if (body.content !== undefined) {
    if (typeof body.content !== "string") {
      return bad("invalid content");
    }

    content = body.content.trim();
    if (content.length > 2000) {
      return bad("content must be at most 2000 characters");
    }
    if (content.length === 0) content = null;
  }

  let embeds = null;
  if (body.embeds !== undefined) {
    const built = buildEmbeds(body.embeds);
    if (built.error) return bad(built.error);
    embeds = built.embeds;
  }

  if (!content && !embeds && !image) {
    return bad("content, embeds or a PNG image is required");
  }

  let tags = [];
  if (body.tags !== undefined) {
    if (!Array.isArray(body.tags)) {
      return bad("tags must be an array");
    }
    if (body.tags.length > 5) {
      return bad("at most 5 tags");
    }
    if (!body.tags.every((tag) => typeof tag === "string" && SNOWFLAKE.test(tag))) {
      return bad("invalid tag id");
    }

    tags = body.tags;
  }

  let channel;
  try {
    const response = await getChannel(env, channelId);
    if (!response.ok) return bad("channel not found");
    channel = await response.json();
  } catch (error) {
    console.error("forum channel lookup failed", error);
    return json({ error: "discord unavailable" }, 502);
  }

  if (!FORUM_TYPES.has(channel.type)) {
    return bad("channel is not a forum or media channel");
  }
  if (!channel.guild_id) {
    return bad("channel is not in a server");
  }

  const threadBody = {
    name: title,
    message: {
      ...(content ? { content } : {}),
      ...(embeds ? { embeds } : {}),
      ...(image ? { attachments: [{ id: 0, filename: image.filename }] } : {}),
      allowed_mentions: { parse: [] },
    },
    ...(tags.length > 0 ? { applied_tags: tags } : {}),
  };

  let response;
  try {
    response = image
      ? await createForumThreadFiles(env, channelId, threadBody, [
          { data: image.data, type: "image/png", filename: image.filename },
        ])
      : await createForumThread(env, channelId, threadBody);
  } catch (error) {
    console.error("forum post failed", error);
    return json({ error: "discord unavailable" }, 502);
  }

  if (!response.ok) {
    return new Response(await response.text(), {
      status: response.status,
      headers: { "content-type": "application/json" },
    });
  }

  const thread = await response.json();
  return json(
    {
      channelId,
      threadId: thread.id,
      messageId: thread.message.id,
      url: `https://discord.com/channels/${channel.guild_id}/${thread.id}`,
    },
    201,
  );
}

async function readRequest(request) {
  const type = request.headers.get("content-type") ?? "";
  if (!type.startsWith("multipart/form-data")) {
    try {
      return { body: await request.json() };
    } catch {
      return { error: "invalid json" };
    }
  }

  let data;
  try {
    data = await request.formData();
  } catch {
    return { error: "invalid form data" };
  }

  const payload = data.get("payload_json");
  if (typeof payload !== "string") return { error: "missing payload_json" };

  let body;
  try {
    body = JSON.parse(payload);
  } catch {
    return { error: "invalid payload_json" };
  }

  if (data.has("files[1]")) return { error: "only one image is supported" };

  const upload = data.get("files[0]");
  if (!upload || typeof upload === "string") return { body, image: null };
  if (typeof upload.arrayBuffer !== "function") return { error: "invalid image" };

  if (upload.size === 0) return { error: "image is empty" };
  if (upload.size > MAX_PNG) return { error: "image must be 10 MiB or smaller" };

  const bytes = new Uint8Array(await upload.arrayBuffer());
  if (!PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) {
    return { error: "image must be a PNG" };
  }

  const filename = /\.png$/i.test(upload.name) ? upload.name : "image.png";
  return { body, image: { data: bytes, filename } };
}

function bad(error) {
  return json({ error }, 400);
}
