import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  deleteLink,
  linkFor,
  relayDiscordCreate,
  relayDiscordUpdate,
  relayFluxerCreate,
  relayFluxerUpdate,
  reserveLink,
  saveLink,
} from "./bridge.ts";
import {
  env,
  memorySql,
  json,
  jsonBody,
  stubBridgeFetch,
  sendCalls,
  prepareBridgeTest,
  resetBridgeTest,
} from "./bridge-test-helpers.ts";

beforeEach(prepareBridgeTest);
afterEach(resetBridgeTest);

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

  it("sends bridged Fluxer replies through the bot and quotes unbridged ones", async () => {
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

    const botPosts = calls.filter(
      (call) =>
        call.url === "https://discord.com/api/v10/channels/123456789012345678/messages" &&
        call.init?.method === "POST",
    );
    expect(botPosts).toHaveLength(2);
    expect(jsonBody(botPosts[0].init).message_reference).toEqual({ message_id: "7702" });
    expect(jsonBody(botPosts[0].init).allowed_mentions).toEqual({
      parse: [],
      replied_user: true,
    });
    expect(jsonBody(botPosts[0].init).embeds).toEqual([
      { author: { name: "bob" }, color: 0x5865f2, description: "answer 7703" },
    ]);
    expect(jsonBody(botPosts[1].init).message_reference).toEqual({ message_id: "7801" });
    expect(linkFor(sql, "fluxer", "7703")).toMatchObject({
      targetMessageId: "discord-bot-created-1",
      webhook: null,
    });
    expect(linkFor(sql, "fluxer", "7705")).toMatchObject({
      targetMessageId: "discord-bot-created-2",
      webhook: null,
    });

    const sends = sendCalls(calls);
    expect(sends).toHaveLength(1);
    expect(jsonBody(sends[0].init).allowed_mentions).toEqual({ parse: [] });
    expect(jsonBody(sends[0].init).content).toContain("-# Unbridged message");
  });

  it("falls back to the webhook quote when Discord rejects the bot reply", async () => {
    const { sql } = memorySql();
    saveLink(sql, "fluxer", "7901", "discord", "123456789012345678", "7902", {
      id: "discord-hook",
      token: "discord-secret",
    });
    const calls = stubBridgeFetch({
      discordBotSend: () => json({ code: "UNKNOWN_MESSAGE", message: "Unknown Message" }, 400),
      fluxerMessage: (_channelId, messageId) =>
        messageId === "7903"
          ? json({
              id: "7903",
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
          id: "7904",
          channel_id: "223456789012345678",
          content: "my answer",
          author: { username: "bob" },
          message_reference: { message_id: "7903" },
        },
        env,
        sql,
      ),
    ).resolves.toBe("relayed");

    const sends = sendCalls(calls);
    expect(sends).toHaveLength(1);
    const body = jsonBody(sends[0].init);
    expect(body.message_reference).toBeUndefined();
    expect(body.content).toContain("Replying to carol:");
    expect(body.content).toContain("my answer");
    expect(linkFor(sql, "fluxer", "7904")).toMatchObject({
      status: "active",
      webhook: { id: "discord-hook", token: "discord-secret" },
    });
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
