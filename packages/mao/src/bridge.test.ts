import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  bridgeChannel,
  bridgeChannels,
  catchUpBridge,
  catchUpBridgeDetailed,
  CATCHUP_CONTINUATION_DELAY_MS,
  clip,
  composeMessageContent,
  cursorFor,
  deleteLink,
  DISCORD_MAX_ATTACHMENT_BYTES,
  discordAvatar,
  discordName,
  ensureBridge,
  finalizeLink,
  FLUXER_MAX_ATTACHMENT_BYTES,
  fluxerAvatar,
  fluxerName,
  linkFor,
  linkForGroup,
  linkGroupFor,
  linksForGroup,
  MAX_TOTAL_ATTACHMENT_BYTES,
  pendingBridgeCatchUp,
  recordCursor,
  relayDiscordCreate,
  relayDiscordDelete,
  relayDiscordUpdate,
  relayFluxerCreate,
  relayFluxerDelete,
  relayFluxerUpdate,
  releaseLink,
  reserveLink,
  saveLink,
  webhookFromUrl,
  type BridgeEnv,
  type Link,
} from "./bridge.ts";
import { resetFluxerDiscovery } from "./fluxer.ts";
import { configureRetry, resetRetry } from "./retry.ts";

const env = {
  DISCORD_BOT_TOKEN: "discord-token",
  FLUXER_BOT_TOKEN: "fluxer-token",
  BRIDGE_CHANNELS: JSON.stringify([
    { discord: "123456789012345678", fluxer: "223456789012345678" },
    { discord: "323456789012345678", fluxer: "423456789012345678" },
  ]),
} satisfies BridgeEnv;

describe("bridge channels", () => {
  it("reads discord/fluxer pairs", () => {
    expect(bridgeChannels(env)).toEqual([
      { discord: "123456789012345678", fluxer: "223456789012345678" },
      { discord: "323456789012345678", fluxer: "423456789012345678" },
    ]);
  });

  it("drops invalid entries and duplicates", () => {
    const channels = bridgeChannels({
      ...env,
      BRIDGE_CHANNELS: JSON.stringify([
        { discord: "123456789012345678", fluxer: "223456789012345678" },
        { discord: "123456789012345678", fluxer: "223456789012345678" },
        { discord: "not-a-channel", fluxer: "423456789012345678" },
        { discord: 1, fluxer: "423456789012345678" },
        "nope",
      ]),
    });

    expect(channels).toHaveLength(1);
  });

  it("ignores exact duplicate pairs without logging an error", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const channels = bridgeChannels({
      ...env,
      BRIDGE_CHANNELS: JSON.stringify([
        { discord: "123456789012345678", fluxer: "223456789012345678" },
        { discord: "123456789012345678", fluxer: "223456789012345678" },
      ]),
    });

    expect(channels).toEqual([{ discord: "123456789012345678", fluxer: "223456789012345678" }]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("keeps the first mapping when a Discord channel is reused", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const conflicting = {
      ...env,
      BRIDGE_CHANNELS: JSON.stringify([
        { discord: "123456789012345678", fluxer: "223456789012345678" },
        { discord: "123456789012345678", fluxer: "423456789012345678" },
        { discord: "323456789012345678", fluxer: "523456789012345678" },
      ]),
    };

    const channels = bridgeChannels(conflicting);
    expect(channels).toEqual([
      { discord: "123456789012345678", fluxer: "223456789012345678" },
      { discord: "323456789012345678", fluxer: "523456789012345678" },
    ]);
    expect(errors).toHaveBeenCalledTimes(1);
    const message = String(errors.mock.calls[0][0]);
    expect(message).toContain("discord channel 123456789012345678");
    expect(message).toContain("fluxer channel 223456789012345678");
    expect(message).toContain("423456789012345678");
    expect(bridgeChannel(conflicting, "discord", "123456789012345678")?.fluxer).toBe(
      "223456789012345678",
    );
    expect(bridgeChannel(conflicting, "fluxer", "423456789012345678")).toBeNull();
    expect(bridgeChannel(conflicting, "discord", "323456789012345678")?.fluxer).toBe(
      "523456789012345678",
    );
  });

  it("keeps the first mapping when a Fluxer channel is reused", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const conflicting = {
      ...env,
      BRIDGE_CHANNELS: JSON.stringify([
        { discord: "123456789012345678", fluxer: "223456789012345678" },
        { discord: "323456789012345678", fluxer: "223456789012345678" },
        { discord: "423456789012345678", fluxer: "523456789012345678" },
      ]),
    };

    const channels = bridgeChannels(conflicting);
    expect(channels).toEqual([
      { discord: "123456789012345678", fluxer: "223456789012345678" },
      { discord: "423456789012345678", fluxer: "523456789012345678" },
    ]);
    expect(errors).toHaveBeenCalledTimes(1);
    const message = String(errors.mock.calls[0][0]);
    expect(message).toContain("fluxer channel 223456789012345678");
    expect(message).toContain("discord channel 123456789012345678");
    expect(message).toContain("323456789012345678");
    expect(bridgeChannel(conflicting, "fluxer", "223456789012345678")?.discord).toBe(
      "123456789012345678",
    );
    expect(bridgeChannel(conflicting, "discord", "323456789012345678")).toBeNull();
    expect(bridgeChannel(conflicting, "fluxer", "523456789012345678")?.discord).toBe(
      "423456789012345678",
    );
  });

  it("returns an empty list for bad JSON", () => {
    expect(bridgeChannels({ ...env, BRIDGE_CHANNELS: "{" })).toEqual([]);
  });

  it("finds a mapping in either direction", () => {
    expect(bridgeChannel(env, "discord", "123456789012345678")?.fluxer).toBe("223456789012345678");
    expect(bridgeChannel(env, "fluxer", "223456789012345678")?.discord).toBe("123456789012345678");
    expect(bridgeChannel(env, "discord", "999999999999999999")).toBeNull();
  });
});

describe("bridge formatting", () => {
  it("clips long content to the target limit", () => {
    expect(clip("hello", 10)).toBe("hello");
    expect(clip("hello world", 6)).toBe("hello…");
  });

  it("uses the member nickname first", () => {
    expect(
      discordName({
        id: "1",
        member: { nick: "nick" },
        author: { username: "user", global_name: "global" },
      }),
    ).toBe("nick");
  });

  it("builds Discord avatars from the member or user hash", () => {
    expect(
      discordAvatar({
        id: "1",
        guild_id: "2",
        member: { avatar: "member-hash" },
        author: { id: "3", avatar: "user-hash" },
      }),
    ).toBe("https://cdn.discordapp.com/guilds/2/users/3/avatars/member-hash.png?size=128");

    expect(discordAvatar({ id: "1", author: { id: "3", avatar: "user-hash" } })).toBe(
      "https://cdn.discordapp.com/avatars/3/user-hash.png?size=128",
    );
  });

  it("falls back to Discord default avatars", () => {
    expect(discordAvatar({ id: "1", author: { id: "4194304" } })).toBe(
      "https://cdn.discordapp.com/embed/avatars/1.png",
    );
    expect(discordAvatar({ id: "1", author: { id: "4194304", discriminator: "0" } })).toBe(
      "https://cdn.discordapp.com/embed/avatars/1.png",
    );
    expect(discordAvatar({ id: "1", author: { id: "4194304", discriminator: "1234" } })).toBe(
      "https://cdn.discordapp.com/embed/avatars/4.png",
    );
    expect(discordAvatar({ id: "1", author: { id: "not-a-snowflake" } })).toBe(
      "https://cdn.discordapp.com/embed/avatars/0.png",
    );
    expect(discordAvatar({ id: "1", author: { username: "legacy" } })).toBe(
      "https://cdn.discordapp.com/embed/avatars/0.png",
    );
    expect(discordAvatar({ id: "1" })).toBeNull();
  });

  it("builds Fluxer avatars with the media base and Fluxcord format", () => {
    expect(
      fluxerAvatar(
        {
          id: "1",
          guild_id: "2",
          member: { avatar: "a_member-hash" },
          author: { id: "3", avatar: "user-hash" },
        },
        undefined,
        "https://fluxer.test/media/",
      ),
    ).toBe("https://fluxer.test/media/guilds/2/users/3/avatars/a_member-hash.gif?size=160");

    expect(
      fluxerAvatar({
        id: "1",
        author: { id: "3", avatar: "user-hash" },
      }),
    ).toBe("https://fluxerusercontent.com/avatars/3/user-hash.webp?size=160");

    expect(
      fluxerAvatar(
        { id: "1", author: { id: "3", avatar: "user-hash" } },
        { ...env, FLUXER_MEDIA_URL: "https://media.override/" },
      ),
    ).toBe("https://media.override/avatars/3/user-hash.webp?size=160");
  });

  it("falls back to Fluxer default avatars", () => {
    expect(
      fluxerAvatar({ id: "1", author: { id: "4194304" } }, undefined, "https://fluxer.test/media"),
    ).toBe("https://fluxer.test/media/embed/avatars/1.png");
    expect(fluxerAvatar({ id: "1", author: { id: "not-a-snowflake" } })).toBe(
      "https://fluxerusercontent.com/embed/avatars/0.png",
    );
    expect(
      fluxerAvatar(
        { id: "1", author: { id: "3" } },
        { ...env, FLUXER_MEDIA_URL: "https://media.override/" },
      ),
    ).toBe("https://media.override/embed/avatars/0.png");
    expect(fluxerAvatar({ id: "1", author: { username: "no-id" } })).toBeNull();
  });

  it("uses the display name for Fluxer messages", () => {
    expect(fluxerName({ id: "1", author: { username: "user", global_name: "global" } })).toBe(
      "global",
    );
  });
});

describe("webhook URLs", () => {
  it("extracts the id and token", () => {
    expect(webhookFromUrl("https://discord.com/api/webhooks/123456789012345678/token_abc")).toEqual(
      {
        id: "123456789012345678",
        token: "token_abc",
      },
    );
  });

  it("rejects unrelated URLs", () => {
    expect(webhookFromUrl("https://example.com/webhooks/nope")).toBeNull();
  });
});

type FetchCall = { url: string; init?: RequestInit };

function memorySql(): { sql: SqlStorage; db: DatabaseSync } {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query: string, ...bindings: unknown[]) {
      const rows = db
        .prepare(query)
        .all(...(bindings as (string | number | null | bigint | Uint8Array)[]));
      return {
        toArray: () => rows as Record<string, string | number | null>[],
      };
    },
  } as unknown as SqlStorage;

  return { sql, db };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

const fluxerDiscovery = {
  endpoints: {
    api: "https://fluxer.test/api",
    gateway: "wss://fluxer.test/gateway",
    media: "https://fluxer.test/media",
  },
};

function jsonBody(init?: RequestInit): Record<string, unknown> {
  if (typeof init?.body !== "string") return {};
  return JSON.parse(init.body) as Record<string, unknown>;
}

function multipartBody(init?: RequestInit): {
  payload: Record<string, unknown>;
  files: File[];
} {
  const body = init?.body;
  if (!(body instanceof FormData)) throw new Error("expected a multipart body");
  const payload = JSON.parse(body.get("payload_json") as string) as Record<string, unknown>;
  const files: File[] = [];
  for (let index = 0; body.has(`files[${index}]`); index += 1) {
    files.push(body.get(`files[${index}]`) as File);
  }
  return { payload, files };
}

function stubBridgeFetch(
  options: {
    failFluxerSend?: boolean;
    failDiscordSend?: boolean;
    fluxerSend?: (body: Record<string, unknown>, attempt: number) => Response | undefined;
    fluxerMessage?: (channelId: string, messageId: string) => Response | undefined;
    fluxerWebhookCreate?: (attempt: number) => Response | undefined;
    customFetch?: (
      url: string,
      init?: RequestInit,
      calls?: FetchCall[],
    ) => Response | undefined | Promise<Response | undefined>;
  } = {},
): FetchCall[] {
  const calls: FetchCall[] = [];
  let fluxerSendAttempts = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      calls.push({ url, init });

      const custom = await options.customFetch?.(url, init, calls);
      if (custom) return custom;

      if (url === "https://fluxer.com/.well-known/fluxer") {
        return json(fluxerDiscovery);
      }
      if (url === "https://fluxer.test/api/channels/223456789012345678/webhooks") {
        const attempt = calls.filter((call) => call.url === url).length;
        const custom = options.fluxerWebhookCreate?.(attempt);
        if (custom) return custom;
        return json({ id: "fluxer-hook", token: "fluxer-secret" });
      }
      const fluxerMessage =
        /^https:\/\/fluxer\.test\/api\/channels\/([^/]+)\/messages\/([^/]+)$/.exec(url);
      if (fluxerMessage) {
        const custom = options.fluxerMessage?.(fluxerMessage[1], fluxerMessage[2]);
        if (custom) return custom;
        if (init?.method === "DELETE") return new Response(null, { status: 204 });
        return json({ message: "not found" }, 404);
      }
      if (url.startsWith("https://fluxer.test/api/webhooks/")) {
        if (options.failFluxerSend) return new Response("nope", { status: 500 });
        fluxerSendAttempts += 1;
        const custom = options.fluxerSend?.(jsonBody(init), fluxerSendAttempts);
        if (custom) return custom;
        return json({ id: "fluxer-created" });
      }
      if (url === "https://discord.com/api/v10/channels/123456789012345678/webhooks") {
        return json({ id: "discord-hook", token: "discord-secret" });
      }
      if (url.startsWith("https://discord.com/api/v10/webhooks/")) {
        if (options.failDiscordSend) return new Response("nope", { status: 500 });
        return json({ id: "discord-created" });
      }
      if (
        /^https:\/\/discord\.com\/api\/v10\/channels\/[^/]+\/messages\/[^/]+$/.test(url) &&
        init?.method === "DELETE"
      ) {
        return new Response(null, { status: 204 });
      }

      throw new Error(`unexpected fetch ${url}`);
    }),
  );
  return calls;
}

const sendCalls = (calls: FetchCall[]) =>
  calls.filter((call) => /\/webhooks\/[^/]+\/[^/]+\?wait=true$/.test(call.url));

beforeEach(() => {
  configureRetry({ attempts: 3, baseDelayMs: 0, maxDelayMs: 0, sleep: async () => {} });
});

afterEach(() => {
  resetRetry();
  resetFluxerDiscovery();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("bridge link groups", () => {
  it("stores a link group and resolves links from either platform id", () => {
    const { sql } = memorySql();
    saveLink(sql, "discord", "100", "fluxer", "200", "300", {
      id: "hook",
      token: "secret",
    });

    const source = linkFor(sql, "discord", "100");
    const target = linkFor(sql, "fluxer", "300");
    expect(source).toMatchObject({
      source: "discord",
      sourceId: "100",
      target: "fluxer",
      targetChannelId: "200",
      targetMessageId: "300",
      status: "active",
      webhook: { id: "hook", token: "secret" },
    });
    expect(source?.linkGroup).toBeTruthy();
    expect(target).toEqual(source);
    expect(linkGroupFor(sql, "discord", "100")).toBe(source?.linkGroup);
    expect(linkGroupFor(sql, "fluxer", "300")).toBe(source?.linkGroup);
    expect(linkForGroup(sql, source!.linkGroup)).toEqual(source);
    expect(linksForGroup(sql, source!.linkGroup)).toEqual([source]);
    expect(linkFor(sql, "discord", "300")).toBeNull();
  });

  it("updates reverse lookup when a saved link target changes", () => {
    const { sql } = memorySql();
    saveLink(sql, "discord", "100", "fluxer", "200", "300");
    const group = linkFor(sql, "discord", "100")!.linkGroup;

    saveLink(sql, "discord", "100", "fluxer", "200", "301");
    expect(linkFor(sql, "fluxer", "300")).toBeNull();
    expect(linkFor(sql, "fluxer", "301")).toMatchObject({
      linkGroup: group,
      sourceId: "100",
      targetMessageId: "301",
    });
  });

  it("deletes links by either platform id", () => {
    const { sql } = memorySql();
    saveLink(sql, "discord", "100", "fluxer", "200", "300");
    const group = linkFor(sql, "discord", "100")!.linkGroup;
    deleteLink(sql, "fluxer", "300");
    expect(linkFor(sql, "discord", "100")).toBeNull();
    expect(linkFor(sql, "fluxer", "300")).toBeNull();
    expect(linksForGroup(sql, group)).toEqual([]);
  });
});

describe("bridge link reservations", () => {
  it("reserves a source before send and blocks duplicate claims", () => {
    const { sql } = memorySql();
    const first = reserveLink(sql, "discord", "100", "fluxer", "200");
    expect(first.reserved).toBe(true);
    expect(first.link).toMatchObject({
      source: "discord",
      sourceId: "100",
      target: "fluxer",
      targetChannelId: "200",
      targetMessageId: "",
      status: "pending",
    });
    expect(linkFor(sql, "discord", "100")).toMatchObject({
      linkGroup: first.link.linkGroup,
      status: "pending",
    });

    const duplicate = reserveLink(sql, "discord", "100", "fluxer", "200");
    expect(duplicate.reserved).toBe(false);
    expect(duplicate.link.linkGroup).toBe(first.link.linkGroup);
  });

  it("finalizes a reservation and adds the target reverse lookup", () => {
    const { sql } = memorySql();
    const reservation = reserveLink(sql, "discord", "100", "fluxer", "200");
    const finalized = finalizeLink(sql, reservation.link.linkGroup, "999", {
      id: "hook",
      token: "secret",
    });

    expect(finalized).toMatchObject({
      linkGroup: reservation.link.linkGroup,
      targetMessageId: "999",
      status: "active",
      webhook: { id: "hook", token: "secret" },
    });
    expect(linkFor(sql, "fluxer", "999")).toEqual(finalized);
    expect(releaseLink(sql, reservation.link.linkGroup)).toBe(false);
    expect(linkFor(sql, "discord", "100")?.status).toBe("active");
  });

  it("releases pending reservations so a failed send can retry", () => {
    const { sql } = memorySql();
    const reservation = reserveLink(sql, "discord", "100", "fluxer", "200");
    expect(releaseLink(sql, reservation.link.linkGroup)).toBe(true);
    expect(releaseLink(sql, reservation.link.linkGroup)).toBe(false);
    expect(linkFor(sql, "discord", "100")).toBeNull();

    const retry = reserveLink(sql, "discord", "100", "fluxer", "200");
    expect(retry.reserved).toBe(true);
    expect(retry.link.linkGroup).not.toBe(reservation.link.linkGroup);
  });

  it("recovers stale pending reservations but not fresh ones", () => {
    const { sql } = memorySql();
    const stale = reserveLink(sql, "discord", "100", "fluxer", "200", {
      now: 1_000,
      staleMs: 500,
    });
    expect(
      reserveLink(sql, "discord", "100", "fluxer", "200", { now: 1_400, staleMs: 500 }).reserved,
    ).toBe(false);

    const recovered = reserveLink(sql, "discord", "100", "fluxer", "200", {
      now: 1_500,
      staleMs: 500,
    });
    expect(recovered.reserved).toBe(true);
    expect(linksForGroup(sql, stale.link.linkGroup)).toEqual([]);
    expect(linkFor(sql, "discord", "100")?.linkGroup).toBe(recovered.link.linkGroup);
  });
});

describe("bridge create relays", () => {
  it("relays a Discord message once and hydrates both link ids", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();
    const message = {
      id: "1001",
      channel_id: "123456789012345678",
      content: "hello",
      author: { username: "alice" },
    };

    await expect(relayDiscordCreate(message, env, sql)).resolves.toBe("relayed");
    const link = linkFor(sql, "discord", "1001") as Link;
    expect(link).toMatchObject({
      source: "discord",
      sourceId: "1001",
      sourceChannelId: "123456789012345678",
      target: "fluxer",
      targetChannelId: "223456789012345678",
      targetMessageId: "fluxer-created",
      status: "active",
    });
    expect(linkFor(sql, "fluxer", "fluxer-created")).toEqual(link);
    expect(sendCalls(calls)).toHaveLength(1);

    await expect(relayDiscordCreate(message, env, sql)).resolves.toBe("duplicate");
    expect(sendCalls(calls)).toHaveLength(1);
  });

  it("cleans up the pending link on confirmed send failure", async () => {
    const { sql } = memorySql();
    const originalError = console.error;
    console.error = () => {};
    let failSend = true;
    const calls: FetchCall[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input);
        calls.push({ url, init });
        if (url === "https://fluxer.com/.well-known/fluxer") return json(fluxerDiscovery);
        if (url === "https://fluxer.test/api/channels/223456789012345678/webhooks") {
          return json({ id: "fluxer-hook", token: "fluxer-secret" });
        }
        if (url.startsWith("https://fluxer.test/api/webhooks/")) {
          if (failSend) return new Response("nope", { status: 500 });
          return json({ id: "fluxer-retry-created" });
        }
        throw new Error(`unexpected fetch ${url}`);
      }),
    );
    const message = {
      id: "1002",
      channel_id: "123456789012345678",
      content: "retry me",
      author: { username: "alice" },
    };

    try {
      await expect(relayDiscordCreate(message, env, sql)).rejects.toThrow("fluxer webhook 500");
      expect(linkFor(sql, "discord", "1002")).toBeNull();
      expect(calls.some((call) => call.url.includes("/webhooks/"))).toBe(true);

      failSend = false;
      await expect(relayDiscordCreate(message, env, sql)).resolves.toBe("relayed");
      expect(linkFor(sql, "fluxer", "fluxer-retry-created")).toMatchObject({
        source: "discord",
        sourceId: "1002",
        status: "active",
      });
    } finally {
      console.error = originalError;
    }
  });

  it("relays a Fluxer message and hydrates both link ids", async () => {
    const { sql } = memorySql();
    stubBridgeFetch();
    const message = {
      id: "2001",
      channel_id: "223456789012345678",
      content: "from fluxer",
      author: { username: "bob" },
    };

    await expect(relayFluxerCreate(message, env, sql)).resolves.toBe("relayed");
    const link = linkFor(sql, "fluxer", "2001") as Link;
    expect(link).toMatchObject({
      source: "fluxer",
      sourceId: "2001",
      sourceChannelId: "223456789012345678",
      target: "discord",
      targetChannelId: "123456789012345678",
      targetMessageId: "discord-created",
      status: "active",
    });
    expect(linkFor(sql, "discord", "discord-created")).toEqual(link);
  });

  it("uses the discovered Fluxer media base for relayed avatars", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();

    await expect(
      relayFluxerCreate(
        {
          id: "2002",
          channel_id: "223456789012345678",
          content: "from fluxer",
          author: { id: "3", username: "bob", avatar: "a_face" },
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    const payload = jsonBody(sendCalls(calls)[0].init);
    expect(payload.avatar_url).toBe("https://fluxer.test/media/avatars/3/a_face.gif?size=160");
  });

  it("falls back to the default media base when Fluxer discovery fails once", async () => {
    const { sql } = memorySql();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let discoveryAttempts = 0;
    const calls = stubBridgeFetch({
      customFetch: (url) => {
        if (url === "https://fluxer.com/.well-known/fluxer" && discoveryAttempts++ === 0) {
          throw new Error("discovery down");
        }
        return undefined;
      },
    });

    await expect(
      relayFluxerCreate(
        {
          id: "2003",
          channel_id: "223456789012345678",
          content: "from fluxer",
          author: { id: "3", username: "bob", avatar: "face" },
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    const payload = jsonBody(sendCalls(calls)[0].init);
    expect(payload.avatar_url).toBe("https://fluxerusercontent.com/avatars/3/face.webp?size=160");
    expect(errors).toHaveBeenCalled();
  });

  it("relays default avatars when no custom hash is present", async () => {
    const { sql } = memorySql();
    const fluxerCalls = stubBridgeFetch();
    await expect(
      relayFluxerCreate(
        {
          id: "2004",
          channel_id: "223456789012345678",
          content: "from fluxer",
          author: { id: "4194304", username: "bob" },
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");
    expect(jsonBody(sendCalls(fluxerCalls)[0].init).avatar_url).toBe(
      "https://fluxer.test/media/embed/avatars/1.png",
    );

    const discordCalls = stubBridgeFetch();
    await expect(
      relayDiscordCreate(
        {
          id: "2005",
          channel_id: "123456789012345678",
          content: "from discord",
          author: { id: "4194304", username: "alice" },
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");
    expect(jsonBody(sendCalls(discordCalls)[0].init).avatar_url).toBe(
      "https://cdn.discordapp.com/embed/avatars/1.png",
    );
  });

  it("keeps active edits and deletes working while ignoring pending links", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();
    saveLink(sql, "discord", "4001", "fluxer", "223456789012345678", "5001", {
      id: "fluxer-hook",
      token: "fluxer-secret",
    });

    await expect(relayDiscordUpdate({ id: "4001", content: "edited" }, env, sql)).resolves.toBe(
      "edited",
    );
    expect(
      calls.some(
        (call) =>
          call.init?.method === "PATCH" &&
          call.url === "https://fluxer.test/api/webhooks/fluxer-hook/fluxer-secret/messages/5001",
      ),
    ).toBe(true);

    const beforePending = calls.length;
    reserveLink(sql, "discord", "4002", "fluxer", "223456789012345678");
    await expect(relayDiscordUpdate({ id: "4002", content: "pending" }, env, sql)).resolves.toBe(
      "unmapped",
    );
    expect(calls).toHaveLength(beforePending);

    await expect(relayDiscordDelete({ id: "4001" }, env, sql)).resolves.toBe("deleted");
    expect(linkFor(sql, "discord", "4001")).toBeNull();
    expect(linkFor(sql, "fluxer", "5001")).toBeNull();
  });

  it("relays bot-authored Discord messages without a webhook id", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();

    await expect(
      relayDiscordCreate(
        {
          id: "1601",
          channel_id: "123456789012345678",
          content: "bot update",
          author: { id: "9", username: "BotUser", bot: true },
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    expect(linkFor(sql, "discord", "1601")).toMatchObject({
      target: "fluxer",
      targetChannelId: "223456789012345678",
      status: "active",
    });
    expect(sendCalls(calls)).toHaveLength(1);
    expect(jsonBody(sendCalls(calls)[0].init).username).toBe("BotUser");
  });

  it("relays bot-authored Fluxer messages without a webhook id", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();

    await expect(
      relayFluxerCreate(
        {
          id: "1602",
          channel_id: "223456789012345678",
          content: "bot update",
          author: { id: "9", username: "BotUser", bot: true },
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    expect(linkFor(sql, "fluxer", "1602")).toMatchObject({
      target: "discord",
      targetChannelId: "123456789012345678",
      status: "active",
    });
    expect(sendCalls(calls)).toHaveLength(1);
    expect(jsonBody(sendCalls(calls)[0].init).username).toBe("BotUser");
  });

  it("ignores webhook-authored messages in both directions", async () => {
    const calls = stubBridgeFetch();
    const discordSql = memorySql().sql;
    const fluxerSql = memorySql().sql;

    await expect(
      relayDiscordCreate(
        {
          id: "1603",
          channel_id: "123456789012345678",
          content: "echo",
          webhook_id: "777",
          author: { id: "9", username: "Bridge", bot: true },
        },
        env,
        discordSql,
      ),
    ).resolves.toBe("ignored");
    expect(linkFor(discordSql, "discord", "1603")).toBeNull();
    expect(cursorFor(discordSql, "discord", "123456789012345678")).toBe("1603");

    await expect(
      relayFluxerCreate(
        {
          id: "1604",
          channel_id: "223456789012345678",
          content: "echo",
          webhook_id: "888",
          author: { id: "9", username: "Bridge", bot: true },
        },
        env,
        fluxerSql,
      ),
    ).resolves.toBe("ignored");
    expect(linkFor(fluxerSql, "fluxer", "1604")).toBeNull();
    expect(cursorFor(fluxerSql, "fluxer", "223456789012345678")).toBe("1604");
    expect(calls).toHaveLength(0);
  });

  it("retries a rate-limited webhook send before finalizing the link", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch({
      fluxerSend: (_body, attempt) => (attempt === 1 ? json({ retry_after: 1 }, 429) : undefined),
    });

    await expect(
      relayDiscordCreate(
        {
          id: "1501",
          channel_id: "123456789012345678",
          content: "slow down",
          author: { username: "alice" },
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    expect(sendCalls(calls)).toHaveLength(2);
    expect(linkFor(sql, "discord", "1501")).toMatchObject({
      status: "active",
      targetMessageId: "fluxer-created",
    });
    expect(
      calls.filter(
        (call) =>
          call.url === "https://fluxer.test/api/channels/223456789012345678/webhooks" &&
          call.init?.method === "POST",
      ),
    ).toHaveLength(1);
  });
});

describe("bridge serialization", () => {
  it("creates only one webhook for concurrent relays to the same channel", async () => {
    const { sql } = memorySql();
    const webhookUrl = "https://fluxer.test/api/channels/223456789012345678/webhooks";
    let creates = 0;
    let createStarted!: () => void;
    let releaseCreate!: () => void;
    const started = new Promise<void>((resolve) => {
      createStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });
    const calls = stubBridgeFetch({
      customFetch: async (url) => {
        if (url === webhookUrl) {
          creates += 1;
          createStarted();
          await gate;
          return json({ id: "fluxer-hook", token: "fluxer-secret" });
        }
        return undefined;
      },
    });

    const first = relayDiscordCreate(
      {
        id: "1101",
        channel_id: "123456789012345678",
        content: "one",
        author: { username: "alice" },
      },
      env,
      sql,
    );
    const second = relayDiscordCreate(
      {
        id: "1102",
        channel_id: "123456789012345678",
        content: "two",
        author: { username: "alice" },
      },
      env,
      sql,
    );

    await started;
    expect(creates).toBe(1);
    releaseCreate();
    await expect(Promise.all([first, second])).resolves.toEqual(["relayed", "relayed"]);
    expect(creates).toBe(1);
    expect(
      calls.filter((call) => call.url === webhookUrl && call.init?.method === "POST"),
    ).toHaveLength(1);
  });

  it("serializes concurrent sends to the same target channel", async () => {
    const { sql } = memorySql();
    let inFlight = 0;
    let maxInFlight = 0;
    let sends = 0;
    let sendStarted!: () => void;
    let releaseSend!: () => void;
    const started = new Promise<void>((resolve) => {
      sendStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseSend = resolve;
    });
    const calls = stubBridgeFetch({
      customFetch: async (url) => {
        if (url.startsWith("https://fluxer.test/api/webhooks/")) {
          sends += 1;
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          if (sends === 1) {
            sendStarted();
            await gate;
          }
          inFlight -= 1;
          return json({ id: `fluxer-created-${sends}` });
        }
        return undefined;
      },
    });

    const first = relayDiscordCreate(
      {
        id: "1201",
        channel_id: "123456789012345678",
        content: "one",
        author: { username: "alice" },
      },
      env,
      sql,
    );
    const second = relayDiscordCreate(
      {
        id: "1202",
        channel_id: "123456789012345678",
        content: "two",
        author: { username: "alice" },
      },
      env,
      sql,
    );

    await started;
    expect(sends).toBe(1);
    expect(inFlight).toBe(1);
    releaseSend();
    await expect(Promise.all([first, second])).resolves.toEqual(["relayed", "relayed"]);
    expect(sends).toBe(2);
    expect(maxInFlight).toBe(1);
    expect(sendCalls(calls)).toHaveLength(2);
  });

  it("serializes edits and creates targeting the same channel", async () => {
    const { sql } = memorySql();
    saveLink(sql, "discord", "1301", "fluxer", "223456789012345678", "1302", {
      id: "fluxer-hook",
      token: "fluxer-secret",
    });
    let inFlight = 0;
    let maxInFlight = 0;
    let requests = 0;
    let requestStarted!: () => void;
    let releaseRequest!: () => void;
    const started = new Promise<void>((resolve) => {
      requestStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseRequest = resolve;
    });
    stubBridgeFetch({
      customFetch: async (url, init) => {
        if (url.startsWith("https://fluxer.test/api/webhooks/")) {
          requests += 1;
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          if (requests === 1) {
            requestStarted();
            await gate;
          }
          inFlight -= 1;
          return json({ id: init?.method === "POST" ? "fluxer-created-1303" : "edited" });
        }
        return undefined;
      },
    });

    const edit = relayDiscordUpdate({ id: "1301", content: "edited" }, env, sql);
    const create = relayDiscordCreate(
      {
        id: "1303",
        channel_id: "123456789012345678",
        content: "new",
        author: { username: "alice" },
      },
      env,
      sql,
    );

    await started;
    expect(requests).toBe(1);
    expect(inFlight).toBe(1);
    releaseRequest();
    await expect(Promise.all([edit, create])).resolves.toEqual(["edited", "relayed"]);
    expect(requests).toBe(2);
    expect(maxInFlight).toBe(1);
  });

  it("releases the channel lock when a relay fails so queued work proceeds", async () => {
    const { sql } = memorySql();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const calls = stubBridgeFetch({
      fluxerSend: (body) =>
        body.nonce === "1401" ? new Response("down", { status: 500 }) : undefined,
    });

    const first = relayDiscordCreate(
      {
        id: "1401",
        channel_id: "123456789012345678",
        content: "fails",
        author: { username: "alice" },
      },
      env,
      sql,
    );
    const second = relayDiscordCreate(
      {
        id: "1402",
        channel_id: "123456789012345678",
        content: "succeeds",
        author: { username: "alice" },
      },
      env,
      sql,
    );

    await expect(first).rejects.toThrow("fluxer webhook 500");
    await expect(second).resolves.toBe("relayed");
    expect(linkFor(sql, "discord", "1401")).toBeNull();
    expect(linkFor(sql, "discord", "1402")).toMatchObject({
      status: "active",
      targetMessageId: "fluxer-created",
    });
    expect(sendCalls(calls)).toHaveLength(4);
    expect(errors).toHaveBeenCalled();
  });
});

describe("bridge deletes", () => {
  it("deletes the target copy through its stored webhook from either source side", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();
    saveLink(
      sql,
      "discord",
      "5101",
      "fluxer",
      "223456789012345678",
      "5102",
      { id: "fluxer-hook", token: "fluxer-secret" },
      "123456789012345678",
    );
    saveLink(
      sql,
      "fluxer",
      "5201",
      "discord",
      "123456789012345678",
      "5202",
      { id: "discord-hook", token: "discord-secret" },
      "223456789012345678",
    );
    const fluxerGroup = linkFor(sql, "discord", "5101")!.linkGroup;
    const discordGroup = linkFor(sql, "fluxer", "5201")!.linkGroup;

    await expect(relayDiscordDelete({ id: "5101" }, env, sql)).resolves.toBe("deleted");
    expect(
      calls.some(
        (call) =>
          call.init?.method === "DELETE" &&
          call.url === "https://fluxer.test/api/webhooks/fluxer-hook/fluxer-secret/messages/5102",
      ),
    ).toBe(true);
    expect(linkFor(sql, "discord", "5101")).toBeNull();
    expect(linkFor(sql, "fluxer", "5102")).toBeNull();
    expect(linksForGroup(sql, fluxerGroup)).toEqual([]);

    await expect(relayFluxerDelete({ id: "5201" }, env, sql)).resolves.toBe("deleted");
    expect(
      calls.some(
        (call) =>
          call.init?.method === "DELETE" &&
          call.url ===
            "https://discord.com/api/v10/webhooks/discord-hook/discord-secret/messages/5202",
      ),
    ).toBe(true);
    expect(linkFor(sql, "fluxer", "5201")).toBeNull();
    expect(linkFor(sql, "discord", "5202")).toBeNull();
    expect(linksForGroup(sql, discordGroup)).toEqual([]);
  });

  it("deletes the original Discord source when its Fluxer copy is deleted", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();
    saveLink(
      sql,
      "discord",
      "5301",
      "fluxer",
      "223456789012345678",
      "5302",
      { id: "fluxer-hook", token: "fluxer-secret" },
      "123456789012345678",
    );

    await expect(relayFluxerDelete({ id: "5302" }, env, sql)).resolves.toBe("deleted");

    const deletion = calls.find((call) => call.init?.method === "DELETE");
    expect(deletion?.url).toBe(
      "https://discord.com/api/v10/channels/123456789012345678/messages/5301",
    );
    expect((deletion?.init?.headers as Record<string, string>)?.authorization).toBe(
      "Bot discord-token",
    );
    expect(linkFor(sql, "discord", "5301")).toBeNull();
    expect(linkFor(sql, "fluxer", "5302")).toBeNull();
  });

  it("deletes the original Fluxer source when its Discord copy is deleted", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();
    saveLink(
      sql,
      "fluxer",
      "5401",
      "discord",
      "123456789012345678",
      "5402",
      { id: "discord-hook", token: "discord-secret" },
      "223456789012345678",
    );

    await expect(relayDiscordDelete({ id: "5402" }, env, sql)).resolves.toBe("deleted");

    const deletion = calls.find((call) => call.init?.method === "DELETE");
    expect(deletion?.url).toBe("https://fluxer.test/api/channels/223456789012345678/messages/5401");
    expect((deletion?.init?.headers as Record<string, string>)?.authorization).toBe(
      "Bot fluxer-token",
    );
    expect(linkFor(sql, "fluxer", "5401")).toBeNull();
    expect(linkFor(sql, "discord", "5402")).toBeNull();
  });

  it("falls back to bot message deletion when the target has no stored webhook", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();
    saveLink(
      sql,
      "discord",
      "5501",
      "fluxer",
      "223456789012345678",
      "5502",
      null,
      "123456789012345678",
    );
    saveLink(
      sql,
      "fluxer",
      "5601",
      "discord",
      "123456789012345678",
      "5602",
      null,
      "223456789012345678",
    );

    await expect(relayDiscordDelete({ id: "5501" }, env, sql)).resolves.toBe("deleted");
    const fluxerDelete = calls.find(
      (call) =>
        call.init?.method === "DELETE" &&
        call.url === "https://fluxer.test/api/channels/223456789012345678/messages/5502",
    );
    expect(fluxerDelete).toBeTruthy();
    expect((fluxerDelete?.init?.headers as Record<string, string>)?.authorization).toBe(
      "Bot fluxer-token",
    );
    expect(linkFor(sql, "discord", "5501")).toBeNull();

    await expect(relayFluxerDelete({ id: "5601" }, env, sql)).resolves.toBe("deleted");
    const discordDelete = calls.find(
      (call) =>
        call.init?.method === "DELETE" &&
        call.url === "https://discord.com/api/v10/channels/123456789012345678/messages/5602",
    );
    expect(discordDelete).toBeTruthy();
    expect((discordDelete?.init?.headers as Record<string, string>)?.authorization).toBe(
      "Bot discord-token",
    );
    expect(linkFor(sql, "fluxer", "5601")).toBeNull();
  });

  it("clears links on DELETE 404 and keeps them when DELETE fails", async () => {
    const { sql } = memorySql();
    let deleteStatus = 404;
    const calls = stubBridgeFetch({
      customFetch: (url, init) => {
        if (init?.method !== "DELETE") return undefined;
        if (/\/messages\/(?:5702|5802|5901)$/.test(url)) {
          return new Response(null, { status: deleteStatus });
        }
        return undefined;
      },
    });

    saveLink(
      sql,
      "discord",
      "5701",
      "fluxer",
      "223456789012345678",
      "5702",
      { id: "fluxer-hook", token: "fluxer-secret" },
      "123456789012345678",
    );
    await expect(relayDiscordDelete({ id: "5701" }, env, sql)).resolves.toBe("deleted");
    expect(linkFor(sql, "discord", "5701")).toBeNull();
    expect(linkFor(sql, "fluxer", "5702")).toBeNull();

    deleteStatus = 500;
    saveLink(
      sql,
      "discord",
      "5801",
      "fluxer",
      "223456789012345678",
      "5802",
      { id: "fluxer-hook", token: "fluxer-secret" },
      "123456789012345678",
    );
    await expect(relayDiscordDelete({ id: "5801" }, env, sql)).rejects.toThrow("fluxer delete 500");
    expect(linkFor(sql, "discord", "5801")).toMatchObject({ status: "active" });
    expect(linkFor(sql, "fluxer", "5802")).toMatchObject({ status: "active" });

    deleteStatus = 403;
    saveLink(
      sql,
      "fluxer",
      "5901",
      "discord",
      "123456789012345678",
      "5902",
      null,
      "223456789012345678",
    );
    await expect(relayDiscordDelete({ id: "5902" }, env, sql)).rejects.toThrow("fluxer delete 403");
    expect(linkFor(sql, "fluxer", "5901")).toMatchObject({ status: "active" });
    expect(linkFor(sql, "discord", "5902")).toMatchObject({ status: "active" });
    expect(
      calls.some((call) => call.url.endsWith("/channels/223456789012345678/messages/5901")),
    ).toBe(true);

    deleteStatus = 204;
    await expect(relayDiscordDelete({ id: "5902" }, env, sql)).resolves.toBe("deleted");
    expect(linkFor(sql, "fluxer", "5901")).toBeNull();
    expect(linkFor(sql, "discord", "5902")).toBeNull();
  });
});

describe("bridge edits", () => {
  it("patches empty content through in both directions instead of bailing", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();
    saveLink(sql, "discord", "3001", "fluxer", "223456789012345678", "3002", {
      id: "fluxer-hook",
      token: "fluxer-secret",
    });
    saveLink(sql, "fluxer", "3101", "discord", "123456789012345678", "3102", {
      id: "discord-hook",
      token: "discord-secret",
    });

    await expect(relayDiscordUpdate({ id: "3001", content: "" }, env, sql)).resolves.toBe("edited");
    const fluxerPatch = calls.find(
      (call) =>
        call.init?.method === "PATCH" &&
        call.url === "https://fluxer.test/api/webhooks/fluxer-hook/fluxer-secret/messages/3002",
    );
    expect(fluxerPatch).toBeTruthy();
    expect(jsonBody(fluxerPatch?.init)).toEqual({ content: "", allowed_mentions: {} });

    await expect(
      relayFluxerUpdate({ id: "3101", channel_id: "223456789012345678", content: "" }, env, sql),
    ).resolves.toBe("edited");
    const discordPatch = calls.find(
      (call) =>
        call.init?.method === "PATCH" &&
        call.url ===
          "https://discord.com/api/v10/webhooks/discord-hook/discord-secret/messages/3102",
    );
    expect(discordPatch).toBeTruthy();
    expect(jsonBody(discordPatch?.init)).toEqual({
      content: "",
      allowed_mentions: { parse: [] },
    });
  });

  it("sends multipart attachments and a reply header when editing a Discord copy", async () => {
    const { sql } = memorySql();
    saveLink(sql, "fluxer", "8201", "discord", "123456789012345678", "8202", {
      id: "discord-hook",
      token: "discord-secret",
    });
    const calls = stubBridgeFetch({
      customFetch: (url) => {
        if (url === "https://cdn.example/photo.png") {
          return new Response(new Uint8Array([1, 2, 3, 4]), {
            headers: { "content-length": "4" },
          });
        }
        return undefined;
      },
      fluxerMessage: (channelId, messageId) =>
        channelId === "223456789012345678" && messageId === "8301"
          ? json({
              id: "8301",
              channel_id: "223456789012345678",
              guild_id: "999",
              author: { username: "carol" },
              content: "the original words",
            })
          : undefined,
    });

    await expect(
      relayFluxerUpdate(
        {
          id: "8201",
          channel_id: "223456789012345678",
          content: "updated attachment",
          author: { username: "bob" },
          attachments: [
            {
              url: "https://cdn.example/photo.png",
              filename: "photo.png",
              content_type: "image/png",
              size: 4,
            },
          ],
          message_reference: { message_id: "8301" },
        },
        env,
        sql,
      ),
    ).resolves.toBe("edited");

    const patch = calls.find(
      (call) =>
        call.init?.method === "PATCH" &&
        call.url ===
          "https://discord.com/api/v10/webhooks/discord-hook/discord-secret/messages/8202",
    );
    expect(patch).toBeTruthy();
    expect(patch?.init?.body).toBeInstanceOf(FormData);
    const body = patch?.init?.body as FormData;
    const payload = JSON.parse(body.get("payload_json") as string) as Record<string, unknown>;
    expect(payload.allowed_mentions).toEqual({ parse: [] });
    expect(payload.content).toContain("Replying to carol:");
    expect(payload.content).toContain("the original words");
    expect(payload.content).toContain("updated attachment");
    expect(payload.attachments).toEqual([{ id: 0, filename: "photo.png" }]);
    const file = body.get("files[0]") as File | null;
    expect(file).toBeTruthy();
    expect(file?.name).toBe("photo.png");
    expect(file?.size).toBe(4);
  });

  it("keeps attachment omission notes on edits in both directions", async () => {
    const { sql } = memorySql();
    saveLink(sql, "discord", "3401", "fluxer", "223456789012345678", "3402", {
      id: "fluxer-hook",
      token: "fluxer-secret",
    });
    saveLink(sql, "fluxer", "3501", "discord", "123456789012345678", "3502", {
      id: "discord-hook",
      token: "discord-secret",
    });
    const calls = stubBridgeFetch();

    await expect(
      relayDiscordUpdate(
        {
          id: "3401",
          content: "caption",
          attachments: [{ filename: "huge.bin", size: 20 * 1024 * 1024 }],
        },
        env,
        sql,
      ),
    ).resolves.toBe("edited");
    const fluxerPatch = calls.find(
      (call) =>
        call.init?.method === "PATCH" &&
        call.url === "https://fluxer.test/api/webhooks/fluxer-hook/fluxer-secret/messages/3402",
    );
    const fluxerBody = jsonBody(fluxerPatch?.init);
    expect(fluxerBody.content).toBe("caption\n\n*1 attachment omitted*");
    expect(fluxerBody.allowed_mentions).toEqual({});
    expect(fluxerBody.attachments).toBeUndefined();

    await expect(
      relayFluxerUpdate(
        {
          id: "3501",
          channel_id: "223456789012345678",
          content: "caption",
          attachments: [{ filename: "huge.bin", size: 20 * 1024 * 1024 }],
        },
        env,
        sql,
      ),
    ).resolves.toBe("edited");
    const discordPatch = calls.find(
      (call) =>
        call.init?.method === "PATCH" &&
        call.url ===
          "https://discord.com/api/v10/webhooks/discord-hook/discord-secret/messages/3502",
    );
    expect(jsonBody(discordPatch?.init)).toEqual({
      content: "caption\n\n*1 attachment omitted*",
      allowed_mentions: { parse: [] },
      attachments: [],
    });
  });

  it("clears Discord target attachments when an edit provides an explicit empty list", async () => {
    const { sql } = memorySql();
    saveLink(sql, "fluxer", "3601", "discord", "123456789012345678", "3602", {
      id: "discord-hook",
      token: "discord-secret",
    });
    const calls = stubBridgeFetch();

    await expect(
      relayFluxerUpdate(
        {
          id: "3601",
          channel_id: "223456789012345678",
          content: "no files now",
          attachments: [],
        },
        env,
        sql,
      ),
    ).resolves.toBe("edited");

    const patch = calls.find(
      (call) =>
        call.init?.method === "PATCH" &&
        call.url ===
          "https://discord.com/api/v10/webhooks/discord-hook/discord-secret/messages/3602",
    );
    expect(typeof patch?.init?.body).toBe("string");
    expect(jsonBody(patch?.init)).toEqual({
      content: "no files now",
      allowed_mentions: { parse: [] },
      attachments: [],
    });
  });

  it("drops links when edits return 404", async () => {
    const { sql } = memorySql();
    saveLink(sql, "discord", "3701", "fluxer", "223456789012345678", "3702", {
      id: "fluxer-hook",
      token: "fluxer-secret",
    });
    saveLink(sql, "fluxer", "3801", "discord", "123456789012345678", "3802", {
      id: "discord-hook",
      token: "discord-secret",
    });
    stubBridgeFetch({
      customFetch: (url, init) =>
        init?.method === "PATCH" &&
        (url.endsWith("/messages/3702") || url.endsWith("/messages/3802"))
          ? json({ message: "Unknown Message", code: 10008 }, 404)
          : undefined,
    });

    const originalError = console.error;
    console.error = () => {};
    try {
      await expect(relayDiscordUpdate({ id: "3701", content: "edited" }, env, sql)).resolves.toBe(
        "missing",
      );
      expect(linkFor(sql, "discord", "3701")).toBeNull();

      await expect(
        relayFluxerUpdate(
          { id: "3801", channel_id: "223456789012345678", content: "edited" },
          env,
          sql,
        ),
      ).resolves.toBe("missing");
      expect(linkFor(sql, "fluxer", "3801")).toBeNull();
    } finally {
      console.error = originalError;
    }
  });
});

describe("bridge attachment fidelity and limits", () => {
  it("relays Discord spoiler flags and descriptions to Fluxer", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch({
      customFetch: (url) =>
        url.startsWith("https://cdn.example/")
          ? new Response(new Uint8Array([1, 2, 3]), {
              headers: { "content-length": "3" },
            })
          : undefined,
    });

    await expect(
      relayDiscordCreate(
        {
          id: "2101",
          channel_id: "123456789012345678",
          content: "spoilers",
          author: { username: "alice" },
          attachments: [
            {
              url: "https://cdn.example/secret.png",
              filename: "secret.png",
              content_type: "image/png",
              size: 3,
              description: "a hidden cat",
              flags: 8,
            },
            {
              url: "https://cdn.example/plain.png",
              filename: "plain.png",
              content_type: "image/png",
              size: 3,
              spoiler: true,
            },
            {
              url: "https://cdn.example/prefixed.png",
              filename: "SPOILER_prefixed.png",
              content_type: "image/png",
              size: 3,
            },
          ],
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    const { payload, files } = multipartBody(sendCalls(calls)[0].init);
    expect(payload.attachments).toEqual([
      {
        id: 0,
        filename: "secret.png",
        content_type: "image/png",
        size: 3,
        description: "a hidden cat",
        flags: 8,
      },
      {
        id: 1,
        filename: "plain.png",
        content_type: "image/png",
        size: 3,
        flags: 8,
      },
      {
        id: 2,
        filename: "SPOILER_prefixed.png",
        content_type: "image/png",
        size: 3,
        flags: 8,
      },
    ]);
    expect(files.map((file) => file.name)).toEqual([
      "secret.png",
      "plain.png",
      "SPOILER_prefixed.png",
    ]);
  });

  it("relays Fluxer spoilers to Discord with a single SPOILER_ prefix and descriptions", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch({
      customFetch: (url) =>
        url.startsWith("https://cdn.example/")
          ? new Response(new Uint8Array([1, 2, 3]), {
              headers: { "content-length": "3" },
            })
          : undefined,
    });

    await expect(
      relayFluxerCreate(
        {
          id: "2201",
          channel_id: "223456789012345678",
          content: "from fluxer",
          author: { username: "bob" },
          attachments: [
            {
              url: "https://cdn.example/secret.png",
              filename: "secret.png",
              content_type: "image/png",
              size: 3,
              description: "hidden words",
              flags: 8,
            },
            {
              url: "https://cdn.example/already.png",
              filename: "SPOILER_already.png",
              content_type: "image/png",
              size: 3,
              flags: 8,
            },
          ],
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    const { payload, files } = multipartBody(sendCalls(calls)[0].init);
    expect(payload.attachments).toEqual([
      { id: 0, filename: "SPOILER_secret.png", description: "hidden words" },
      { id: 1, filename: "SPOILER_already.png" },
    ]);
    expect(files.map((file) => file.name)).toEqual(["SPOILER_secret.png", "SPOILER_already.png"]);
  });

  it("preserves description and spoiler naming when editing a Discord copy", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch({
      customFetch: (url) =>
        url === "https://cdn.example/secret.png"
          ? new Response(new Uint8Array([1, 2]), {
              headers: { "content-length": "2" },
            })
          : undefined,
    });
    saveLink(sql, "fluxer", "2301", "discord", "123456789012345678", "2302", {
      id: "discord-hook",
      token: "discord-secret",
    });

    await expect(
      relayFluxerUpdate(
        {
          id: "2301",
          channel_id: "223456789012345678",
          content: "edited",
          author: { username: "bob" },
          attachments: [
            {
              url: "https://cdn.example/secret.png",
              filename: "secret.png",
              content_type: "image/png",
              size: 2,
              description: "spoiler alt",
              flags: 8,
            },
          ],
        },
        env,
        sql,
      ),
    ).resolves.toBe("edited");

    const patch = calls.find(
      (call) =>
        call.init?.method === "PATCH" &&
        call.url ===
          "https://discord.com/api/v10/webhooks/discord-hook/discord-secret/messages/2302",
    );
    const { payload, files } = multipartBody(patch?.init);
    expect(payload.attachments).toEqual([
      { id: 0, filename: "SPOILER_secret.png", description: "spoiler alt" },
    ]);
    expect(files.map((file) => file.name)).toEqual(["SPOILER_secret.png"]);
  });

  it("skips attachments over the target per-file limit without fetching them", async () => {
    const { sql } = memorySql();
    const fetched: string[] = [];
    const calls = stubBridgeFetch({
      customFetch: (url) => {
        if (url === "https://cdn.example/too-big.bin") fetched.push(url);
        if (url === "https://cdn.example/ok.bin") {
          fetched.push(url);
          return new Response(new Uint8Array([1, 2, 3, 4]), {
            headers: { "content-length": "4" },
          });
        }
        return undefined;
      },
    });

    await expect(
      relayDiscordCreate(
        {
          id: "2401",
          channel_id: "123456789012345678",
          content: "files",
          author: { username: "alice" },
          attachments: [
            {
              url: "https://cdn.example/too-big.bin",
              filename: "too-big.bin",
              size: FLUXER_MAX_ATTACHMENT_BYTES + 1,
            },
            {
              url: "https://cdn.example/ok.bin",
              filename: "ok.bin",
              content_type: "text/plain",
              size: 4,
            },
          ],
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    expect(fetched).toEqual(["https://cdn.example/ok.bin"]);
    const { payload } = multipartBody(sendCalls(calls)[0].init);
    expect(payload.content).toBe("files\n\n*1 attachment omitted*");
    expect(payload.attachments).toEqual([
      { id: 0, filename: "ok.bin", content_type: "text/plain", size: 4 },
    ]);
  });

  it("skips responses whose content-length exceeds the target limit", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch({
      customFetch: (url) =>
        url === "https://cdn.example/declared.bin"
          ? new Response(new Uint8Array([1]), {
              headers: { "content-length": String(DISCORD_MAX_ATTACHMENT_BYTES + 1) },
            })
          : undefined,
    });

    await expect(
      relayFluxerCreate(
        {
          id: "2501",
          channel_id: "223456789012345678",
          content: "declared",
          author: { username: "bob" },
          attachments: [{ url: "https://cdn.example/declared.bin", filename: "declared.bin" }],
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    const body = jsonBody(sendCalls(calls)[0].init);
    expect(body.content).toBe("declared\n\n*1 attachment omitted*");
    expect(body.attachments).toBeUndefined();
  });

  it("enforces the total buffered byte budget across attachments", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch({
      customFetch: (url) => {
        if (url === "https://cdn.example/one.bin") {
          return new Response(new Uint8Array([1, 2, 3, 4]), {
            headers: { "content-length": "4" },
          });
        }
        if (url === "https://cdn.example/two.bin") {
          // This declared size would push the relay past the total budget once
          // the first file's bytes are buffered, so it is skipped before read.
          return new Response(new Uint8Array([5, 6, 7, 8]), {
            headers: { "content-length": String(MAX_TOTAL_ATTACHMENT_BYTES) },
          });
        }
        return undefined;
      },
    });

    await expect(
      relayFluxerCreate(
        {
          id: "2601",
          channel_id: "223456789012345678",
          content: "budget",
          author: { username: "bob" },
          attachments: [
            {
              url: "https://cdn.example/one.bin",
              filename: "one.bin",
              content_type: "application/octet-stream",
              size: 4,
            },
            {
              url: "https://cdn.example/two.bin",
              filename: "two.bin",
              content_type: "application/octet-stream",
              size: 4,
            },
          ],
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    const { payload, files } = multipartBody(sendCalls(calls)[0].init);
    expect(payload.content).toBe("budget\n\n*1 attachment omitted*");
    expect(payload.attachments).toEqual([{ id: 0, filename: "one.bin" }]);
    expect(files.map((file) => file.name)).toEqual(["one.bin"]);
  });
});

describe("bridge omitted attachment note", () => {
  it("keeps the omission note when Discord content is clipped for Fluxer", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();

    await expect(
      relayDiscordCreate(
        {
          id: "2701",
          channel_id: "123456789012345678",
          content: "x".repeat(5_000),
          author: { username: "alice" },
          attachments: [{ filename: "huge.bin", size: FLUXER_MAX_ATTACHMENT_BYTES + 1 }],
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    const content = jsonBody(sendCalls(calls)[0].init).content as string;
    expect(content.length).toBeLessThanOrEqual(4_000);
    expect(content.endsWith("*1 attachment omitted*")).toBe(true);
    expect(content).toContain("…");
  });

  it("keeps the reply header and omission note when Fluxer content is clipped for Discord", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch({
      fluxerMessage: (_channelId, messageId) =>
        messageId === "2800"
          ? json({
              id: "2800",
              channel_id: "223456789012345678",
              guild_id: "999",
              author: { username: "carol" },
              content: "the original words",
            })
          : undefined,
    });

    await expect(
      relayFluxerCreate(
        {
          id: "2801",
          channel_id: "223456789012345678",
          content: "y".repeat(3_000),
          author: { username: "bob" },
          message_reference: { message_id: "2800" },
          attachments: [{ filename: "huge.bin", size: DISCORD_MAX_ATTACHMENT_BYTES + 1 }],
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    const content = jsonBody(sendCalls(calls)[0].init).content as string;
    expect(content.length).toBeLessThanOrEqual(2_000);
    expect(content.startsWith("-# Replying to carol:")).toBe(true);
    expect(content.endsWith("*1 attachment omitted*")).toBe(true);
  });

  it("keeps the omission note on updates in both directions", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();
    saveLink(sql, "discord", "2901", "fluxer", "223456789012345678", "2902", {
      id: "fluxer-hook",
      token: "fluxer-secret",
    });
    saveLink(sql, "fluxer", "2911", "discord", "123456789012345678", "2912", {
      id: "discord-hook",
      token: "discord-secret",
    });

    await expect(
      relayDiscordUpdate(
        {
          id: "2901",
          content: "z".repeat(4_500),
          attachments: [{ filename: "huge.bin", size: FLUXER_MAX_ATTACHMENT_BYTES + 1 }],
        },
        env,
        sql,
      ),
    ).resolves.toBe("edited");
    const fluxerPatch = calls.find(
      (call) =>
        call.init?.method === "PATCH" &&
        call.url === "https://fluxer.test/api/webhooks/fluxer-hook/fluxer-secret/messages/2902",
    );
    const fluxerContent = jsonBody(fluxerPatch?.init).content as string;
    expect(fluxerContent.length).toBeLessThanOrEqual(4_000);
    expect(fluxerContent.endsWith("*1 attachment omitted*")).toBe(true);

    await expect(
      relayFluxerUpdate(
        {
          id: "2911",
          channel_id: "223456789012345678",
          content: "w".repeat(2_500),
          attachments: [{ filename: "huge.bin", size: DISCORD_MAX_ATTACHMENT_BYTES + 1 }],
        },
        env,
        sql,
      ),
    ).resolves.toBe("edited");
    const discordPatch = calls.find(
      (call) =>
        call.init?.method === "PATCH" &&
        call.url ===
          "https://discord.com/api/v10/webhooks/discord-hook/discord-secret/messages/2912",
    );
    const discordContent = jsonBody(discordPatch?.init).content as string;
    expect(discordContent.length).toBeLessThanOrEqual(2_000);
    expect(discordContent.endsWith("*1 attachment omitted*")).toBe(true);
  });

  it("sends only the omission note when content is empty", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();

    await expect(
      relayDiscordCreate(
        {
          id: "2951",
          channel_id: "123456789012345678",
          content: "",
          author: { username: "alice" },
          attachments: [{ filename: "gone.bin", size: FLUXER_MAX_ATTACHMENT_BYTES + 1 }],
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    expect(jsonBody(sendCalls(calls)[0].init).content).toBe("*1 attachment omitted*");
  });

  it("reserves room for the note and reply header within arbitrary limits", () => {
    const composed = composeMessageContent({
      limit: 60,
      content: "a".repeat(100),
      header: "-# Replying to someone",
      skipped: 2,
    });
    expect(composed).toHaveLength(60);
    expect(composed).toContain("-# Replying to someone");
    expect(composed.endsWith("*2 attachments omitted*")).toBe(true);
    expect(composed).toContain("…");

    const narrow = composeMessageContent({
      limit: 40,
      content: "hello",
      header: "h".repeat(100),
      skipped: 1,
    });
    expect(narrow.length).toBeLessThanOrEqual(40);
    expect(narrow.endsWith("*1 attachment omitted*")).toBe(true);

    expect(composeMessageContent({ limit: 40, content: "", skipped: 1 })).toBe(
      "*1 attachment omitted*",
    );
    expect(composeMessageContent({ limit: 100, content: "hi", header: "-# h" })).toBe("-# h\nhi");

    const clippedHeader = composeMessageContent({
      limit: 10,
      content: "body",
      header: "h".repeat(50),
    });
    expect(clippedHeader).toHaveLength(10);
    expect(clippedHeader.endsWith("…")).toBe(true);
  });
});

describe("bridge reply handling", () => {
  it("references the Fluxer copy when replying to a Discord original", async () => {
    const { sql } = memorySql();
    saveLink(sql, "discord", "7001", "fluxer", "223456789012345678", "7002", {
      id: "fluxer-hook",
      token: "fluxer-secret",
    });
    const calls = stubBridgeFetch();

    await expect(
      relayDiscordCreate(
        {
          id: "7100",
          channel_id: "123456789012345678",
          content: "replying",
          author: { username: "alice" },
          message_reference: { message_id: "7001" },
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    const body = jsonBody(sendCalls(calls)[0].init);
    expect(body.message_reference).toEqual({ message_id: "7002" });
    expect(body.content).toBe("replying");
  });

  it("references the Fluxer original when replying to its Discord copy", async () => {
    const { sql } = memorySql();
    saveLink(sql, "fluxer", "7201", "discord", "123456789012345678", "7202", {
      id: "discord-hook",
      token: "discord-secret",
    });
    const calls = stubBridgeFetch();

    await expect(
      relayDiscordCreate(
        {
          id: "7101",
          channel_id: "123456789012345678",
          content: "replying to the copy",
          author: { username: "alice" },
          message_reference: { message_id: "7202" },
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    const body = jsonBody(sendCalls(calls)[0].init);
    expect(body.message_reference).toEqual({ message_id: "7201" });
  });

  it("falls back for unbridged, pending, deleted, and wrong-channel replies", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();
    const reply = (id: string, ref: string) =>
      relayDiscordCreate(
        {
          id,
          channel_id: "123456789012345678",
          content: `reply ${id}`,
          author: { username: "alice" },
          message_reference: { message_id: ref },
        },
        env,
        sql,
      );

    await expect(reply("7301", "unknown")).resolves.toBe("relayed");

    reserveLink(sql, "discord", "7302", "fluxer", "223456789012345678");
    await expect(reply("7303", "7302")).resolves.toBe("relayed");

    saveLink(sql, "discord", "7304", "fluxer", "423456789012345678", "7305");
    await expect(reply("7306", "7304")).resolves.toBe("relayed");

    saveLink(sql, "discord", "7307", "fluxer", "223456789012345678", "7308");
    deleteLink(sql, "discord", "7307");
    await expect(reply("7309", "7307")).resolves.toBe("relayed");

    const bodies = sendCalls(calls).map((call) => jsonBody(call.init));
    expect(bodies).toHaveLength(4);
    for (const body of bodies) {
      expect(body.message_reference).toBeUndefined();
      expect(body.content).toContain("-# Unbridged message");
    }
  });

  it("retries without message_reference when Fluxer rejects the reference", async () => {
    for (const [status, errorBody] of [
      [404, { code: "UNKNOWN_MESSAGE", message: "Unknown Message" }],
      [400, { code: "MESSAGE_NOT_FOUND", message: "Message not found" }],
    ] as const) {
      const { sql } = memorySql();
      saveLink(sql, "discord", "7401", "fluxer", "223456789012345678", "7402", {
        id: "fluxer-hook",
        token: "fluxer-secret",
      });
      const calls = stubBridgeFetch({
        fluxerSend: (_body, attempt) => (attempt === 1 ? json(errorBody, status) : undefined),
      });

      await expect(
        relayDiscordCreate(
          {
            id: "7403",
            channel_id: "123456789012345678",
            content: "with missing reference",
            author: { username: "alice" },
            message_reference: { message_id: "7401" },
          },
          env,
          sql,
        ),
      ).resolves.toBe("relayed");

      const sends = sendCalls(calls);
      expect(sends).toHaveLength(2);
      expect(jsonBody(sends[0].init).message_reference).toEqual({ message_id: "7402" });
      const retried = jsonBody(sends[1].init);
      expect(retried.message_reference).toBeUndefined();
      expect(retried.content).toContain("-# Unbridged message");
      expect(retried.content).toContain("with missing reference");
      expect(
        calls.filter(
          (call) => call.url === "https://fluxer.test/api/channels/223456789012345678/webhooks",
        ),
      ).toHaveLength(1);
      expect(linkFor(sql, "discord", "7403")).toMatchObject({
        status: "active",
        targetMessageId: "fluxer-created",
      });
    }
  });

  it("still recreates a deleted webhook when the relay has a message reference", async () => {
    const { sql } = memorySql();
    saveLink(sql, "discord", "7501", "fluxer", "223456789012345678", "7502", {
      id: "fluxer-hook",
      token: "fluxer-secret",
    });
    const calls = stubBridgeFetch({
      fluxerWebhookCreate: (attempt) =>
        attempt === 1 ? undefined : json({ id: "fluxer-hook-2", token: "fluxer-secret-2" }),
      fluxerSend: (_body, attempt) =>
        attempt === 1
          ? json({ code: "UNKNOWN_WEBHOOK", message: "Unknown Webhook" }, 404)
          : undefined,
    });

    await expect(
      relayDiscordCreate(
        {
          id: "7503",
          channel_id: "123456789012345678",
          content: "replying after webhook deletion",
          author: { username: "alice" },
          message_reference: { message_id: "7501" },
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    const sends = sendCalls(calls);
    expect(sends).toHaveLength(2);
    expect(sends[0].url).toBe(
      "https://fluxer.test/api/webhooks/fluxer-hook/fluxer-secret?wait=true",
    );
    expect(sends[1].url).toBe(
      "https://fluxer.test/api/webhooks/fluxer-hook-2/fluxer-secret-2?wait=true",
    );
    expect(jsonBody(sends[1].init).message_reference).toEqual({ message_id: "7502" });
    expect(
      calls.filter(
        (call) => call.url === "https://fluxer.test/api/channels/223456789012345678/webhooks",
      ),
    ).toHaveLength(2);
  });

  it("prepends a readable reply header when relaying a Fluxer reply to Discord", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch({
      fluxerMessage: (_channelId, messageId) =>
        messageId === "7601"
          ? json({
              id: "7601",
              channel_id: "223456789012345678",
              guild_id: "999",
              author: { username: "carol" },
              content: "the original words",
            })
          : undefined,
    });

    await expect(
      relayFluxerCreate(
        {
          id: "7602",
          channel_id: "223456789012345678",
          content: "my answer",
          author: { username: "bob" },
          message_reference: { message_id: "7601" },
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    const body = jsonBody(sendCalls(calls)[0].init);
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.content).toBe(
      "-# Replying to carol: [the original words](<https://fluxer.com/channels/999/223456789012345678/7601>)\nmy answer",
    );
  });

  it("falls back gracefully when fetching a replied Fluxer message fails", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();
    saveLink(sql, "fluxer", "7701", "discord", "123456789012345678", "7702", {
      id: "discord-hook",
      token: "discord-secret",
    });
    saveLink(sql, "discord", "7801", "fluxer", "223456789012345678", "7802");

    const relay = (id: string, ref: string) =>
      relayFluxerCreate(
        {
          id,
          channel_id: "223456789012345678",
          content: `answer ${id}`,
          author: { username: "bob" },
          message_reference: { message_id: ref },
        },
        env,
        sql,
      );

    await expect(relay("7703", "7701")).resolves.toBe("relayed");
    await expect(relay("7704", "unknown")).resolves.toBe("relayed");
    await expect(relay("7705", "7802")).resolves.toBe("relayed");

    const sends = sendCalls(calls);
    expect(sends).toHaveLength(3);
    for (const call of sends) {
      expect(jsonBody(call.init).allowed_mentions).toEqual({ parse: [] });
    }
    expect(jsonBody(sends[0].init).content).toContain("Replying to *original message*");
    expect(jsonBody(sends[1].init).content).toContain("-# Unbridged message");
    expect(jsonBody(sends[2].init).content).toContain("Replying to *original message*");
  });
});

describe("bridge mention formatting", () => {
  it("formats mentions on Discord to Fluxer create and update", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();
    const message = {
      id: "8101",
      channel_id: "123456789012345678",
      content: "hi <@111> <@!222> in <#333> <@&444> <@&445> <@999> <:cat:555> <a:spin:666>",
      author: { username: "alice" },
      mentions: [
        { id: "111", username: "bob", global_name: "Bobby" },
        { id: "222", username: "legacy" },
      ],
      mention_roles: [{ id: "444", name: "Mods" }, "445"],
      mention_channels: [{ id: "333", name: "general", type: 0 }],
    };

    await expect(relayDiscordCreate(message, env, sql)).resolves.toBe("relayed");
    const createBody = jsonBody(sendCalls(calls)[0].init);
    expect(createBody.content).toBe(
      "hi @Bobby @legacy in #general @Mods @role @user <:cat:555> <a:spin:666>",
    );
    expect(createBody.content).not.toMatch(/<@[!&]?\d+>|<#\d+>/);
    expect(createBody.allowed_mentions).toEqual({});

    saveLink(sql, "discord", "8102", "fluxer", "223456789012345678", "8103", {
      id: "fluxer-hook",
      token: "fluxer-secret",
    });
    await expect(
      relayDiscordUpdate(
        {
          id: "8102",
          content: "edit <@111> <@!222> <#333> <@&445> <@999>",
          mentions: [
            { id: "111", username: "bob", global_name: "Bobby" },
            { id: "222", username: "legacy" },
          ],
          mention_roles: ["445"],
          mention_channels: [{ id: "333", name: "general", type: 0 }],
        },
        env,
        sql,
      ),
    ).resolves.toBe("edited");

    const patch = calls.find(
      (call) =>
        call.init?.method === "PATCH" &&
        call.url === "https://fluxer.test/api/webhooks/fluxer-hook/fluxer-secret/messages/8103",
    );
    const patchBody = jsonBody(patch?.init);
    expect(patchBody.content).toBe("edit @Bobby @legacy #general @role @user");
    expect(patchBody.content).not.toMatch(/<@[!&]?\d+>|<#\d+>/);
    expect(patchBody.allowed_mentions).toEqual({});
  });

  it("formats mentions on Fluxer to Discord create and update", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();
    const message = {
      id: "8201",
      channel_id: "223456789012345678",
      content: "hi <@111> <@!222> in <#333> <@&444> <@&445> <@999> <:cat:555> <a:spin:666>",
      author: { username: "bob" },
      mentions: [
        { id: "111", username: "alice", global_name: "Alice" },
        { id: "222", username: "legacy" },
      ],
      mention_roles: [{ id: "444", name: "Mods" }, "445"],
      mention_channels: [{ id: "333", name: "general", type: 0 }],
    };

    await expect(relayFluxerCreate(message, env, sql)).resolves.toBe("relayed");
    const createBody = jsonBody(sendCalls(calls)[0].init);
    expect(createBody.content).toBe(
      "hi @Alice @legacy in #general @Mods @role @user <:cat:555> <a:spin:666>",
    );
    expect(createBody.content).not.toMatch(/<@[!&]?\d+>|<#\d+>/);
    expect(createBody.allowed_mentions).toEqual({ parse: [] });

    saveLink(sql, "fluxer", "8202", "discord", "123456789012345678", "8203", {
      id: "discord-hook",
      token: "discord-secret",
    });
    await expect(
      relayFluxerUpdate(
        {
          id: "8202",
          channel_id: "223456789012345678",
          content: "edit <@111> <@!222> <#333> <@&445> <@999>",
          mentions: [
            { id: "111", username: "alice", global_name: "Alice" },
            { id: "222", username: "legacy" },
          ],
          mention_roles: ["445"],
          mention_channels: [{ id: "333", name: "general", type: 0 }],
        },
        env,
        sql,
      ),
    ).resolves.toBe("edited");

    const patch = calls.find(
      (call) =>
        call.init?.method === "PATCH" &&
        call.url ===
          "https://discord.com/api/v10/webhooks/discord-hook/discord-secret/messages/8203",
    );
    const patchBody = jsonBody(patch?.init);
    expect(patchBody.content).toBe("edit @Alice @legacy #general @role @user");
    expect(patchBody.content).not.toMatch(/<@[!&]?\d+>|<#\d+>/);
    expect(patchBody.allowed_mentions).toEqual({ parse: [] });
  });

  it("sanitizes pings and preserves code spans, emoji, and timestamps in both directions", async () => {
    const content =
      "hey @everyone @HERE `<@111>` ```\n@here <#222>\n``` <:cat:123> <a:spin:456> <t:1700000000:R>";
    const expected =
      "hey @\u200beveryone @\u200bHERE `<@111>` ```\n@here <#222>\n``` <:cat:123> <a:spin:456> <t:1700000000:R>";

    const discordSql = memorySql().sql;
    const discordCalls = stubBridgeFetch();
    await expect(
      relayDiscordCreate(
        {
          id: "8301",
          channel_id: "123456789012345678",
          content,
          author: { username: "alice" },
        },
        env,
        discordSql,
      ),
    ).resolves.toBe("relayed");
    const fluxerBody = jsonBody(sendCalls(discordCalls)[0].init);
    expect(fluxerBody.content).toBe(expected);
    expect(fluxerBody.allowed_mentions).toEqual({});

    const fluxerSql = memorySql().sql;
    const fluxerCalls = stubBridgeFetch();
    await expect(
      relayFluxerCreate(
        {
          id: "8302",
          channel_id: "223456789012345678",
          content,
          author: { username: "bob" },
        },
        env,
        fluxerSql,
      ),
    ).resolves.toBe("relayed");
    const discordBody = jsonBody(sendCalls(fluxerCalls)[0].init);
    expect(discordBody.content).toBe(expected);
    expect(discordBody.allowed_mentions).toEqual({ parse: [] });
  });
});

describe("bridge link migration", () => {
  it("backfills link groups and reverse lookup for old schema rows", () => {
    const { sql, db } = memorySql();
    db.exec(
      `CREATE TABLE bridge_links (
        source TEXT NOT NULL,
        source_id TEXT NOT NULL,
        target TEXT NOT NULL,
        target_channel_id TEXT NOT NULL,
        target_message_id TEXT NOT NULL,
        target_webhook_id TEXT,
        target_webhook_token TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (source, source_id)
      ) WITHOUT ROWID`,
    );
    db.prepare(
      `INSERT INTO bridge_links
         (source, source_id, target, target_channel_id, target_message_id,
          target_webhook_id, target_webhook_token, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "discord",
      "9001",
      "fluxer",
      "223456789012345678",
      "9002",
      "legacy-hook",
      "legacy-secret",
      123,
    );

    ensureBridge(sql);
    ensureBridge(sql);

    const link = linkFor(sql, "discord", "9001");
    expect(link).toMatchObject({
      linkGroup: "discord:9001",
      source: "discord",
      sourceId: "9001",
      target: "fluxer",
      targetChannelId: "223456789012345678",
      targetMessageId: "9002",
      status: "active",
      webhook: { id: "legacy-hook", token: "legacy-secret" },
    });
    expect(linkFor(sql, "fluxer", "9002")).toEqual(link);
    expect(linksForGroup(sql, "discord:9001")).toEqual([link]);

    saveLink(sql, "discord", "9001", "fluxer", "223456789012345678", "9003");
    expect(linkFor(sql, "fluxer", "9002")).toBeNull();
    expect(linkFor(sql, "fluxer", "9003")?.linkGroup).toBe("discord:9001");
  });

  it("migrates schema version 1 to add source channels while preserving links", async () => {
    const { sql, db } = memorySql();
    db.exec(
      `CREATE TABLE bridge_links (
        source TEXT NOT NULL,
        source_id TEXT NOT NULL,
        target TEXT NOT NULL,
        target_channel_id TEXT NOT NULL,
        target_message_id TEXT NOT NULL,
        target_webhook_id TEXT,
        target_webhook_token TEXT,
        link_group TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        created_at INTEGER NOT NULL,
        PRIMARY KEY (source, source_id)
      ) WITHOUT ROWID`,
    );
    db.exec(
      `CREATE TABLE bridge_meta (
        key TEXT NOT NULL PRIMARY KEY,
        value TEXT NOT NULL
      ) WITHOUT ROWID`,
    );
    db.prepare("INSERT INTO bridge_meta (key, value) VALUES ('schema_version', '1')").run();
    db.prepare(
      `INSERT INTO bridge_links
         (source, source_id, target, target_channel_id, target_message_id,
          target_webhook_id, target_webhook_token, link_group, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "discord",
      "9101",
      "fluxer",
      "223456789012345678",
      "9102",
      "legacy-hook",
      "legacy-secret",
      "legacy-group",
      "active",
      456,
    );

    ensureBridge(sql);
    ensureBridge(sql);

    const version = db
      .prepare("SELECT value FROM bridge_meta WHERE key = 'schema_version'")
      .get() as { value: string };
    expect(version.value).toBe("2");
    expect(
      db
        .prepare("PRAGMA table_info(bridge_links)")
        .all()
        .some((column) => (column as { name: string }).name === "source_channel_id"),
    ).toBe(true);

    const raw = db.prepare("SELECT * FROM bridge_links WHERE source_id = ?").get("9101") as Record<
      string,
      unknown
    >;
    expect(raw).toMatchObject({
      source: "discord",
      source_id: "9101",
      source_channel_id: null,
      target: "fluxer",
      target_channel_id: "223456789012345678",
      target_message_id: "9102",
      target_webhook_id: "legacy-hook",
      target_webhook_token: "legacy-secret",
      link_group: "legacy-group",
      status: "active",
      created_at: 456,
    });

    const link = linkFor(sql, "discord", "9101");
    expect(link).toMatchObject({
      linkGroup: "legacy-group",
      source: "discord",
      sourceId: "9101",
      sourceChannelId: null,
      target: "fluxer",
      targetChannelId: "223456789012345678",
      targetMessageId: "9102",
      webhook: { id: "legacy-hook", token: "legacy-secret" },
      status: "active",
      createdAt: 456,
    });
    expect(linkFor(sql, "fluxer", "9102")).toEqual(link);
    expect(linksForGroup(sql, "legacy-group")).toEqual([link]);

    const calls = stubBridgeFetch();
    await expect(relayFluxerDelete({ id: "9102" }, env, sql)).resolves.toBe("deleted");
    const deletion = calls.find((call) => call.init?.method === "DELETE");
    expect(deletion?.url).toBe(
      "https://discord.com/api/v10/channels/123456789012345678/messages/9101",
    );
    expect((deletion?.init?.headers as Record<string, string>)?.authorization).toBe(
      "Bot discord-token",
    );
    expect(linkFor(sql, "discord", "9101")).toBeNull();
  });
});

const catchUpEnv = {
  DISCORD_BOT_TOKEN: "discord-token",
  FLUXER_BOT_TOKEN: "fluxer-token",
  BRIDGE_CHANNELS: JSON.stringify([
    { discord: "123456789012345678", fluxer: "223456789012345678" },
  ]),
} satisfies BridgeEnv;

const catchUpChannel = "123456789012345678";

type CatchUpMessage = {
  id: string;
  channel_id: string;
  content: string;
  type?: number;
  author: { username: string; bot?: boolean };
};

function catchUpMessage(id: string, bot = false, content = `message ${id}`): CatchUpMessage {
  return {
    id,
    channel_id: catchUpChannel,
    content,
    author: bot ? { username: "bridge-bot", bot: true } : { username: "alice" },
  };
}

function pagedListResponse(messages: CatchUpMessage[], query: URLSearchParams): Response {
  const limit = Number(query.get("limit") ?? "100");
  const after = query.get("after");
  const ordered = [...messages].sort((left, right) => {
    const a = BigInt(left.id);
    const b = BigInt(right.id);
    return a < b ? -1 : a > b ? 1 : 0;
  });

  if (!after) {
    return json(ordered.slice(-limit).reverse());
  }

  const afterId = BigInt(after);
  const page = ordered
    .filter((message) => BigInt(message.id) > afterId)
    .slice(0, limit)
    .reverse();
  return json(page);
}

function stubDiscordCatchUpFetch(options: {
  list: (channelId: string, query: URLSearchParams) => Response;
  send?: (body: Record<string, unknown>) => Response | undefined;
}): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      calls.push({ url, init });

      if (url === "https://fluxer.com/.well-known/fluxer") {
        return json(fluxerDiscovery);
      }

      const list =
        /^https:\/\/discord\.com\/api\/v10\/channels\/([^/]+)\/messages(?:\?(.*))?$/.exec(url);
      if (list) {
        return options.list(list[1], new URLSearchParams(list[2] ?? ""));
      }

      if (url === "https://fluxer.test/api/channels/223456789012345678/webhooks") {
        return json({ id: "fluxer-hook", token: "fluxer-secret" });
      }

      if (url.startsWith("https://fluxer.test/api/webhooks/")) {
        const body = jsonBody(init);
        const custom = options.send?.(body);
        if (custom) return custom;
        const nonce = typeof body.nonce === "string" ? body.nonce : "created";
        return json({ id: `fluxer-created-${nonce}` });
      }

      throw new Error(`unexpected fetch ${url}`);
    }),
  );
  return calls;
}

describe("bridge catch-up", () => {
  it("does not advance the cursor past a retryable item failure", async () => {
    const { sql } = memorySql();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const messages = [catchUpMessage("1001"), catchUpMessage("1002"), catchUpMessage("1003")];
    recordCursor(sql, "discord", catchUpChannel, "1000");
    let failItem = true;
    const calls = stubDiscordCatchUpFetch({
      list: (_channelId, query) => pagedListResponse(messages, query),
      send: (body) => {
        if (failItem && body.nonce === "1002") return new Response("nope", { status: 500 });
        return undefined;
      },
    });

    const first = await catchUpBridgeDetailed("discord", catchUpEnv, sql, { now: 10_000 });
    expect(first).toEqual({
      relayed: 1,
      pending: true,
      nextAttemptAt: 11_000,
      retryAfterMs: 1_000,
    });
    expect(cursorFor(sql, "discord", catchUpChannel)).toBe("1001");
    expect(linkFor(sql, "discord", "1001")).not.toBeNull();
    expect(linkFor(sql, "discord", "1002")).toBeNull();
    expect(linkFor(sql, "discord", "1003")).toBeNull();
    expect(pendingBridgeCatchUp("discord", sql)).toEqual([
      {
        platform: "discord",
        channelId: catchUpChannel,
        nextAttemptAt: 11_000,
        attempts: 1,
      },
    ]);
    expect(errors).toHaveBeenCalled();

    const listCalls = () =>
      calls.filter((call) => call.url.includes(`/channels/${catchUpChannel}/messages`)).length;
    const beforeEarly = listCalls();
    const early = await catchUpBridgeDetailed("discord", catchUpEnv, sql, { now: 10_500 });
    expect(early).toEqual({
      relayed: 0,
      pending: true,
      nextAttemptAt: 11_000,
      retryAfterMs: 500,
    });
    expect(listCalls()).toBe(beforeEarly);

    failItem = false;
    const second = await catchUpBridgeDetailed("discord", catchUpEnv, sql, { now: 11_000 });
    expect(second).toEqual({
      relayed: 2,
      pending: false,
      nextAttemptAt: null,
      retryAfterMs: null,
    });
    expect(cursorFor(sql, "discord", catchUpChannel)).toBe("1003");
    expect(linkFor(sql, "discord", "1002")).not.toBeNull();
    expect(linkFor(sql, "discord", "1003")).not.toBeNull();
    expect(pendingBridgeCatchUp("discord", sql)).toEqual([]);
  });

  it("persists page failures with exponential backoff and retries later", async () => {
    const { sql } = memorySql();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const messages = [catchUpMessage("2001")];
    recordCursor(sql, "discord", catchUpChannel, "2000");
    let fail = true;
    const calls = stubDiscordCatchUpFetch({
      list: (_channelId, query) =>
        fail ? new Response("down", { status: 503 }) : pagedListResponse(messages, query),
    });

    const listCalls = () => calls.filter((call) => call.url.includes("/messages")).length;

    const first = await catchUpBridgeDetailed("discord", catchUpEnv, sql, { now: 500_000 });
    expect(first).toEqual({
      relayed: 0,
      pending: true,
      nextAttemptAt: 501_000,
      retryAfterMs: 1_000,
    });
    expect(cursorFor(sql, "discord", catchUpChannel)).toBe("2000");
    expect(pendingBridgeCatchUp("discord", sql)[0]).toMatchObject({ attempts: 1 });

    const second = await catchUpBridgeDetailed("discord", catchUpEnv, sql, { now: 501_000 });
    expect(second).toEqual({
      relayed: 0,
      pending: true,
      nextAttemptAt: 503_000,
      retryAfterMs: 2_000,
    });
    expect(pendingBridgeCatchUp("discord", sql)[0]).toMatchObject({ attempts: 2 });
    expect(cursorFor(sql, "discord", catchUpChannel)).toBe("2000");

    const beforeSkip = listCalls();
    const skipped = await catchUpBridgeDetailed("discord", catchUpEnv, sql, { now: 502_000 });
    expect(skipped).toEqual({
      relayed: 0,
      pending: true,
      nextAttemptAt: 503_000,
      retryAfterMs: 1_000,
    });
    expect(listCalls()).toBe(beforeSkip);

    fail = false;
    const third = await catchUpBridgeDetailed("discord", catchUpEnv, sql, { now: 503_000 });
    expect(third).toEqual({
      relayed: 1,
      pending: false,
      nextAttemptAt: null,
      retryAfterMs: null,
    });
    expect(cursorFor(sql, "discord", catchUpChannel)).toBe("2001");
    expect(pendingBridgeCatchUp("discord", sql)).toEqual([]);
  });

  it("honors Retry-After on a 429 list response", async () => {
    const { sql } = memorySql();
    vi.spyOn(console, "error").mockImplementation(() => {});
    recordCursor(sql, "discord", catchUpChannel, "5000");
    stubDiscordCatchUpFetch({
      list: () =>
        new Response("slow down", {
          status: 429,
          headers: { "retry-after": "7" },
        }),
    });

    const result = await catchUpBridgeDetailed("discord", catchUpEnv, sql, { now: 700_000 });
    expect(result).toEqual({
      relayed: 0,
      pending: true,
      nextAttemptAt: 707_000,
      retryAfterMs: 7_000,
    });
    expect(cursorFor(sql, "discord", catchUpChannel)).toBe("5000");
    expect(pendingBridgeCatchUp("discord", sql)[0]).toMatchObject({
      attempts: 1,
      nextAttemptAt: 707_000,
    });
  });

  it("persists continuation after the page cap and resumes from the advanced cursor", async () => {
    const { sql } = memorySql();
    // System messages are ignored by the bridge, so catch-up advances the
    // cursor through pages without posting relay webhooks.
    const messages = Array.from({ length: 205 }, (_, index) => ({
      ...catchUpMessage(String(3001 + index), true),
      type: 6,
    }));
    recordCursor(sql, "discord", catchUpChannel, "3000");
    stubDiscordCatchUpFetch({
      list: (_channelId, query) => pagedListResponse(messages, query),
    });

    const first = await catchUpBridgeDetailed("discord", catchUpEnv, sql, {
      now: 50_000,
      maxPages: 2,
    });
    expect(first).toEqual({
      relayed: 0,
      pending: true,
      nextAttemptAt: 50_000 + CATCHUP_CONTINUATION_DELAY_MS,
      retryAfterMs: CATCHUP_CONTINUATION_DELAY_MS,
    });
    expect(cursorFor(sql, "discord", catchUpChannel)).toBe("3200");
    expect(pendingBridgeCatchUp("discord", sql)).toEqual([
      {
        platform: "discord",
        channelId: catchUpChannel,
        nextAttemptAt: 50_000 + CATCHUP_CONTINUATION_DELAY_MS,
        attempts: 0,
      },
    ]);

    const early = await catchUpBridgeDetailed("discord", catchUpEnv, sql, {
      now: 50_500,
      maxPages: 2,
    });
    expect(early).toMatchObject({
      relayed: 0,
      pending: true,
      nextAttemptAt: 51_000,
      retryAfterMs: 500,
    });
    expect(cursorFor(sql, "discord", catchUpChannel)).toBe("3200");

    const next = await catchUpBridgeDetailed("discord", catchUpEnv, sql, {
      now: 51_000,
      maxPages: 2,
    });
    expect(next).toEqual({
      relayed: 0,
      pending: false,
      nextAttemptAt: null,
      retryAfterMs: null,
    });
    expect(cursorFor(sql, "discord", catchUpChannel)).toBe("3205");
    expect(pendingBridgeCatchUp("discord", sql)).toEqual([]);
  });

  it("clears state on success and preserves the wrapper return count", async () => {
    const { sql } = memorySql();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const messages = [catchUpMessage("6001"), catchUpMessage("6002")];
    recordCursor(sql, "discord", catchUpChannel, "6000");
    let fail = true;
    stubDiscordCatchUpFetch({
      list: (_channelId, query) =>
        fail ? new Response("down", { status: 500 }) : pagedListResponse(messages, query),
    });

    const failure = await catchUpBridgeDetailed("discord", catchUpEnv, sql, { now: 800_000 });
    expect(failure.pending).toBe(true);
    expect(pendingBridgeCatchUp("discord", sql)).toHaveLength(1);

    fail = false;
    await expect(catchUpBridge("discord", catchUpEnv, sql, { now: 801_000 })).resolves.toBe(2);
    expect(cursorFor(sql, "discord", catchUpChannel)).toBe("6002");
    expect(pendingBridgeCatchUp("discord", sql)).toEqual([]);

    await expect(catchUpBridge("discord", catchUpEnv, sql, { now: 802_000 })).resolves.toBe(0);
  });

  it("does not treat malformed or non-2xx pages as empty success", async () => {
    const { sql } = memorySql();
    configureRetry({ attempts: 1 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    recordCursor(sql, "discord", catchUpChannel, "4000");
    const responses = [
      () => new Response("down", { status: 500 }),
      () => new Response("{not json", { status: 200 }),
      () => json({ error: "not an array" }),
      () => json([{ channel_id: catchUpChannel }]),
      () => json([]),
    ];
    let index = 0;
    stubDiscordCatchUpFetch({
      list: () => responses[index++](),
    });

    let now = 900_000;
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const result = await catchUpBridgeDetailed("discord", catchUpEnv, sql, { now });
      expect(result.relayed).toBe(0);
      expect(result.pending).toBe(true);
      expect(result.nextAttemptAt).not.toBeNull();
      expect(result.nextAttemptAt!).toBeGreaterThan(now);
      expect(cursorFor(sql, "discord", catchUpChannel)).toBe("4000");
      expect(pendingBridgeCatchUp("discord", sql)[0]).toMatchObject({ attempts: attempt });
      now = result.nextAttemptAt!;
    }

    const final = await catchUpBridgeDetailed("discord", catchUpEnv, sql, { now });
    expect(final).toEqual({
      relayed: 0,
      pending: false,
      nextAttemptAt: null,
      retryAfterMs: null,
    });
    expect(cursorFor(sql, "discord", catchUpChannel)).toBe("4000");
    expect(pendingBridgeCatchUp("discord", sql)).toEqual([]);
  });
});
