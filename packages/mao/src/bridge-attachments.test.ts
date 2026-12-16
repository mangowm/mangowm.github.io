import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  composeMessageContent,
  DISCORD_MAX_ATTACHMENT_BYTES,
  FLUXER_MAX_ATTACHMENT_BYTES,
  MAX_TOTAL_ATTACHMENT_BYTES,
  relayDiscordCreate,
  relayDiscordUpdate,
  relayFluxerCreate,
  relayFluxerUpdate,
  saveLink,
} from "./bridge.ts";
import {
  env,
  memorySql,
  json,
  jsonBody,
  multipartBody,
  stubBridgeFetch,
  sendCalls,
  prepareBridgeTest,
  resetBridgeTest,
} from "./bridge-test-helpers.ts";

beforeEach(prepareBridgeTest);
afterEach(resetBridgeTest);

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
