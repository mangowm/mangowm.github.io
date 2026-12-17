import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { handle } from "./app.ts";
import { applyRole } from "./roles.ts";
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
  it("rejects a Fluxer panel payload before touching Discord", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const request = new Request("https://worker.test/roles/panel", {
      method: "POST",
      headers: { "content-type": "application/json", "x-gateway-secret": SECRET },
      body: JSON.stringify({ platform: "fluxer", channelId: CHANNEL, embeds: [], roles: [ROLE] }),
    });

    const response = await handle(request, env, deps);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "Role panels are not supported on Fluxer.",
    });
    expect(fetch).not.toHaveBeenCalled();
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
});
