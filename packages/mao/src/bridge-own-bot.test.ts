import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  catchUpBridgeDetailed,
  cursorFor,
  ensureBridge,
  linkFor,
  recordCursor,
  relayDiscordCreate,
  relayFluxerCreate,
} from "./bridge.ts";
import {
  env,
  json,
  memorySql,
  urlOf,
  stubBridgeFetch,
  sendCalls,
  jsonBody,
  prepareBridgeTest,
  resetBridgeTest,
} from "./bridge-test-helpers.ts";

beforeEach(prepareBridgeTest);
afterEach(resetBridgeTest);

function setOwnBot(sql: SqlStorage, platform: "discord" | "fluxer", id: string): void {
  ensureBridge(sql);
  sql.exec(
    `INSERT INTO bridge_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    `bot_user_id:${platform}`,
    id,
  );
}

describe("bridge own-bot echo suppression", () => {
  it("ignores Discord messages authored by the Discord bot and records the cursor", async () => {
    const { sql } = memorySql();
    setOwnBot(sql, "discord", "9001");
    const calls = stubBridgeFetch();

    await expect(
      relayDiscordCreate(
        {
          id: "500",
          channel_id: "123456789012345678",
          content: "own echo",
          author: { id: "9001", username: "Mao", bot: true },
        },
        env,
        sql,
      ),
    ).resolves.toBe("ignored");

    expect(linkFor(sql, "discord", "500")).toBeNull();
    expect(cursorFor(sql, "discord", "123456789012345678")).toBe("500");
    expect(sendCalls(calls)).toHaveLength(0);
  });

  it("ignores Fluxer messages authored by the Fluxer bot and records the cursor", async () => {
    const { sql } = memorySql();
    setOwnBot(sql, "fluxer", "9002");
    const calls = stubBridgeFetch();

    await expect(
      relayFluxerCreate(
        {
          id: "501",
          channel_id: "223456789012345678",
          content: "own echo",
          author: { id: "9002", username: "Mao", bot: true },
        },
        env,
        sql,
      ),
    ).resolves.toBe("ignored");

    expect(linkFor(sql, "fluxer", "501")).toBeNull();
    expect(cursorFor(sql, "fluxer", "223456789012345678")).toBe("501");
    expect(sendCalls(calls)).toHaveLength(0);
  });

  it("still relays foreign bots", async () => {
    const { sql } = memorySql();
    setOwnBot(sql, "discord", "9001");
    const calls = stubBridgeFetch();

    await expect(
      relayDiscordCreate(
        {
          id: "502",
          channel_id: "123456789012345678",
          content: "foreign bot",
          author: { id: "9", username: "OtherBot", bot: true },
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    expect(cursorFor(sql, "discord", "123456789012345678")).toBe("502");
    expect(sendCalls(calls)).toHaveLength(1);
  });

  it("skips own-bot echoes during catch-up and advances the cursor", async () => {
    const { sql } = memorySql();
    setOwnBot(sql, "discord", "9001");
    recordCursor(sql, "discord", "123456789012345678", "100");

    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = urlOf(input);
        calls.push({ url, init });
        if (url === "https://fluxer.com/.well-known/fluxer") {
          return json({
            endpoints: {
              api: "https://fluxer.test/api",
              gateway: "wss://fluxer.test/gateway",
              media: "https://fluxer.test/media",
              webapp: "https://fluxer.test",
            },
          });
        }
        if (url === "https://discord.com/api/v10/channels/123456789012345678") {
          return json({ id: "123456789012345678", type: 0, available_tags: [], flags: 0 });
        }
        if (url.startsWith("https://discord.com/api/v10/channels/123456789012345678/messages")) {
          return json([
            {
              id: "200",
              channel_id: "123456789012345678",
              content: "own echo",
              author: { id: "9001", username: "Mao", bot: true },
            },
          ]);
        }
        if (url.startsWith("https://fluxer.test/api/webhooks/")) {
          return json({ id: "should-not-happen" });
        }
        throw new Error(`unexpected fetch ${url}`);
      }),
    );

    const catchUpEnv = {
      ...env,
      BRIDGE_CHANNELS: JSON.stringify([
        { discord: "123456789012345678", fluxer: "223456789012345678" },
      ]),
    };

    await expect(
      catchUpBridgeDetailed("discord", catchUpEnv, sql, { now: 10_000, force: true }),
    ).resolves.toEqual({ relayed: 0, pending: false, nextAttemptAt: null, retryAfterMs: null });
    expect(cursorFor(sql, "discord", "123456789012345678")).toBe("200");
    expect(linkFor(sql, "discord", "200")).toBeNull();
    expect(calls.some((call) => call.url.startsWith("https://fluxer.test/api/webhooks/"))).toBe(
      false,
    );
    const list = calls.find((call) => call.url.includes("/messages?"));
    expect(list).toBeTruthy();
    expect(jsonBody(list!.init)).toEqual({});
  });
});
