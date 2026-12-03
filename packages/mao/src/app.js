import { handleGithub } from "./github.js";
import { editMessage } from "./edit.js";
import { createForumPost } from "./forum.js";
import { exportLevels, importLevels } from "./levels-csv.js";
import { handlePanelComponent } from "./panel.js";
import { docsUrl, embed, sectionFor } from "./preview.js";
import { leaderboard } from "./rank.js";
import { ROLE_NAMESPACE, createRolePanel, editRolePanel, handleRoleComponent } from "./roles.js";
import { sendMessage } from "./send.js";
import { ephemeral, json } from "./responses.js";

const commands = new Map([
  ["preview", preview],
  ["leaderboard", leaderboard],
]);
const panels = { [ROLE_NAMESPACE]: handleRoleComponent };

export async function handle(request, env, deps) {
  const url = new URL(request.url);

  if (request.method === "GET" && url.pathname === "/") {
    return Response.redirect(new URL("/builder", url), 307);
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

    return exportLevels(deps.getGateway(env));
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

async function interactions(request, env, deps) {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 });

  const body = await request.text();
  if (!(await verify(request, body, env.DISCORD_PUBLIC_KEY))) {
    return new Response("invalid request signature", { status: 401 });
  }

  let interaction;
  try {
    interaction = JSON.parse(body);
  } catch {
    return new Response("invalid payload", { status: 400 });
  }

  if (interaction.type === 1) return json({ type: 1 });
  if (interaction.type === 3) return handlePanelComponent(interaction, env, panels);
  if (interaction.type !== 2) return new Response("unsupported interaction", { status: 400 });

  const command = commands.get(interaction.data?.name);
  if (!command) return new Response("unknown command", { status: 404 });

  return command(interaction, env, deps);
}

async function verify(request, body, publicKey) {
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

function decodeHex(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

async function preview(interaction) {
  const input = interaction.data.options?.find((option) => option.name === "url")?.value;
  const url = docsUrl(input);
  if (!url) {
    return ephemeral(
      "Use a docs link such as `https://mangowm.github.io/docs/wm/quick-start/#initial-setup`.",
    );
  }

  let found;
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
