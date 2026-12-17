import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { welcomeMember, welcomeProps } from "./welcome.ts";

const member = {
  nick: "Atheeq",
  user: { id: "4194304", username: "atheeq", global_name: "Atheeq" },
};

const discovery = {
  endpoints: {
    api: "https://fluxer.test/api",
    gateway: "wss://fluxer.test/gateway",
    media: "https://fluxer.test/media",
    webapp: "https://fluxer.test",
  },
};

const env = {
  DISCORD_BOT_TOKEN: "discord-token",
  FLUXER_BOT_TOKEN: "fluxer-token",
  FLUXER_API_URL: "https://fluxer.test/api",
  FLUXER_MEDIA_URL: "https://media.fluxer.test",
  WELCOME_CHANNEL_ID: "123456789012345678",
  FLUXER_WELCOME_CHANNEL_ID: "1234567890",
};

type FetchCall = { url: string; init?: RequestInit };

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function stubFetch(): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      calls.push({ url, init });
      if (url === "https://fluxer.com/.well-known/fluxer") {
        return new Response(JSON.stringify(discovery), { status: 200 });
      }
      if (url.includes("/channels/")) {
        return new Response(JSON.stringify({ id: "posted" }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("welcome cards", () => {
  it("uses the platform avatar in welcome props", () => {
    expect(welcomeProps(member).avatar).toBe("https://cdn.discordapp.com/embed/avatars/1.png");
    expect(
      welcomeProps(member, { platform: "fluxer", mediaBase: "https://media.fluxer.test" }).avatar,
    ).toBe("https://media.fluxer.test/embed/avatars/1.png");
  });

  it("does not fall back to the Discord welcome channel on Fluxer", async () => {
    const calls = stubFetch();
    await expect(
      welcomeMember(member, { ...env, FLUXER_WELCOME_CHANNEL_ID: undefined }, "fluxer"),
    ).resolves.toBe("no-channel");
    expect(calls).toHaveLength(0);
  });

  it("posts Fluxer welcomes to the Fluxer channel", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const calls = stubFetch();
    await expect(welcomeMember(member, env, "fluxer")).resolves.toBe("posted");

    expect(calls.some((call) => call.url.startsWith("https://discord.com/api/v10/channels/"))).toBe(
      false,
    );
    expect(
      calls.some(
        (call) =>
          call.url === "https://fluxer.test/api/channels/1234567890/messages" &&
          call.init?.method === "POST",
      ),
    ).toBe(true);
  });

  it("keeps Discord welcomes on the Discord endpoint by default", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const calls = stubFetch();
    await expect(welcomeMember(member, env)).resolves.toBe("posted");

    expect(
      calls.some(
        (call) => call.url === "https://discord.com/api/v10/channels/123456789012345678/messages",
      ),
    ).toBe(true);
    expect(calls.some((call) => call.url.startsWith("https://fluxer.test/api/channels/"))).toBe(
      false,
    );
  });
});
