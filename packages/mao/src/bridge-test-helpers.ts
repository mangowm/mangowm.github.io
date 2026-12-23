import { DatabaseSync } from "node:sqlite";
import { vi } from "vite-plus/test";
import type { BridgeEnv } from "./bridge.ts";
import { resetFluxerDiscovery } from "./fluxer.ts";
import { resetThreadMirrorState } from "./bridge/threads.ts";
import { configureRetry, resetRetry } from "./retry.ts";

export type FetchCall = { url: string; init?: RequestInit };

export const env = {
  DISCORD_BOT_TOKEN: "discord-token",
  FLUXER_BOT_TOKEN: "fluxer-token",
  BRIDGE_CHANNELS: JSON.stringify([
    { discord: "123456789012345678", fluxer: "223456789012345678" },
    { discord: "323456789012345678", fluxer: "423456789012345678" },
  ]),
} satisfies BridgeEnv;

export function memorySql(): { sql: SqlStorage; db: DatabaseSync } {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query: string, ...bindings: unknown[]) {
      const rows = db
        .prepare(query)
        .all(...(bindings as (string | number | null | bigint | Uint8Array)[]));
      return {
        toArray: () => rows as Record<string, string | number | null>[],
        rowsRead: rows.length,
        rowsWritten: 0,
      };
    },
  } as unknown as SqlStorage;

  return { sql, db };
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

export const fluxerDiscovery = {
  endpoints: {
    api: "https://fluxer.test/api",
    gateway: "wss://fluxer.test/gateway",
    media: "https://fluxer.test/media",
  },
};

export function jsonBody(init?: RequestInit): Record<string, unknown> {
  if (typeof init?.body !== "string") return {};
  return JSON.parse(init.body) as Record<string, unknown>;
}

export function multipartBody(init?: RequestInit): {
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

export function stubBridgeFetch(
  options: {
    failFluxerSend?: boolean;
    failDiscordSend?: boolean;
    fluxerSend?: (body: Record<string, unknown>, attempt: number) => Response | undefined;
    discordSend?: (body: Record<string, unknown>, attempt: number) => Response | undefined;
    discordBotSend?: (body: Record<string, unknown>, attempt: number) => Response | undefined;
    discordBotEdit?: (body: Record<string, unknown>) => Response | undefined;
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
  let discordSendAttempts = 0;
  let discordBotSendAttempts = 0;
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
        discordSendAttempts += 1;
        const custom = options.discordSend?.(jsonBody(init), discordSendAttempts);
        if (custom) return custom;
        return json({ id: "discord-created" });
      }
      if (
        /^https:\/\/discord\.com\/api\/v10\/channels\/[^/]+\/messages$/.test(url) &&
        init?.method === "POST"
      ) {
        discordBotSendAttempts += 1;
        const body = init.body instanceof FormData ? multipartBody(init).payload : jsonBody(init);
        const custom = options.discordBotSend?.(body, discordBotSendAttempts);
        if (custom) return custom;
        return json({ id: `discord-bot-created-${discordBotSendAttempts}` });
      }
      if (
        /^https:\/\/discord\.com\/api\/v10\/channels\/[^/]+\/messages\/[^/]+$/.test(url) &&
        init?.method === "PATCH"
      ) {
        const body = init.body instanceof FormData ? multipartBody(init).payload : jsonBody(init);
        const custom = options.discordBotEdit?.(body);
        if (custom) return custom;
        return json({ id: "discord-bot-edited" });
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

export const sendCalls = (calls: FetchCall[]) =>
  calls.filter((call) => /\/webhooks\/[^/]+\/[^/]+\?(?:[^#]*&)?wait=true(?:&|$)/.test(call.url));

export function prepareBridgeTest(): void {
  configureRetry({ attempts: 3, baseDelayMs: 0, maxDelayMs: 0, sleep: async () => {} });
}

export function resetBridgeTest(): void {
  resetRetry();
  resetFluxerDiscovery();
  resetThreadMirrorState();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
}
