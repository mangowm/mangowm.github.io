import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  buttonRows,
  editPanel,
  handlePanelComponent,
  panelId,
  parsePanelId,
  postPanel,
  selectRow,
} from "./panel.ts";
import { configureRetry } from "./retry.ts";

configureRetry({ baseDelayMs: 0, maxDelayMs: 0, sleep: async () => {} });

const CHANNEL = "123456789012345678";
const MESSAGE = "987654321098765432";
const env = { DISCORD_BOT_TOKEN: "bot-token" };
const envFluxer = {
  DISCORD_BOT_TOKEN: "bot-token",
  FLUXER_BOT_TOKEN: "fluxer-token",
  FLUXER_API_URL: "https://fluxer.test/api",
};
const FLUXER_DISCOVERY = {
  endpoints: {
    api: "https://fluxer.test/api",
    gateway: "wss://fluxer.test/gateway",
    media: "https://fluxer.test/media",
    webapp: "https://fluxer.test",
  },
};
const EMBEDS = [{ title: "Roles", description: "Choose your roles." }];

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

type FetchInit = RequestInit & { headers: Record<string, string>; body: any };
type FetchCall = { url: string; init: FetchInit };

function stubFetch(handler: (url: string, init: FetchInit) => Response | Promise<Response>) {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: urlOf(input), init: init as FetchInit });
      return handler(urlOf(input), init as FetchInit);
    }),
  );
  return calls;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("panelId", () => {
  it("joins the namespace and parts", () => {
    expect(panelId("rr", "t", "123")).toBe("rr:t:123");
  });
});

describe("parsePanelId", () => {
  it("splits a custom id into a namespace and parts", () => {
    expect(parsePanelId("rr:t:123")).toEqual({ namespace: "rr", parts: ["t", "123"] });
    expect(parsePanelId("rr:t")).toEqual({ namespace: "rr", parts: ["t"] });
  });

  it("rejects values without a namespace or with empty parts", () => {
    expect(parsePanelId(undefined)).toBeNull();
    expect(parsePanelId("rr")).toBeNull();
    expect(parsePanelId(":t")).toBeNull();
    expect(parsePanelId("rr::t")).toBeNull();
  });
});

describe("buttonRows", () => {
  it("splits buttons into rows of five with secondary style by default", () => {
    const buttons = Array.from({ length: 6 }, (_, index) => ({
      label: `Button ${index}`,
      customId: `b:${index}`,
    }));

    const rows = buttonRows(buttons);

    expect(rows).toHaveLength(2);
    expect(rows[0].components).toHaveLength(5);
    expect(rows[1].components).toHaveLength(1);
    expect(rows[0].components[0]).toEqual({
      type: 2,
      style: 2,
      label: "Button 0",
      custom_id: "b:0",
    });
  });

  it("passes through emoji, disabled and style", () => {
    const rows = buttonRows([
      { label: "A", customId: "a", style: 3, emoji: { name: "✅" }, disabled: true },
    ]);

    expect(rows[0].components[0]).toMatchObject({
      style: 3,
      emoji: { name: "✅" },
      disabled: true,
    });
  });

  it("clamps the row size between one and five", () => {
    const buttons = Array.from({ length: 6 }, (_, index) => ({
      label: `${index}`,
      customId: `b:${index}`,
    }));

    expect(buttonRows(buttons, 0)[0].components).toHaveLength(1);
    expect(buttonRows(buttons, 99)[0].components).toHaveLength(5);
  });
});

describe("selectRow", () => {
  it("builds one string select", () => {
    const rows = selectRow({
      customId: "rr:t",
      placeholder: "Pick a role",
      options: [{ label: "Red", value: "123" }],
      maxValues: 3,
    });

    expect(rows).toEqual([
      {
        type: 1,
        components: [
          {
            type: 3,
            custom_id: "rr:t",
            placeholder: "Pick a role",
            min_values: 1,
            max_values: 3,
            options: [{ label: "Red", value: "123" }],
          },
        ],
      },
    ]);
  });
});

describe("postPanel", () => {
  it("posts validated embeds and components", async () => {
    const calls = stubFetch(() => jsonResponse({ id: "999" }));
    const components = buttonRows([{ label: "Red", customId: "rr:t:123" }]);

    const result = await postPanel(env, { channelId: CHANNEL, embeds: EMBEDS, components });

    expect(result.message).toEqual({ id: "999" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://discord.com/api/v10/channels/${CHANNEL}/messages`);
    expect(calls[0].init.method).toBe("POST");
    expect(JSON.parse(calls[0].init.body)).toEqual({
      embeds: EMBEDS,
      components,
      allowed_mentions: { parse: [] },
    });
  });

  it("rejects invalid embeds before calling Discord", async () => {
    const calls = stubFetch(() => jsonResponse({ id: "999" }));
    const result = await postPanel(env, { channelId: CHANNEL, embeds: [] });

    expect(result).toEqual({ error: "embeds must be a non-empty array", status: 400 });
    expect(calls).toHaveLength(0);
  });

  it("reports a Discord failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubFetch(() => new Response("nope", { status: 403 }));

    await expect(postPanel(env, { channelId: CHANNEL, embeds: EMBEDS })).resolves.toEqual({
      error: "could not post the panel",
      status: 502,
    });
  });

  it("reports a network failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );

    await expect(postPanel(env, { channelId: CHANNEL, embeds: EMBEDS })).resolves.toEqual({
      error: "discord unavailable",
      status: 502,
    });
  });

  it("reports a response without a message id", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubFetch(() => jsonResponse({}));

    await expect(postPanel(env, { channelId: CHANNEL, embeds: EMBEDS })).resolves.toEqual({
      error: "could not post the panel",
      status: 502,
    });
  });
});

describe("editPanel", () => {
  it("patches validated embeds and components", async () => {
    const calls = stubFetch(() => jsonResponse({ id: MESSAGE }));
    const components = buttonRows([{ label: "Red", customId: "rr:t:123" }]);

    const result = await editPanel(env, {
      channelId: CHANNEL,
      messageId: MESSAGE,
      embeds: EMBEDS,
      components,
    });

    expect(result.message).toEqual({ id: MESSAGE });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `https://discord.com/api/v10/channels/${CHANNEL}/messages/${MESSAGE}`,
    );
    expect(calls[0].init.method).toBe("PATCH");
    expect(JSON.parse(calls[0].init.body)).toEqual({
      embeds: EMBEDS,
      components,
      allowed_mentions: { parse: [] },
    });
  });

  it("rejects invalid embeds before calling Discord", async () => {
    const calls = stubFetch(() => jsonResponse({ id: MESSAGE }));
    const result = await editPanel(env, {
      channelId: CHANNEL,
      messageId: MESSAGE,
      embeds: [],
    });

    expect(result).toEqual({ error: "embeds must be a non-empty array", status: 400 });
    expect(calls).toHaveLength(0);
  });

  it("reports a Discord failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubFetch(() => new Response("nope", { status: 404 }));

    await expect(
      editPanel(env, { channelId: CHANNEL, messageId: MESSAGE, embeds: EMBEDS }),
    ).resolves.toEqual({ error: "could not edit the panel", status: 502 });
  });
});

describe("Fluxer panels", () => {
  function stubFluxer(messageId = "999") {
    return stubFetch((url) => {
      if (url === "https://fluxer.com/.well-known/fluxer") return jsonResponse(FLUXER_DISCOVERY);
      if (url === `https://fluxer.test/api/channels/${CHANNEL}/messages`) {
        return jsonResponse({ id: messageId });
      }
      if (url === `https://fluxer.test/api/channels/${CHANNEL}/messages/${MESSAGE}`) {
        return jsonResponse({ id: messageId });
      }
      return new Response("not found", { status: 404 });
    });
  }

  it("posts embeds and legend content without components", async () => {
    const calls = stubFluxer();
    const components = buttonRows([{ label: "Red", customId: "rr:t:123" }]);

    const result = await postPanel(envFluxer, {
      platform: "fluxer",
      channelId: CHANNEL,
      embeds: EMBEDS,
      components,
      content: "React with ✅ to get Verify.",
    });

    expect(result.message).toEqual({ id: "999" });
    const post = calls.find((call) => call.url.endsWith(`/channels/${CHANNEL}/messages`))!;
    expect(post.init.method).toBe("POST");
    expect(post.init.headers).toMatchObject({ authorization: "Bot fluxer-token" });
    expect(JSON.parse(post.init.body)).toEqual({
      embeds: EMBEDS,
      content: "React with ✅ to get Verify.",
      allowed_mentions: {},
    });
  });

  it("edits Fluxer messages with content and no components", async () => {
    const calls = stubFluxer(MESSAGE);

    const result = await editPanel(envFluxer, {
      platform: "fluxer",
      channelId: CHANNEL,
      messageId: MESSAGE,
      embeds: EMBEDS,
      content: "React to get a role:\n✅ — Verify",
    });

    expect(result.message).toEqual({ id: MESSAGE });
    const patch = calls.find((call) =>
      call.url.endsWith(`/channels/${CHANNEL}/messages/${MESSAGE}`),
    )!;
    expect(patch.init.method).toBe("PATCH");
    expect(JSON.parse(patch.init.body)).toEqual({
      embeds: EMBEDS,
      content: "React to get a role:\n✅ — Verify",
      allowed_mentions: {},
    });
  });

  it("reports platform-specific outage text", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );

    await expect(
      postPanel(envFluxer, { platform: "fluxer", channelId: CHANNEL, embeds: EMBEDS }),
    ).resolves.toEqual({ error: "fluxer unavailable", status: 502 });
  });
});

describe("handlePanelComponent", () => {
  it("dispatches to the handler registered for the namespace", async () => {
    const seen: { interaction: unknown; receivedEnv: unknown; parts: string[] }[] = [];
    const response = await handlePanelComponent({ data: { custom_id: "rr:t:123" } }, env, {
      rr: async (interaction, receivedEnv, parts) => {
        seen.push({ interaction, receivedEnv, parts });
        return new Response("ok");
      },
    });

    expect(await response.text()).toBe("ok");
    expect(seen).toHaveLength(1);
    expect(seen[0].parts).toEqual(["t", "123"]);
    expect(seen[0].receivedEnv).toBe(env);
  });

  it("rejects unknown namespaces", async () => {
    const response = await handlePanelComponent({ data: { custom_id: "other:t" } }, env, {});
    const body = (await response.json()) as { data: { content: string } };

    expect(body.data.content).toBe("This panel is out of date. Ask an admin to repost it.");
  });

  it("rejects malformed custom ids", async () => {
    const response = await handlePanelComponent({ data: { custom_id: "unknown" } }, env, {});
    const body = (await response.json()) as { data: { content: string } };

    expect(body.data.content).toBe("This panel is out of date. Ask an admin to repost it.");
  });

  it("turns handler errors into an ephemeral reply", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await handlePanelComponent({ data: { custom_id: "rr:t" } }, env, {
      rr: async () => {
        throw new Error("boom");
      },
    });
    const body = (await response.json()) as { data: { content: string } };

    expect(body.data.content).toBe("Something went wrong. Try again.");
  });
});
