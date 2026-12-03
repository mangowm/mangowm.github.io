import { createForumThread, getChannel } from "./discord.js";
import { buildEmbeds } from "./embed.js";
import { json } from "./responses.js";

const SNOWFLAKE = /^\d{17,20}$/;
const FORUM_TYPES = new Set([15, 16]);
const FIELDS = new Set(["channelId", "name", "content", "embeds", "tags"]);

export async function createForumPost(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return bad("invalid json");
  }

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

  if (!content && !embeds) {
    return bad("content or embeds is required");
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

  let response;
  try {
    response = await createForumThread(env, channelId, {
      name: title,
      message: {
        ...(content ? { content } : {}),
        ...(embeds ? { embeds } : {}),
        allowed_mentions: { parse: [] },
      },
      ...(tags.length > 0 ? { applied_tags: tags } : {}),
    });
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

function bad(error) {
  return json({ error }, 400);
}
