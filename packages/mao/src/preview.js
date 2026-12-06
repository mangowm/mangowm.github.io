import { post } from "./discord.js";

const DOCS_ORIGIN = "https://mangowm.github.io";
const PREVIEWS_BASE = `${DOCS_ORIGIN}/docs/_previews/`;
const EMBED_COLOR = 0xd97706;
const URL_RE = /https?:\/\/[^\s<>()[\]"']+/g;

export function docsUrl(input) {
  if (typeof input !== "string") return null;

  let url;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }

  if (url.origin !== DOCS_ORIGIN) return null;
  if (!url.pathname.startsWith("/docs/")) return null;
  return url;
}

export function firstDocsLink(content) {
  let fallback = null;
  for (const match of content.matchAll(URL_RE)) {
    const url = docsUrl(match[0].replace(/[.,;:!?)\]]+$/, ""));
    if (!url) continue;
    if (url.hash.length > 1) return url;
    fallback ??= url;
  }
  return fallback;
}

export async function sectionFor(url) {
  const manifest = await loadManifest(PREVIEWS_BASE);
  const page = manifest.pages?.[url.pathname] ?? manifest.pages?.[`${url.pathname}/`];
  if (!page) return { error: "page" };

  const anchor = url.hash.slice(1);
  if (!anchor) return { error: "anchor" };

  const section = page.sections?.[anchor];
  const [part] = section?.parts ?? [];
  if (!part) return { error: "section" };

  return { base: manifest.base ?? PREVIEWS_BASE, section, part };
}

export const embed = (base, section, part, url) => ({
  title: section.title,
  url: url.href,
  color: EMBED_COLOR,
  image: { url: base + part },
});

function correction(error, url, message) {
  const content = error === "page" ? "Page not found." : `No section \`#${url.hash.slice(1)}\`.`;

  return {
    content,
    message_reference: { message_id: message.id, fail_if_not_exists: false },
    allowed_mentions: { parse: [], replied_user: false },
  };
}

export async function previewMessage(message, env) {
  if (message.author?.bot || message.webhook_id) return "bot";
  if (!message.content) return "empty";

  const url = firstDocsLink(message.content);
  if (!url) return "no-link";

  let found;
  try {
    found = await sectionFor(url);
  } catch (error) {
    console.warn("index failed", error?.message ?? error);
    return "index";
  }
  if (found.error === "anchor") return "anchor";
  if (found.error === "page" && /\/v\d+\./.test(url.pathname)) return "page";
  if (found.error) {
    const response = await post(env, message.channel_id, correction(found.error, url, message));
    return response.ok ? found.error : `post ${response.status}`;
  }

  const response = await post(env, message.channel_id, {
    embeds: [embed(found.base, found.section, found.part, url)],
  });
  return response.ok ? "posted" : `post ${response.status}`;
}

async function loadManifest(base) {
  const response = await fetch(`${base}index.json`, {
    cf: { cacheTtl: 600, cacheEverything: true },
    signal: AbortSignal.timeout(2000),
  });
  if (!response.ok) throw new Error(`index ${response.status}`);
  return response.json();
}
