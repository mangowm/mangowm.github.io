const EMBEDS_PER_MESSAGE = 10;
const TOTAL_CHARACTERS = 6000;
const FIELDS_PER_EMBED = 25;

const LIMITS = {
  title: 256,
  description: 4096,
  fieldName: 256,
  fieldValue: 1024,
  footer: 2048,
  author: 256,
};

const EMBED_KEYS = new Set([
  "title",
  "description",
  "url",
  "timestamp",
  "color",
  "footer",
  "image",
  "thumbnail",
  "author",
  "fields",
]);

class EmbedError extends Error {}

export type BuiltEmbedAuthor = { name: string; url?: string; icon_url?: string };
export type BuiltEmbedFooter = { text: string; icon_url?: string };
export type BuiltEmbedMedia = { url: string };
export type BuiltEmbedField = { name: string; value: string; inline?: boolean };

export type BuiltEmbed = {
  title?: string;
  description?: string;
  url?: string;
  timestamp?: string;
  color?: number;
  footer?: BuiltEmbedFooter;
  image?: BuiltEmbedMedia;
  thumbnail?: BuiltEmbedMedia;
  author?: BuiltEmbedAuthor;
  fields?: BuiltEmbedField[];
};

export type EmbedResult =
  | { embeds: BuiltEmbed[]; error?: undefined }
  | { error: string; embeds?: undefined };

export type BuildEmbedsOptions = { attachmentNames?: readonly string[] };

export function buildEmbeds(
  input: unknown,
  { attachmentNames = [] }: BuildEmbedsOptions = {},
): EmbedResult {
  if (!Array.isArray(input) || input.length === 0) {
    return { error: "embeds must be a non-empty array" };
  }

  if (input.length > EMBEDS_PER_MESSAGE) {
    return { error: `at most ${EMBEDS_PER_MESSAGE} embeds per message` };
  }

  try {
    const attachments = new Map<string, number>();
    for (const filename of attachmentNames) {
      const key = normalizeFilename(filename);
      attachments.set(key, (attachments.get(key) ?? 0) + 1);
    }
    const embeds = (input as unknown[]).map((embed, index) =>
      buildEmbed(embed, `embeds[${index}]`, attachments),
    );
    const total = embeds.reduce((sum, embed) => sum + embedLength(embed), 0);

    if (total > TOTAL_CHARACTERS) {
      return { error: `embeds total ${total} characters, the limit is ${TOTAL_CHARACTERS}` };
    }

    return { embeds };
  } catch (error) {
    if (error instanceof EmbedError) return { error: error.message };
    throw error;
  }
}

function buildEmbed(
  input: unknown,
  path: string,
  attachmentNames: Map<string, number>,
): BuiltEmbed {
  if (!isRecord(input)) throw new EmbedError(`${path} must be an object`);

  const unsupported = Object.keys(input).filter((key) => !EMBED_KEYS.has(key));
  if (unsupported.length > 0) {
    throw new EmbedError(`${path} has unsupported fields: ${unsupported.join(", ")}`);
  }

  const embed: BuiltEmbed = {};

  const title = text(input.title, `${path}.title`, LIMITS.title);
  if (title) embed.title = title;

  const description = text(input.description, `${path}.description`, LIMITS.description);
  if (description) embed.description = description;

  const url = webUrl(input.url, `${path}.url`);
  if (url) embed.url = url;

  const timestamp = date(input.timestamp, `${path}.timestamp`);
  if (timestamp) embed.timestamp = timestamp;

  const color = colorValue(input.color, `${path}.color`);
  if (color !== null) embed.color = color;

  const footer = buildFooter(input.footer, `${path}.footer`);
  if (footer) embed.footer = footer;

  const image = buildMedia(input.image, `${path}.image`, attachmentNames);
  if (image) embed.image = image;

  const thumbnail = buildMedia(input.thumbnail, `${path}.thumbnail`, attachmentNames);
  if (thumbnail) embed.thumbnail = thumbnail;

  const author = buildAuthor(input.author, `${path}.author`);
  if (author) embed.author = author;

  const fields = buildFields(input.fields, `${path}.fields`);
  if (fields) embed.fields = fields;

  if (!hasContent(embed)) {
    throw new EmbedError(
      `${path} needs a title, description, fields, author, footer, image or thumbnail`,
    );
  }

  return embed;
}

function buildFooter(input: unknown, path: string): BuiltEmbedFooter | null {
  if (input === undefined) return null;
  if (!isRecord(input)) throw new EmbedError(`${path} must be an object`);

  const unsupported = Object.keys(input).filter((key) => key !== "text" && key !== "icon_url");
  if (unsupported.length > 0) {
    throw new EmbedError(`${path} has unsupported fields: ${unsupported.join(", ")}`);
  }

  const footer: BuiltEmbedFooter = {
    text: requiredText(input.text, `${path}.text`, LIMITS.footer),
  };

  const icon = webUrl(input.icon_url, `${path}.icon_url`);
  if (icon) footer.icon_url = icon;

  return footer;
}

function buildMedia(
  input: unknown,
  path: string,
  attachmentNames: Map<string, number>,
): BuiltEmbedMedia | null {
  if (input === undefined) return null;
  if (!isRecord(input)) throw new EmbedError(`${path} must be an object`);

  const unsupported = Object.keys(input).filter((key) => key !== "url");
  if (unsupported.length > 0) {
    throw new EmbedError(`${path} has unsupported fields: ${unsupported.join(", ")}`);
  }

  const url = mediaUrl(input.url, `${path}.url`, attachmentNames);
  return { url };
}

function buildAuthor(input: unknown, path: string): BuiltEmbedAuthor | null {
  if (input === undefined) return null;
  if (!isRecord(input)) throw new EmbedError(`${path} must be an object`);

  const unsupported = Object.keys(input).filter(
    (key) => key !== "name" && key !== "url" && key !== "icon_url",
  );
  if (unsupported.length > 0) {
    throw new EmbedError(`${path} has unsupported fields: ${unsupported.join(", ")}`);
  }

  const author: BuiltEmbedAuthor = {
    name: requiredText(input.name, `${path}.name`, LIMITS.author),
  };

  const url = webUrl(input.url, `${path}.url`);
  if (url) author.url = url;

  const icon = webUrl(input.icon_url, `${path}.icon_url`);
  if (icon) author.icon_url = icon;

  return author;
}

function buildFields(input: unknown, path: string): BuiltEmbedField[] | null {
  if (input === undefined) return null;
  if (!Array.isArray(input)) throw new EmbedError(`${path} must be an array`);
  if (input.length > FIELDS_PER_EMBED) {
    throw new EmbedError(`${path} can hold at most ${FIELDS_PER_EMBED} fields`);
  }

  return (input as unknown[]).map((field, index) => {
    const at = `${path}[${index}]`;
    if (!isRecord(field)) throw new EmbedError(`${at} must be an object`);

    const unsupported = Object.keys(field).filter(
      (key) => key !== "name" && key !== "value" && key !== "inline",
    );
    if (unsupported.length > 0) {
      throw new EmbedError(`${at} has unsupported fields: ${unsupported.join(", ")}`);
    }

    const built: BuiltEmbedField = {
      name: requiredText(field.name, `${at}.name`, LIMITS.fieldName),
      value: requiredText(field.value, `${at}.value`, LIMITS.fieldValue),
    };

    if (field.inline !== undefined) {
      if (typeof field.inline !== "boolean") {
        throw new EmbedError(`${at}.inline must be true or false`);
      }
      built.inline = field.inline;
    }

    return built;
  });
}

function text(value: unknown, path: string, max: number): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string") throw new EmbedError(`${path} must be a string`);
  return fit(value.trim(), path, max);
}

function requiredText(value: unknown, path: string, max: number): string {
  if (typeof value !== "string") throw new EmbedError(`${path} must be a string`);

  const trimmed = value.trim();
  if (trimmed.length === 0) throw new EmbedError(`${path} cannot be empty`);

  return fit(trimmed, path, max);
}

function fit(value: string, path: string, max: number): string {
  if (value.length > max) throw new EmbedError(`${path} must be at most ${max} characters`);
  return value;
}

function webUrl(value: unknown, path: string): string | null {
  if (value === undefined) return null;
  return requiredUrl(value, path);
}

function requiredUrl(value: unknown, path: string): string {
  if (typeof value !== "string") throw new EmbedError(`${path} must be a URL string`);

  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new EmbedError(`${path} must be an http or https URL`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new EmbedError(`${path} must be an http or https URL`);
  }

  return url.href;
}

function normalizeFilename(filename: string): string {
  return filename.normalize("NFC").toLowerCase();
}

function mediaUrl(value: unknown, path: string, attachmentNames: Map<string, number>): string {
  if (typeof value !== "string") throw new EmbedError(`${path} must be a URL string`);

  const attachment = /^attachment:\/\/(.+)$/i.exec(value.trim());
  if (attachment) {
    const filename = attachment[1];
    const matches = attachmentNames.get(normalizeFilename(filename)) ?? 0;
    if (matches === 0) {
      throw new EmbedError(`${path} references an attachment that is not being uploaded`);
    }
    if (matches > 1) {
      throw new EmbedError(`${path} references an ambiguous attachment filename`);
    }
    return `attachment://${filename}`;
  }

  return requiredUrl(value, path);
}

function date(value: unknown, path: string): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" && typeof value !== "number") {
    throw new EmbedError(`${path} must be an ISO 8601 timestamp`);
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new EmbedError(`${path} must be a valid timestamp`);
  }

  return parsed.toISOString();
}

function colorValue(value: unknown, path: string): number | null {
  if (value === undefined) return null;

  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffff) {
      throw new EmbedError(`${path} must be an integer between 0 and 16777215`);
    }

    return value;
  }

  if (typeof value === "string") {
    const match = /^#?([0-9a-f]{6})$/i.exec(value.trim());
    if (!match) throw new EmbedError(`${path} must be a hex colour such as #d97706`);
    return Number.parseInt(match[1], 16);
  }

  if (Array.isArray(value)) {
    if (
      value.length !== 3 ||
      !value.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)
    ) {
      throw new EmbedError(`${path} must be an [r, g, b] array with values from 0 to 255`);
    }

    const [red, green, blue] = value as [number, number, number];
    return (red << 16) | (green << 8) | blue;
  }

  throw new EmbedError(`${path} must be a number, hex colour or [r, g, b] array`);
}

function hasContent(embed: BuiltEmbed): boolean {
  return Boolean(
    embed.title ||
    embed.description ||
    embed.author ||
    embed.footer ||
    embed.image ||
    embed.thumbnail ||
    embed.fields?.length,
  );
}

function embedLength(embed: BuiltEmbed): number {
  let total = 0;

  total += embed.title?.length ?? 0;
  total += embed.description?.length ?? 0;
  total += embed.author?.name.length ?? 0;
  total += embed.footer?.text.length ?? 0;

  for (const field of embed.fields ?? []) {
    total += field.name.length + field.value.length;
  }

  return total;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
