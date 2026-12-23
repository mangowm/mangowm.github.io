import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  linkFor,
  linksForGroup,
  relayDiscordDelete,
  relayDiscordUpdate,
  relayFluxerDelete,
  relayFluxerUpdate,
  saveLink,
} from "./bridge.ts";
import {
  env,
  memorySql,
  json,
  jsonBody,
  stubBridgeFetch,
  prepareBridgeTest,
  resetBridgeTest,
} from "./bridge-test-helpers.ts";

beforeEach(prepareBridgeTest);
afterEach(resetBridgeTest);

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

  it("edits a bot-sent Discord reply through the channel message endpoint", async () => {
    const { sql } = memorySql();
    saveLink(sql, "fluxer", "8401", "discord", "123456789012345678", "8402");
    const calls = stubBridgeFetch();

    await expect(
      relayFluxerUpdate(
        {
          id: "8401",
          channel_id: "223456789012345678",
          content: "edited reply",
          author: { username: "bob" },
          message_reference: { message_id: "unknown" },
        },
        env,
        sql,
      ),
    ).resolves.toBe("edited");

    const patch = calls.find(
      (call) =>
        call.init?.method === "PATCH" &&
        call.url === "https://discord.com/api/v10/channels/123456789012345678/messages/8402",
    );
    expect(patch).toBeTruthy();
    expect(jsonBody(patch?.init)).toEqual({
      embeds: [{ author: { name: "bob" }, color: 0x5865f2, description: "edited reply" }],
      allowed_mentions: { parse: [] },
    });
    expect(calls.some((call) => call.url.includes("/webhooks/"))).toBe(false);
  });

  it("uploads attachments when editing a bot-sent Discord reply", async () => {
    const { sql } = memorySql();
    saveLink(sql, "fluxer", "8501", "discord", "123456789012345678", "8502");
    const calls = stubBridgeFetch({
      customFetch: (url) =>
        url === "https://cdn.example/photo.png"
          ? new Response(new Uint8Array([1, 2, 3, 4]), {
              headers: { "content-length": "4" },
            })
          : undefined,
    });

    await expect(
      relayFluxerUpdate(
        {
          id: "8501",
          channel_id: "223456789012345678",
          content: "with file",
          author: { username: "bob" },
          attachments: [
            {
              url: "https://cdn.example/photo.png",
              filename: "photo.png",
              content_type: "image/png",
              size: 4,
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
        call.url === "https://discord.com/api/v10/channels/123456789012345678/messages/8502",
    );
    expect(patch?.init?.body).toBeInstanceOf(FormData);
    const body = patch?.init?.body as FormData;
    const payload = JSON.parse(body.get("payload_json") as string) as Record<string, unknown>;
    expect(payload.embeds).toEqual([
      { author: { name: "bob" }, color: 0x5865f2, description: "with file" },
    ]);
    expect(payload.attachments).toEqual([{ id: 0, filename: "photo.png" }]);
    expect((body.get("files[0]") as File).name).toBe("photo.png");
  });

  it("drops the link when a bot-sent Discord copy no longer exists", async () => {
    const { sql } = memorySql();
    saveLink(sql, "fluxer", "8601", "discord", "123456789012345678", "8602");
    stubBridgeFetch({
      discordBotEdit: () => json({ code: "UNKNOWN_MESSAGE", message: "Unknown Message" }, 404),
    });

    await expect(
      relayFluxerUpdate(
        {
          id: "8601",
          channel_id: "223456789012345678",
          content: "gone",
          author: { username: "bob" },
        },
        env,
        sql,
      ),
    ).resolves.toBe("missing");
    expect(linkFor(sql, "fluxer", "8601")).toBeNull();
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

  it("restores the unbridged reply fallback when editing a Discord source message", async () => {
    const { sql } = memorySql();
    const calls = stubBridgeFetch();
    saveLink(sql, "discord", "3901", "fluxer", "223456789012345678", "3902", {
      id: "fluxer-hook",
      token: "fluxer-secret",
    });
    saveLink(sql, "discord", "3903", "fluxer", "223456789012345678", "3904");

    await expect(
      relayDiscordUpdate(
        {
          id: "3901",
          channel_id: "123456789012345678",
          content: "edited reply",
          message_reference: { message_id: "unknown" },
        },
        env,
        sql,
      ),
    ).resolves.toBe("edited");

    const firstPatch = calls.find(
      (call) =>
        call.init?.method === "PATCH" &&
        call.url === "https://fluxer.test/api/webhooks/fluxer-hook/fluxer-secret/messages/3902",
    );
    expect(jsonBody(firstPatch?.init).content).toBe("-# Unbridged message\nedited reply");

    await expect(
      relayDiscordUpdate(
        {
          id: "3901",
          channel_id: "123456789012345678",
          content: "edited linked reply",
          message_reference: { message_id: "3903" },
        },
        env,
        sql,
      ),
    ).resolves.toBe("edited");

    const patches = calls.filter(
      (call) =>
        call.init?.method === "PATCH" &&
        call.url === "https://fluxer.test/api/webhooks/fluxer-hook/fluxer-secret/messages/3902",
    );
    expect(jsonBody(patches.at(-1)?.init).content).toBe("edited linked reply");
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
