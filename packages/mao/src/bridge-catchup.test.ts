import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  catchUpBridge,
  catchUpBridgeDetailed,
  CATCHUP_CONTINUATION_DELAY_MS,
  cursorFor,
  linkFor,
  pendingBridgeCatchUp,
  recordCursor,
  type BridgeEnv,
} from "./bridge.ts";
import {
  memorySql,
  json,
  urlOf,
  fluxerDiscovery,
  jsonBody,
  type FetchCall,
  prepareBridgeTest,
  resetBridgeTest,
} from "./bridge-test-helpers.ts";
import { configureRetry } from "./retry.ts";

beforeEach(prepareBridgeTest);
afterEach(resetBridgeTest);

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
  peerList?: (channelId: string, query: URLSearchParams) => Response;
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

      if (url === `https://discord.com/api/v10/channels/${catchUpChannel}`) {
        return json({ id: catchUpChannel, type: 0, available_tags: [], flags: 0 });
      }

      const list =
        /^https:\/\/discord\.com\/api\/v10\/channels\/([^/]+)\/messages(?:\?(.*))?$/.exec(url);
      if (list) {
        return options.list(list[1], new URLSearchParams(list[2] ?? ""));
      }

      const peerList = /^https:\/\/fluxer\.test\/api\/channels\/([^/]+)\/messages(?:\?(.*))?$/.exec(
        url,
      );
      if (peerList && options.peerList) {
        return options.peerList(peerList[1], new URLSearchParams(peerList[2] ?? ""));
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

    const first = await catchUpBridgeDetailed("discord", catchUpEnv, sql, {
      now: 10_000,
      force: true,
    });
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

    const first = await catchUpBridgeDetailed("discord", catchUpEnv, sql, {
      now: 500_000,
      force: true,
    });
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

    const result = await catchUpBridgeDetailed("discord", catchUpEnv, sql, {
      now: 700_000,
      force: true,
    });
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

  it("resyncs instead of replaying when the peer also has a gap", async () => {
    const { sql } = memorySql();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const messages = [catchUpMessage("4001"), catchUpMessage("4002")];
    recordCursor(sql, "discord", catchUpChannel, "4000");
    recordCursor(sql, "fluxer", "223456789012345678", "5000");
    stubDiscordCatchUpFetch({
      list: (_channelId, query) => pagedListResponse(messages, query),
      peerList: () =>
        json([
          {
            id: "5002",
            channel_id: "223456789012345678",
            content: "peer message",
            author: { username: "bob" },
          },
        ]),
    });

    const result = await catchUpBridgeDetailed("discord", catchUpEnv, sql, {
      now: 100_000,
      force: true,
    });
    expect(result.relayed).toBe(0);
    expect(cursorFor(sql, "discord", catchUpChannel)).toBe("4002");
    expect(cursorFor(sql, "fluxer", "223456789012345678")).toBe("5002");
    expect(pendingBridgeCatchUp("discord", sql)).toEqual([]);
  });

  it("skips idle channels when not forcing a full sweep", async () => {
    const { sql } = memorySql();
    recordCursor(sql, "discord", catchUpChannel, "1000");
    const calls = stubDiscordCatchUpFetch({
      list: () => {
        throw new Error("must not list an idle channel");
      },
    });

    const result = await catchUpBridgeDetailed("discord", catchUpEnv, sql, { now: 10_000 });
    expect(result).toEqual({
      relayed: 0,
      pending: false,
      nextAttemptAt: null,
      retryAfterMs: null,
    });
    expect(calls).toEqual([]);
  });

  it("persists continuation after paging and resumes from the advanced cursor", async () => {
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
      force: true,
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

    const failure = await catchUpBridgeDetailed("discord", catchUpEnv, sql, {
      now: 800_000,
      force: true,
    });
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
      const result = await catchUpBridgeDetailed("discord", catchUpEnv, sql, {
        now,
        force: attempt === 1,
      });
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
