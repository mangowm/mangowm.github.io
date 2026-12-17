import { fluxerWebappUrl } from "./fluxer.ts";
import { createForumThread, createForumThreadFiles, getChannel } from "./messaging.ts";
import {
  parseDestination,
  platformUnavailable,
  validPlatformId,
  type MessagingEnv,
  type Platform,
} from "./platform.ts";
import { buildEmbeds, type BuiltEmbed } from "./embed.ts";
import { readMultipartRequest, type UploadFile } from "./uploads.ts";
import { json } from "./responses.ts";

const FORUM_TYPES = new Set([15, 16]);
const FIELDS = new Set(["channelId", "platform", "name", "content", "embeds", "tags"]);
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_PNG = 20 * 1024 * 1024;

type ForumEnv = MessagingEnv;

type PngResult =
  | { image: UploadFile | null; error?: undefined }
  | { error: string; image?: undefined };

type ThreadBody = {
  name: string;
  message: {
    content?: string;
    embeds?: BuiltEmbed[];
    attachments?: { id: number; filename: string }[];
    allowed_mentions: { parse: never[] };
  };
  applied_tags?: string[];
};

export async function createForumPost(request: Request, env: ForumEnv): Promise<Response> {
  const parsed = await readMultipartRequest(request, {
    maxFiles: 1,
    maxFileSize: MAX_PNG,
    fileLabel: "image",
  });
  if (parsed.error !== undefined) return bad(parsed.error);
  const { body, files } = parsed;

  const imageResult: PngResult = files.length ? validatePng(files[0]) : { image: null };
  if (imageResult.error !== undefined) return bad(imageResult.error);
  const image = imageResult.image;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return bad("expected an object");
  }

  const input = body as Record<string, unknown>;
  const unknown = Object.keys(input).filter((key) => !FIELDS.has(key));
  if (unknown.length > 0) {
    return bad(`unsupported fields: ${unknown.join(", ")}`);
  }

  const { channelId, platform, name } = input;
  const destination = parseDestination(platform, channelId);
  if (destination.error !== undefined) return bad(destination.error);
  const dest = destination.destination;

  if (typeof name !== "string") {
    return bad("invalid name");
  }

  const title = name.trim();
  if (title.length === 0 || title.length > 100) {
    return bad("name must be 1-100 characters");
  }

  let content: string | null = null;
  if (input.content !== undefined) {
    if (typeof input.content !== "string") {
      return bad("invalid content");
    }

    content = input.content.trim();
    if (content.length > 2000) {
      return bad("content must be at most 2000 characters");
    }
    if (content.length === 0) content = null;
  }

  let embeds: BuiltEmbed[] | null = null;
  if (input.embeds !== undefined) {
    const built = buildEmbeds(input.embeds, {
      attachmentNames: image ? [image.filename] : [],
    });
    if (built.error !== undefined) return bad(built.error);
    embeds = built.embeds;
  }

  if (!content && !embeds && !image) {
    return bad("content, embeds or a PNG image is required");
  }

  let tags: string[] = [];
  if (input.tags !== undefined) {
    const raw = input.tags;
    if (!Array.isArray(raw)) {
      return bad("tags must be an array");
    }
    if (raw.length > 5) {
      return bad("at most 5 tags");
    }
    if (!raw.every((tag) => validPlatformId(dest.platform, tag))) {
      return bad("invalid tag id");
    }

    tags = raw as string[];
  }

  if (dest.platform === "fluxer" && !env.FLUXER_BOT_TOKEN) {
    console.error("forum channel lookup failed", "missing FLUXER_BOT_TOKEN");
    return json({ error: platformUnavailable(dest.platform) }, 502);
  }

  let channel: { type?: number; guild_id?: string };
  try {
    const response = await getChannel(env, dest);
    if (!response.ok) return bad("channel not found");
    channel = (await response.json()) as { type?: number; guild_id?: string };
  } catch (error) {
    console.error("forum channel lookup failed", error);
    return json({ error: platformUnavailable(dest.platform) }, 502);
  }

  if (typeof channel.type !== "number" || !FORUM_TYPES.has(channel.type)) {
    return bad("channel is not a forum or media channel");
  }
  if (!channel.guild_id) {
    return bad("channel is not in a server");
  }

  const threadBody: ThreadBody = {
    name: title,
    message: {
      ...(content ? { content } : {}),
      ...(embeds ? { embeds } : {}),
      ...(image ? { attachments: [{ id: 0, filename: image.filename }] } : {}),
      allowed_mentions: { parse: [] },
    },
    ...(tags.length > 0 ? { applied_tags: tags } : {}),
  };

  let response: Response;
  try {
    response = image
      ? await createForumThreadFiles(env, dest, threadBody, [
          { data: image.data, type: "image/png", filename: image.filename },
        ])
      : await createForumThread(env, dest, threadBody);
  } catch (error) {
    console.error("forum post failed", error);
    return json({ error: platformUnavailable(dest.platform) }, 502);
  }

  if (!response.ok) {
    return new Response(await response.text(), {
      status: response.status,
      headers: { "content-type": "application/json" },
    });
  }

  const thread = (await response.json()) as { id: string; message: { id: string } };
  return json(
    {
      channelId: dest.channelId,
      threadId: thread.id,
      messageId: thread.message.id,
      url: await threadUrl(env, dest.platform, channel.guild_id, thread.id),
    },
    201,
  );
}

async function threadUrl(
  env: ForumEnv,
  platform: Platform,
  guildId: string,
  threadId: string,
): Promise<string> {
  if (platform === "fluxer") {
    const base = await fluxerWebappUrl(env);
    return `${base}/channels/${guildId}/${threadId}`;
  }

  return `https://discord.com/channels/${guildId}/${threadId}`;
}

function validatePng(file: UploadFile): PngResult {
  if (!PNG_SIGNATURE.every((byte, index) => file.data[index] === byte)) {
    return { error: "image must be a PNG" };
  }

  const filename = /\.png$/i.test(file.filename) ? file.filename : "image.png";
  return { image: { ...file, filename } };
}

function bad(error: string): Response {
  return json({ error }, 400);
}
