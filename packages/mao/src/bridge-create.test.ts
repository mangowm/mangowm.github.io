import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  cursorFor,
  linkFor,
  relayDiscordCreate,
  relayDiscordDelete,
  relayDiscordUpdate,
  relayFluxerCreate,
  reserveLink,
  saveLink,
  type Link,
} from "./bridge.ts";
import {
  env,
  memorySql,
  json,
  urlOf,
  fluxerDiscovery,
  jsonBody,
  stubBridgeFetch,
  sendCalls,
  type FetchCall,
  prepareBridgeTest,
  resetBridgeTest,
} from "./bridge-test-helpers.ts";

beforeEach(prepareBridgeTest);
afterEach(resetBridgeTest);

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
