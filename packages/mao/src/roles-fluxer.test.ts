import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { handle } from "./app.ts";
import { applyRole, handleRoleReaction } from "./roles.ts";
import { configureRetry } from "./retry.ts";

configureRetry({ baseDelayMs: 0, maxDelayMs: 0, sleep: async () => {} });

const SECRET = "gateway-secret";
const CHANNEL = "123456789012345678";
const GUILD = "999999999999999999";
const USER = "424242424242424242";
const ROLE = "555555555555555555";

const env = {
  DISCORD_BOT_TOKEN: "discord-token",
  FLUXER_BOT_TOKEN: "fluxer-token",
  FLUXER_API_URL: "https://fluxer.test/api",
  GATEWAY_SECRET: SECRET,
};

const deps = {
  getGateway: () => ({
    start: async () => ({}),
    state: async () => ({}),
    importLevels: async () => 0,
    exportLevels: async () => [],
  }),
};

const discovery = {
  endpoints: {
    api: "https://fluxer.test/api",
    gateway: "wss://fluxer.test/gateway",
    media: "https://fluxer.test/media",
    webapp: "https://fluxer.test",
  },
};

type FetchCall = { url: string; init?: RequestInit };

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function stubFetch(respond: () => Response): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      calls.push({ url, init });
      if (url === "https://fluxer.com/.well-known/fluxer") {
        return new Response(JSON.stringify(discovery), { status: 200 });
      }
      return respond();
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Fluxer role updates", () => {
  it("adds roles through the Fluxer guild member role endpoint", async () => {
    const calls = stubFetch(() => new Response(null, { status: 204 }));
    const result = await applyRole(env, {
      guildId: GUILD,
      userId: USER,
      roleId: ROLE,
      action: "add",
      reason: "Level 15 reward",
      platform: "fluxer",
    });

    expect(result).toEqual({ ok: true });
    const roleCall = calls.find((call) => call.url.includes("/roles/"));
    expect(roleCall?.url).toBe(
      `https://fluxer.test/api/guilds/${GUILD}/members/${USER}/roles/${ROLE}`,
    );
    expect(roleCall?.init?.method).toBe("PUT");
    expect(roleCall?.init?.headers).toMatchObject({
      authorization: "Bot fluxer-token",
      "x-audit-log-reason": encodeURIComponent("Level 15 reward"),
    });
  });

  it("treats a missing Fluxer role on removal as already removed", async () => {
    const calls = stubFetch(() => new Response("{}", { status: 404 }));
    const result = await applyRole(env, {
      guildId: GUILD,
      userId: USER,
      roleId: ROLE,
      action: "remove",
      platform: "fluxer",
    });

    expect(result).toEqual({ ok: true });
    expect(calls.find((call) => call.url.includes("/roles/"))?.init?.method).toBe("DELETE");
  });

  it("uses platform-specific failure messages", async () => {
    stubFetch(() => new Response("{}", { status: 403 }));
    const forbidden = await applyRole(env, {
      guildId: GUILD,
      userId: USER,
      roleId: ROLE,
      action: "add",
      platform: "fluxer",
    });
    expect(forbidden).toEqual({
      error: "I can't manage that role. My role must be above it, and I need Manage Roles.",
    });

    stubFetch(() => new Response("{}", { status: 400 }));
    const rejected = await applyRole(env, {
      guildId: GUILD,
      userId: USER,
      roleId: ROLE,
      action: "add",
      platform: "fluxer",
    });
    expect(rejected).toEqual({ error: "Fluxer rejected the role change. Try again." });
  });

  it("does not attempt Fluxer role calls without a Fluxer token", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const result = await applyRole(
      { ...env, FLUXER_BOT_TOKEN: undefined },
      {
        guildId: GUILD,
        userId: USER,
        roleId: ROLE,
        action: "add",
        platform: "fluxer",
      },
    );

    expect(result).toEqual({ error: "Fluxer role updates are not configured." });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("Fluxer role panels", () => {
  const MESSAGE = "555555555555555555";
  const OTHER = "666666666666666666";

  type StoredGateway = {
    store: Map<string, unknown>;
    getPanelConfig: (key: string) => Promise<unknown>;
    savePanelConfig: (key: string, config: unknown) => Promise<void>;
    deletePanelConfig: (key: string) => Promise<void>;
  };

  function gatewayStub(initial: Record<string, unknown> = {}): StoredGateway {
    const store = new Map<string, unknown>(Object.entries(initial));
    return {
      store,
      getPanelConfig: async (key) => store.get(key) ?? null,
      savePanelConfig: async (key, config) => {
        store.set(key, config);
      },
      deletePanelConfig: async (key) => {
        store.delete(key);
      },
    };
  }

  function jsonResponse(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  function stubFluxer(
    handler: (url: string, init: RequestInit | undefined) => Response | undefined,
  ): FetchCall[] {
    const calls: FetchCall[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input);
        calls.push({ url, init });
        if (url === "https://fluxer.com/.well-known/fluxer") {
          return new Response(JSON.stringify(discovery), { status: 200 });
        }
        return handler(url, init) ?? new Response("not found", { status: 404 });
      }),
    );
    return calls;
  }

  function roleRequest(body: Record<string, unknown>, method = "POST"): Request {
    return new Request("https://worker.test/roles/panel", {
      method,
      headers: { "content-type": "application/json", "x-gateway-secret": SECRET },
      body: JSON.stringify({ platform: "fluxer", ...body }),
    });
  }

  function reactionInput(overrides: Record<string, unknown> = {}) {
    return {
      messageId: MESSAGE,
      guildId: GUILD,
      userId: USER,
      emoji: "✅",
      memberRoles: [] as string[],
      ...overrides,
    };
  }

  it("posts a Fluxer panel with legend content, seeded reactions and stored config", async () => {
    const gateway = gatewayStub();
    const calls = stubFluxer((url, init) => {
      if (url.endsWith(`/channels/${CHANNEL}`)) {
        return jsonResponse({ id: CHANNEL, guild_id: GUILD });
      }
      if (url.endsWith(`/guilds/${GUILD}/roles`)) {
        return jsonResponse([
          { id: GUILD, name: "@everyone" },
          { id: ROLE, name: "Verify" },
          { id: OTHER, name: "Member" },
        ]);
      }
      if (url.endsWith(`/channels/${CHANNEL}/messages`) && init?.method === "POST") {
        return jsonResponse({ id: MESSAGE });
      }
      if (url.includes("/reactions/")) return new Response(null, { status: 204 });
      return undefined;
    });

    const response = await handle(
      roleRequest({
        channelId: CHANNEL,
        embeds: [{ title: "✅ Verification", description: "Click Verify." }],
        roles: [ROLE],
        labels: { [ROLE]: "Verify" },
        replies: { added: "Verified", already: "You're already verified." },
        mode: "add",
        layout: "buttons",
      }),
      { ...env, GATEWAY: { getByName: () => gateway } },
      deps,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      platform: "fluxer",
      channelId: CHANNEL,
      messageId: MESSAGE,
      url: `https://fluxer.test/channels/${GUILD}/${CHANNEL}/${MESSAGE}`,
      roles: [ROLE],
      labels: { [ROLE]: "Verify" },
      replies: { added: "Verified", already: "You're already verified." },
      mode: "add",
      layout: "buttons",
      reactions: [{ emoji: "✅", roleId: ROLE, label: "Verify" }],
    });

    const post = calls.find(
      (call) => call.url.endsWith(`/channels/${CHANNEL}/messages`) && call.init?.method === "POST",
    )!;
    expect(JSON.parse(String(post.init?.body))).toEqual({
      embeds: [{ title: "✅ Verification", description: "Click Verify." }],
      content: "React with ✅ to get Verify.",
      allowed_mentions: {},
    });

    const seed = calls.find(
      (call) =>
        call.url.endsWith(
          `/channels/${CHANNEL}/messages/${MESSAGE}/reactions/${encodeURIComponent("✅")}/@me`,
        ) && call.init?.method === "PUT",
    );
    expect(seed).toBeTruthy();

    expect(gateway.store.get(`fluxer:${MESSAGE}`)).toEqual({
      platform: "fluxer",
      mode: "add",
      roles: [{ emoji: "✅", roleId: ROLE, label: "Verify" }],
      replies: { added: "Verified", already: "You're already verified." },
    });
  });

  it("edits a Fluxer panel and swaps old seeded reactions", async () => {
    const gateway = gatewayStub({
      [`fluxer:${MESSAGE}`]: {
        platform: "fluxer",
        mode: "toggle",
        roles: [{ emoji: "🔵", roleId: OTHER, label: "Old" }],
        replies: { added: "Old reply" },
      },
    });
    const calls = stubFluxer((url, init) => {
      if (url.endsWith(`/channels/${CHANNEL}`)) {
        return jsonResponse({ id: CHANNEL, guild_id: GUILD });
      }
      if (url.endsWith(`/guilds/${GUILD}/roles`)) {
        return jsonResponse([
          { id: GUILD, name: "@everyone" },
          { id: ROLE, name: "Verify" },
          { id: OTHER, name: "Member" },
        ]);
      }
      if (url.endsWith(`/channels/${CHANNEL}/messages/${MESSAGE}`) && init?.method === "PATCH") {
        return jsonResponse({ id: MESSAGE });
      }
      if (url.includes("/reactions/")) return new Response(null, { status: 204 });
      return undefined;
    });

    const response = await handle(
      roleRequest(
        {
          channelId: CHANNEL,
          messageId: MESSAGE,
          embeds: [{ title: "Updated" }],
          roles: [ROLE],
          mode: "toggle",
          layout: "select",
        },
        "PATCH",
      ),
      { ...env, GATEWAY: { getByName: () => gateway } },
      deps,
    );

    expect(response.status).toBe(200);
    const patch = calls.find(
      (call) =>
        call.url.endsWith(`/channels/${CHANNEL}/messages/${MESSAGE}`) &&
        call.init?.method === "PATCH",
    )!;
    expect(JSON.parse(String(patch.init?.body))).toEqual({
      embeds: [{ title: "Updated" }],
      content: "React with ✅ to get Verify.",
      allowed_mentions: {},
    });
    expect(
      calls.some(
        (call) =>
          call.url.endsWith(
            `/channels/${CHANNEL}/messages/${MESSAGE}/reactions/${encodeURIComponent("🔵")}/@me`,
          ) && call.init?.method === "DELETE",
      ),
    ).toBe(true);
    expect(
      calls.some(
        (call) =>
          call.url.endsWith(
            `/channels/${CHANNEL}/messages/${MESSAGE}/reactions/${encodeURIComponent("✅")}/@me`,
          ) && call.init?.method === "PUT",
      ),
    ).toBe(true);
    expect(gateway.store.get(`fluxer:${MESSAGE}`)).toMatchObject({
      platform: "fluxer",
      mode: "toggle",
      roles: [{ emoji: "✅", roleId: ROLE, label: "Verify" }],
    });
  });

  it("accepts short Fluxer ids and rejects invalid ones", async () => {
    const gateway = gatewayStub();
    const invalidCalls = stubFluxer(() => undefined);
    const invalid = await handle(
      roleRequest({ channelId: "123", embeds: [], roles: [ROLE] }),
      { ...env, GATEWAY: { getByName: () => gateway } },
      deps,
    );
    expect(invalid.status).toBe(400);
    await expect(invalid.json()).resolves.toEqual({ error: "invalid channelId" });
    expect(invalidCalls).toHaveLength(0);

    const calls = stubFluxer((url, init) => {
      if (url.endsWith("/channels/12345")) {
        return jsonResponse({ id: "12345", guild_id: "99999" });
      }
      if (url.endsWith("/guilds/99999/roles")) {
        return jsonResponse([
          { id: "99999", name: "@everyone" },
          { id: "67890", name: "Role" },
        ]);
      }
      if (url.endsWith("/channels/12345/messages") && init?.method === "POST") {
        return jsonResponse({ id: "54321" });
      }
      if (url.includes("/reactions/")) return new Response(null, { status: 204 });
      return undefined;
    });
    const response = await handle(
      roleRequest({ channelId: "12345", embeds: [{ title: "Roles" }], roles: ["67890"] }),
      { ...env, GATEWAY: { getByName: () => gateway } },
      deps,
    );
    expect(response.status).toBe(200);
    expect(calls.some((call) => call.url.endsWith("/messages"))).toBe(true);
  });

  it("rejects a Fluxer legend over 2000 characters before posting", async () => {
    const gateway = gatewayStub();
    const roles = Array.from({ length: 25 }, (_, index) => String(10000 + index));
    const labels = Object.fromEntries(roles.map((id) => [id, `Role ${id} `.padEnd(80, "x")]));
    const calls = stubFluxer((url) => {
      if (url.endsWith(`/channels/${CHANNEL}`)) {
        return jsonResponse({ id: CHANNEL, guild_id: GUILD });
      }
      if (url.endsWith(`/guilds/${GUILD}/roles`)) {
        return jsonResponse([
          { id: GUILD, name: "@everyone" },
          ...roles.map((id) => ({ id, name: `Role ${id}` })),
        ]);
      }
      return undefined;
    });

    const response = await handle(
      roleRequest({
        channelId: CHANNEL,
        embeds: [{ title: "Roles" }],
        roles,
        labels,
      }),
      { ...env, GATEWAY: { getByName: () => gateway } },
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "panel legend is too long for Fluxer; use fewer or shorter role labels",
    });
    expect(calls.some((call) => call.url.endsWith(`/channels/${CHANNEL}/messages`))).toBe(false);
  });

  it("uses matching Fluxer guild emojis for role reactions", async () => {
    const gateway = gatewayStub();
    const calls = stubFluxer((url, init) => {
      if (url.endsWith(`/channels/${CHANNEL}`)) {
        return jsonResponse({ id: CHANNEL, guild_id: GUILD });
      }
      if (url.endsWith(`/guilds/${GUILD}/roles`)) {
        return jsonResponse([
          { id: GUILD, name: "@everyone" },
          { id: ROLE, name: "aerynos" },
          { id: OTHER, name: "arch" },
        ]);
      }
      if (url.endsWith(`/guilds/${GUILD}/emojis`)) {
        return jsonResponse([
          { id: "111111111111111112", name: "aerynos" },
          { id: "111111111111111113", name: "arch" },
        ]);
      }
      if (url.endsWith(`/channels/${CHANNEL}/messages`) && init?.method === "POST") {
        return jsonResponse({ id: MESSAGE });
      }
      if (url.includes("/reactions/")) return new Response(null, { status: 204 });
      return undefined;
    });

    const response = await handle(
      roleRequest({
        channelId: CHANNEL,
        embeds: [{ title: "Distribution Roles" }],
        roles: [ROLE, OTHER],
        labels: { [ROLE]: "Aerynos", [OTHER]: "Arch" },
        mode: "toggle",
      }),
      { ...env, GATEWAY: { getByName: () => gateway } },
      deps,
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { reactions: unknown };
    expect(body.reactions).toEqual([
      { emoji: "aerynos:111111111111111112", roleId: ROLE, label: "Aerynos" },
      { emoji: "arch:111111111111111113", roleId: OTHER, label: "Arch" },
    ]);
    const post = calls.find(
      (call) => call.url.endsWith(`/channels/${CHANNEL}/messages`) && call.init?.method === "POST",
    )!;
    expect(JSON.parse(String(post.init?.body)).content).toBe(
      "React to get a role:\n<:aerynos:111111111111111112> — Aerynos\n<:arch:111111111111111113> — Arch",
    );
    expect(
      calls.some(
        (call) =>
          call.url.endsWith(
            `/channels/${CHANNEL}/messages/${MESSAGE}/reactions/${encodeURIComponent("aerynos:111111111111111112")}/@me`,
          ) && call.init?.method === "PUT",
      ),
    ).toBe(true);
    expect(gateway.store.get(`fluxer:${MESSAGE}`)).toMatchObject({ roles: body.reactions });
  });

  it("applies Fluxer custom emoji reaction roles", async () => {
    const gateway = gatewayStub({
      [`fluxer:${MESSAGE}`]: {
        platform: "fluxer",
        mode: "add",
        roles: [{ emoji: "aerynos:111111111111111112", roleId: ROLE, label: "Aerynos" }],
      },
    });
    const calls = stubFluxer((url, init) => {
      if (
        url.endsWith(`/guilds/${GUILD}/members/${USER}/roles/${ROLE}`) &&
        init?.method === "PUT"
      ) {
        return new Response(null, { status: 204 });
      }
      return undefined;
    });

    const outcome = await handleRoleReaction(
      { ...env, GATEWAY: { getByName: () => gateway } },
      gateway,
      reactionInput({ emoji: "aerynos:111111111111111112" }),
    );

    expect(outcome).toBe("added");
    expect(
      calls.some(
        (call) =>
          call.url.endsWith(`/guilds/${GUILD}/members/${USER}/roles/${ROLE}`) &&
          call.init?.method === "PUT",
      ),
    ).toBe(true);
  });

  it("ignores the query platform selector and requires a body platform", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    for (const platform of ["fluxer", "discord"]) {
      const request = new Request(`https://worker.test/roles/panel?platform=${platform}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "x-gateway-secret": SECRET },
        body: JSON.stringify({
          channelId: CHANNEL,
          messageId: "987654321098765432",
          embeds: [],
          roles: [ROLE],
        }),
      });

      const response = await handle(request, env, deps);
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ error: "invalid platform" });
    }

    expect(fetch).not.toHaveBeenCalled();
  });

  it("applies a Fluxer reaction role without sending a reply", async () => {
    const gateway = gatewayStub({
      [`fluxer:${MESSAGE}`]: {
        platform: "fluxer",
        mode: "toggle",
        roles: [{ emoji: "✅", roleId: ROLE, label: "Verify" }],
        replies: { added: "Verified", removed: "Unverified" },
      },
    });
    const calls = stubFluxer((url, init) => {
      if (
        url.endsWith(`/guilds/${GUILD}/members/${USER}/roles/${ROLE}`) &&
        init?.method === "PUT"
      ) {
        return new Response(null, { status: 204 });
      }
      return undefined;
    });

    const outcome = await handleRoleReaction(
      { ...env, GATEWAY: { getByName: () => gateway } },
      gateway,
      reactionInput(),
    );

    expect(outcome).toBe("added");
    expect(
      calls.some(
        (call) =>
          call.url.endsWith(`/guilds/${GUILD}/members/${USER}/roles/${ROLE}`) &&
          call.init?.method === "PUT",
      ),
    ).toBe(true);
    expect(
      calls.some(
        (call) =>
          call.url.endsWith("/users/@me/channels") ||
          (call.url.endsWith(`/channels/${CHANNEL}/messages`) && call.init?.method === "POST"),
      ),
    ).toBe(false);
  });

  it("returns already without touching roles in add mode", async () => {
    const gateway = gatewayStub({
      [`fluxer:${MESSAGE}`]: {
        platform: "fluxer",
        mode: "add",
        roles: [{ emoji: "✅", roleId: ROLE, label: "Verify" }],
        replies: { already: "You're already verified." },
      },
    });
    const calls = stubFluxer(() => undefined);

    const outcome = await handleRoleReaction(
      { ...env, GATEWAY: { getByName: () => gateway } },
      gateway,
      reactionInput({ memberRoles: [ROLE] }),
    );

    expect(outcome).toBe("already");
    expect(calls.some((call) => call.url.includes("/roles/"))).toBe(false);
    expect(
      calls.some(
        (call) =>
          call.url.endsWith("/users/@me/channels") ||
          (call.url.endsWith(`/channels/${CHANNEL}/messages`) && call.init?.method === "POST"),
      ),
    ).toBe(false);
  });

  it("applies Fluxer grants through the member roles PATCH", async () => {
    const gateway = gatewayStub({
      [`fluxer:${MESSAGE}`]: {
        platform: "fluxer",
        mode: "add",
        roles: [{ emoji: "✅", roleId: ROLE, label: "Verify" }],
        grants: { [ROLE]: [OTHER] },
      },
    });
    const calls = stubFluxer((url, init) => {
      if (url.endsWith(`/guilds/${GUILD}/members/${USER}`) && init?.method === "PATCH") {
        return new Response(null, { status: 204 });
      }
      return undefined;
    });

    const outcome = await handleRoleReaction(
      { ...env, GATEWAY: { getByName: () => gateway } },
      gateway,
      reactionInput(),
    );

    expect(outcome).toBe("added");
    const patch = calls.find(
      (call) =>
        call.url.endsWith(`/guilds/${GUILD}/members/${USER}`) && call.init?.method === "PATCH",
    )!;
    expect(JSON.parse(String(patch.init?.body))).toEqual({ roles: [ROLE, OTHER] });
  });

  it("switches roles in unique mode with one PATCH", async () => {
    const gateway = gatewayStub({
      [`fluxer:${MESSAGE}`]: {
        platform: "fluxer",
        mode: "unique",
        roles: [
          { emoji: "✅", roleId: ROLE, label: "Red" },
          { emoji: "🔵", roleId: OTHER, label: "Blue" },
        ],
      },
    });
    const calls = stubFluxer((url, init) => {
      if (url.endsWith(`/guilds/${GUILD}/members/${USER}`) && init?.method === "PATCH") {
        return new Response(null, { status: 204 });
      }
      return undefined;
    });

    const outcome = await handleRoleReaction(
      { ...env, GATEWAY: { getByName: () => gateway } },
      gateway,
      reactionInput({ emoji: "🔵", memberRoles: [ROLE] }),
    );

    expect(outcome).toBe("added");
    const patch = calls.find(
      (call) =>
        call.url.endsWith(`/guilds/${GUILD}/members/${USER}`) && call.init?.method === "PATCH",
    )!;
    expect(JSON.parse(String(patch.init?.body))).toEqual({ roles: [OTHER] });
  });

  it("falls back to fetching the member when the event omits roles", async () => {
    const gateway = gatewayStub({
      [`fluxer:${MESSAGE}`]: {
        platform: "fluxer",
        mode: "toggle",
        roles: [{ emoji: "✅", roleId: ROLE, label: "Verify" }],
      },
    });
    const calls = stubFluxer((url, init) => {
      if (url.endsWith(`/guilds/${GUILD}/members/${USER}`) && init?.method !== "PATCH") {
        return jsonResponse({ roles: [ROLE] });
      }
      if (
        url.endsWith(`/guilds/${GUILD}/members/${USER}/roles/${ROLE}`) &&
        init?.method === "DELETE"
      ) {
        return new Response(null, { status: 204 });
      }
      return undefined;
    });

    const outcome = await handleRoleReaction(
      { ...env, GATEWAY: { getByName: () => gateway } },
      gateway,
      { ...reactionInput(), memberRoles: undefined },
    );

    expect(outcome).toBe("removed");
    expect(
      calls.some(
        (call) =>
          call.url.endsWith(`/guilds/${GUILD}/members/${USER}/roles/${ROLE}`) &&
          call.init?.method === "DELETE",
      ),
    ).toBe(true);
    expect(calls.some((call) => call.url.endsWith("/users/@me/channels"))).toBe(false);
  });

  it("ignores unknown emoji and missing Fluxer panel config", async () => {
    const gateway = gatewayStub({
      [`fluxer:${MESSAGE}`]: {
        platform: "fluxer",
        mode: "toggle",
        roles: [{ emoji: "✅", roleId: ROLE, label: "Verify" }],
      },
    });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    await expect(
      handleRoleReaction(
        { ...env, GATEWAY: { getByName: () => gateway } },
        gateway,
        reactionInput({ emoji: "🔵" }),
      ),
    ).resolves.toBe("ignored");
    await expect(
      handleRoleReaction(
        { ...env, GATEWAY: { getByName: () => gatewayStub() } },
        gatewayStub(),
        reactionInput({ messageId: "444444444444444444" }),
      ),
    ).resolves.toBe("ignored");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns failed without sending a reply on Fluxer role errors", async () => {
    const gateway = gatewayStub({
      [`fluxer:${MESSAGE}`]: {
        platform: "fluxer",
        mode: "add",
        roles: [{ emoji: "✅", roleId: ROLE, label: "Verify" }],
      },
    });
    const calls = stubFluxer((url, init) => {
      if (
        url.endsWith(`/guilds/${GUILD}/members/${USER}/roles/${ROLE}`) &&
        init?.method === "PUT"
      ) {
        return new Response("bad role", { status: 400 });
      }
      return undefined;
    });
    vi.spyOn(console, "error").mockImplementation(() => {});

    const outcome = await handleRoleReaction(
      { ...env, GATEWAY: { getByName: () => gateway } },
      gateway,
      reactionInput(),
    );

    expect(outcome).toBe("failed");
    expect(
      calls.some(
        (call) =>
          call.url.endsWith("/users/@me/channels") ||
          (call.url.endsWith(`/channels/${CHANNEL}/messages`) && call.init?.method === "POST"),
      ),
    ).toBe(false);
  });
});
