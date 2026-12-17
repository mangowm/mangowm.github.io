import { post } from "./messaging.ts";
import type { MessagingEnv, Platform } from "./platform.ts";

const DOCS_ORIGIN = "https://mangowm.github.io";
const PREVIEWS_BASE = `${DOCS_ORIGIN}/docs/_previews/`;
const EMBED_COLOR = 0xd97706;
const URL_RE = /https?:\/\/[^\s<>()[\]"']+/g;

export type PreviewSection = {
  title: string;
  parts?: string[];
};

export type PreviewPage = {
  title?: string;
  sections?: Record<string, PreviewSection>;
};

export type PreviewManifest = {
  base?: string;
  pages?: Record<string, PreviewPage>;
};

export type PreviewMessage = {
  id: string;
  channel_id?: string | null;
  content?: string | null;
  webhook_id?: string | null;
  author?: { bot?: boolean } | null;
};

export type PreviewEnv = {
  DISCORD_BOT_TOKEN?: string;
  FLUXER_BOT_TOKEN?: string;
  FLUXER_API_URL?: string;
  FLUXER_GATEWAY_URL?: string;
  FLUXER_MEDIA_URL?: string;
};

export type SectionLookup =
  | { base: string; section: PreviewSection; part: string; error?: undefined }
  | { error: "page"; base?: undefined; section?: undefined; part?: undefined }
  | { error: "anchor"; base?: undefined; section?: undefined; part?: undefined }
  | { error: "section"; base?: undefined; section?: undefined; part?: undefined };

export function docsUrl(input: unknown): URL | null {
  if (typeof input !== "string") return null;

  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }

  if (url.origin !== DOCS_ORIGIN) return null;
  if (!url.pathname.startsWith("/docs/")) return null;
  return url;
}

export function firstDocsLink(content: string): URL | null {
  let fallback: URL | null = null;
  for (const match of content.matchAll(URL_RE)) {
    const url = docsUrl(match[0].replace(/[.,;:!?)\]]+$/, ""));
    if (!url) continue;
    if (url.hash.length > 1) return url;
    fallback ??= url;
  }
  return fallback;
}

export async function sectionFor(url: URL): Promise<SectionLookup> {
  const manifest = await loadManifest(PREVIEWS_BASE);
  const page = manifest.pages?.[url.pathname] ?? manifest.pages?.[`${url.pathname}/`];
  if (!page) return { error: "page" };

  const anchor = url.hash.slice(1);
  if (!anchor) return { error: "anchor" };

  const section = page.sections?.[anchor];
  const [part] = section?.parts ?? [];
  if (!section || !part) return { error: "section" };

  return { base: manifest.base ?? PREVIEWS_BASE, section, part };
}

export const embed = (base: string, section: PreviewSection, part: string, url: URL) => ({
  title: section.title,
  url: url.href,
  color: EMBED_COLOR,
  image: { url: base + part },
});

function correction(error: "page" | "anchor" | "section", url: URL, message: PreviewMessage) {
  const content = error === "page" ? "Page not found." : `No section \`#${url.hash.slice(1)}\`.`;

  return {
    content,
    message_reference: { message_id: message.id, fail_if_not_exists: false },
    allowed_mentions: { parse: [], replied_user: false },
  };
}

export async function previewMessage(
  message: PreviewMessage,
  env: PreviewEnv,
  platform: Platform = "discord",
): Promise<string> {
  if (message.author?.bot || message.webhook_id) return "bot";
  if (!message.content) return "empty";

  const url = firstDocsLink(message.content);
  if (!url) return "no-link";
  const channelId = message.channel_id;
  if (!channelId) return "no-channel";

  let found: SectionLookup;
  try {
    found = await sectionFor(url);
  } catch (error) {
    console.warn("index failed", (error as { message?: unknown } | null)?.message ?? error);
    return "index";
  }
  const destination = { platform, channelId };
  if (found.error === "anchor") return "anchor";
  if (found.error === "page" && /\/v\d+\./.test(url.pathname)) return "page";
  if (found.error) {
    const response = await post(
      env as MessagingEnv,
      destination,
      correction(found.error, url, message),
    );
    return response.ok ? found.error : `post ${response.status}`;
  }

  const response = await post(env as MessagingEnv, destination, {
    embeds: [embed(found.base, found.section, found.part, url)],
  });
  return response.ok ? "posted" : `post ${response.status}`;
}

async function loadManifest(base: string): Promise<PreviewManifest> {
  const response = await fetch(`${base}index.json`, {
    cf: { cacheTtl: 600, cacheEverything: true },
    signal: AbortSignal.timeout(2000),
  });
  if (!response.ok) throw new Error(`index ${response.status}`);
  return (await response.json()) as PreviewManifest;
}
