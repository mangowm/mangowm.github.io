import { editMessage } from "./edit.ts";
import { createForumPost } from "./forum.ts";
import { handleGithub } from "./github.ts";
import { exportLevels, importLevels, type LevelRow } from "./levels-csv.ts";
import type { TierEnv } from "./levelroles.ts";
import { handlePanelComponent, type PanelHandler } from "./panel.ts";
import type { Platform } from "./platform.ts";
import { docsUrl, embed, sectionFor, type SectionLookup } from "./preview.ts";
import { leaderboard } from "./rank.ts";
import { ephemeral, json } from "./responses.ts";
import { ROLE_NAMESPACE, createRolePanel, editRolePanel, handleRoleComponent } from "./roles.ts";
import { sendMessage } from "./send.ts";

export type AppEnv = TierEnv & {
  DISCORD_BOT_TOKEN: string;
  GATEWAY_SECRET?: string;
  DISCORD_PUBLIC_KEY?: string;
  GITHUB_WEBHOOK_SECRET?: string;
  GITHUB_ORG?: string;
  GITHUB_REPOS?: string;
  GITHUB_BRANCHES?: string;
  GITHUB_FEEDS?: string;
  GITHUB_INCLUDE_PRIVATE?: string;
  GITHUB_SILENT_PUSH?: string;
  FLUXER_BOT_TOKEN?: string;
  FLUXER_API_URL?: string;
  FLUXER_GATEWAY_URL?: string;
  FLUXER_MEDIA_URL?: string;
  WELCOME_CHANNEL_ID?: string;
  FLUXER_WELCOME_CHANNEL_ID?: string;
  BOOST_CHANNEL_ID?: string;
  LEVEL_CHANNEL_ID?: string;
  FLUXER_LEVEL_CHANNEL_ID?: string;
  GATEWAY?: {
    getByName(name: string): {
      getPanelConfig(messageId: string): unknown;
      savePanelConfig(messageId: string, config: unknown): unknown;
      deletePanelConfig(messageId: string): unknown;
    };
  };
};

export type GatewayLike = {
  start(): unknown;
  state(): unknown;
  importLevels(rows: [string, number][], platform: Platform): number | Promise<number>;
  exportLevels(platform: Platform): LevelRow[] | Promise<LevelRow[]>;
};

export type FluxerGatewayLike = {
  start(): unknown;
  state(): unknown;
};

export type AppDeps = {
  ctx?: { waitUntil(work: Promise<unknown>): void };
  getGateway(env: AppEnv): GatewayLike;
  getFluxerGateway?(env: AppEnv): FluxerGatewayLike | undefined;
};

export type AppInteraction = {
  type: number;
  application_id: string;
  token: string;
  guild_id?: string;
  member?: { user?: { id?: string; bot?: boolean }; roles?: string[] };
  data?: {
    name?: string;
    options?: { name: string; value?: unknown }[];
    custom_id?: unknown;
    component_type?: number;
    values?: unknown[];
  };
  message?: { id?: string; components?: unknown[] };
};

type PreviewInteraction = {
  data?: { options?: { name: string; value?: unknown }[] };
};

type CommandHandler = (
  interaction: AppInteraction,
  env: AppEnv,
  deps: AppDeps,
) => Response | Promise<Response>;

const commands = new Map<string, CommandHandler>([
  ["preview", preview],
  ["leaderboard", leaderboard],
]);
const panels: Record<string, PanelHandler<AppInteraction, AppEnv>> = {
  [ROLE_NAMESPACE]: handleRoleComponent,
};

export async function handle(request: Request, env: AppEnv, deps: AppDeps): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === "GET" && url.pathname === "/") {
    return Response.redirect(new URL("/builder", url).href, 307);
  }

  if (request.method === "POST" && url.pathname === "/connect") {
    if (request.headers.get("x-gateway-secret") !== env.GATEWAY_SECRET) {
      return new Response("unauthorized", { status: 401 });
    }

    return json(await deps.getGateway(env).start());
  }

  if (request.method === "GET" && url.pathname === "/status") {
    if (request.headers.get("x-gateway-secret") !== env.GATEWAY_SECRET) {
      return new Response("unauthorized", { status: 401 });
    }

    return json(await deps.getGateway(env).state());
  }

  if (request.method === "POST" && url.pathname === "/fluxer/connect") {
    if (request.headers.get("x-gateway-secret") !== env.GATEWAY_SECRET) {
      return new Response("unauthorized", { status: 401 });
    }

    const gateway = deps.getFluxerGateway?.(env);
    if (!gateway) return new Response("fluxer bridge is not configured", { status: 503 });
    return json(await gateway.start());
  }

  if (request.method === "GET" && url.pathname === "/fluxer/status") {
    if (request.headers.get("x-gateway-secret") !== env.GATEWAY_SECRET) {
      return new Response("unauthorized", { status: 401 });
    }

    const gateway = deps.getFluxerGateway?.(env);
    if (!gateway) return new Response("fluxer bridge is not configured", { status: 503 });
    return json(await gateway.state());
  }

  if (request.method === "POST" && url.pathname === "/send") {
    if (request.headers.get("x-gateway-secret") !== env.GATEWAY_SECRET) {
      return new Response("unauthorized", { status: 401 });
    }

    return sendMessage(request, env);
  }

  if (request.method === "PATCH" && url.pathname === "/messages") {
    if (request.headers.get("x-gateway-secret") !== env.GATEWAY_SECRET) {
      return new Response("unauthorized", { status: 401 });
    }

    return editMessage(request, env);
  }

  if (request.method === "POST" && url.pathname === "/forum/posts") {
    if (request.headers.get("x-gateway-secret") !== env.GATEWAY_SECRET) {
      return new Response("unauthorized", { status: 401 });
    }

    return createForumPost(request, env);
  }

  if (request.method === "POST" && url.pathname === "/levels/import") {
    if (request.headers.get("x-gateway-secret") !== env.GATEWAY_SECRET) {
      return new Response("unauthorized", { status: 401 });
    }

    return importLevels(request, deps.getGateway(env));
  }

  if (request.method === "GET" && url.pathname === "/levels/export") {
    if (request.headers.get("x-gateway-secret") !== env.GATEWAY_SECRET) {
      return new Response("unauthorized", { status: 401 });
    }

    return exportLevels(request, deps.getGateway(env));
  }

  if (request.method === "POST" && url.pathname === "/roles/panel") {
    if (request.headers.get("x-gateway-secret") !== env.GATEWAY_SECRET) {
      return new Response("unauthorized", { status: 401 });
    }

    return createRolePanel(request, env);
  }

  if (request.method === "PATCH" && url.pathname === "/roles/panel") {
    if (request.headers.get("x-gateway-secret") !== env.GATEWAY_SECRET) {
      return new Response("unauthorized", { status: 401 });
    }

    return editRolePanel(request, env);
  }

  if (url.pathname === "/github") return handleGithub(request, env);

  return interactions(request, env, deps);
}

async function interactions(request: Request, env: AppEnv, deps: AppDeps): Promise<Response> {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 });

  const body = await request.text();
  if (!(await verify(request, body, env.DISCORD_PUBLIC_KEY))) {
    return new Response("invalid request signature", { status: 401 });
  }

  let interaction: AppInteraction;
  try {
    interaction = JSON.parse(body) as AppInteraction;
  } catch {
    return new Response("invalid payload", { status: 400 });
  }

  if (interaction.type === 1) return json({ type: 1 });
  if (interaction.type === 3) return handlePanelComponent(interaction, env, panels);
  if (interaction.type !== 2) return new Response("unsupported interaction", { status: 400 });

  const name = interaction.data?.name;
  const command = typeof name === "string" ? commands.get(name) : undefined;
  if (!command) return new Response("unknown command", { status: 404 });

  return command(interaction, env, deps);
}

async function verify(
  request: Request,
  body: string,
  publicKey: string | undefined,
): Promise<boolean> {
  const signature = request.headers.get("x-signature-ed25519");
  const timestamp = request.headers.get("x-signature-timestamp");
  if (!signature || !timestamp || !publicKey) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    decodeHex(publicKey),
    { name: "Ed25519" },
    false,
    ["verify"],
  );
  const data = new TextEncoder().encode(timestamp + body);
  return crypto.subtle.verify({ name: "Ed25519" }, key, decodeHex(signature), data);
}

function decodeHex(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

async function preview(interaction: PreviewInteraction): Promise<Response> {
  const input = interaction.data?.options?.find((option) => option.name === "url")?.value;
  const url = docsUrl(input);
  if (!url) {
    return ephemeral(
      "Use a docs link such as `https://mangowm.github.io/docs/wm/quick-start/#initial-setup`.",
    );
  }

  let found: SectionLookup;
  try {
    found = await sectionFor(url);
  } catch {
    return ephemeral("The preview index is unavailable. Open the link instead.");
  }

  if (found.error === "page") return ephemeral("That page has no previews.");
  if (found.error === "anchor") return ephemeral("That link has no section.");
  if (found.error === "section") {
    return ephemeral(`No section \`#${url.hash.slice(1)}\`.`);
  }

  return json({
    type: 4,
    data: { embeds: [embed(found.base, found.section, found.part, url)] },
  });
}
