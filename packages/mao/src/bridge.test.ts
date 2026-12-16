import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  bridgeChannel,
  bridgeChannels,
  clip,
  deleteLink,
  discordAvatar,
  discordName,
  ensureBridge,
  finalizeLink,
  fluxerAvatar,
  fluxerName,
  linkFor,
  linkForGroup,
  linkGroupFor,
  linksForGroup,
  relayDiscordCreate,
  relayDiscordDelete,
  relayDiscordUpdate,
  relayFluxerCreate,
  releaseLink,
  reserveLink,
  saveLink,
  webhookFromUrl,
  type BridgeEnv,
  type Link,
} from "./bridge.ts";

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

  it("builds Fluxer avatars and uses gif for animated hashes", () => {
    expect(
      fluxerAvatar({
        id: "1",
        guild_id: "2",
        member: { avatar: "a_member-hash" },
        author: { id: "3", avatar: "user-hash" },
      }),
    ).toBe("https://fluxerusercontent.com/guilds/2/users/3/avatars/a_member-hash.gif");

    expect(fluxerAvatar({ id: "1", author: { id: "3", avatar: "user-hash" } })).toBe(
      "https://fluxerusercontent.com/avatars/3/user-hash.png",
    );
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

function stubBridgeFetch(
  options: {
    failFluxerSend?: boolean;
    failDiscordSend?: boolean;
    fluxerSend?: (body: Record<string, unknown>, attempt: number) => Response | undefined;
    fluxerMessage?: (channelId: string, messageId: string) => Response | undefined;
    fluxerWebhookCreate?: (attempt: number) => Response | undefined;
  } = {},
): FetchCall[] {
  const calls: FetchCall[] = [];
  let fluxerSendAttempts = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      calls.push({ url, init });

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

      throw new Error(`unexpected fetch ${url}`);
    }),
  );
  return calls;
}

const sendCalls = (calls: FetchCall[]) =>
  calls.filter((call) => /\/webhooks\/[^/]+\/[^/]+\?wait=true$/.test(call.url));

afterEach(() => {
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
      target: "discord",
      targetChannelId: "123456789012345678",
      targetMessageId: "discord-created",
      status: "active",
    });
    expect(linkFor(sql, "discord", "discord-created")).toEqual(link);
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
});
