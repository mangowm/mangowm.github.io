import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { call, fluxerMediaBase, parseDiscovery, resetFluxerDiscovery } from "./fluxer.ts";
import type { RetryOptions } from "./retry.ts";

describe("fluxer discovery", () => {
  it("uses the public API endpoint for third-party clients", () => {
    expect(
      parseDiscovery({
        endpoints: {
          api: "https://web.fluxer.app/api",
          api_public: "https://fluxer.com/api",
          gateway: "wss://gateway.fluxer.com",
          media: "https://fluxerusercontent.com",
        },
      }),
    ).toEqual({
      api: "https://fluxer.com/api",
      gateway: "wss://gateway.fluxer.com",
      media: "https://fluxerusercontent.com",
      webapp: "https://fluxer.com",
    });
  });

  it("falls back to the client API endpoint when api_public is missing", () => {
    expect(
      parseDiscovery({
        endpoints: {
          api: "https://web.fluxer.app/api/",
          gateway: "wss://gateway.fluxer.com/",
        },
      }),
    ).toEqual({
      api: "https://web.fluxer.app/api",
      gateway: "wss://gateway.fluxer.com/",
      media: "https://fluxerusercontent.com",
      webapp: "https://fluxer.com",
    });
  });

  it("rejects a discovery document without required endpoints", () => {
    expect(() => parseDiscovery({ endpoints: { api_public: "https://fluxer.com/api" } })).toThrow(
      "missing endpoints",
    );
  });
});

const fluxerEnv = {
  FLUXER_BOT_TOKEN: "fluxer-token",
  FLUXER_API_URL: "https://fluxer.test/api",
};

type FetchCall = { url: string; init?: RequestInit };

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const discoveryBody = {
  endpoints: {
    api: "https://fluxer.test/api",
    gateway: "wss://fluxer.test/gateway",
    media: "https://fluxer.test/media",
  },
};

function stubFluxerFetch(handler: (call: number) => Response | Promise<Response>): FetchCall[] {
  const apiCalls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      if (url === "https://fluxer.com/.well-known/fluxer") return json(discoveryBody);
      apiCalls.push({ url, init });
      return handler(apiCalls.length);
    }),
  );
  return apiCalls;
}

function retryRecorder(overrides: RetryOptions = {}): {
  waits: number[];
  options: RetryOptions;
} {
  const waits: number[] = [];
  return {
    waits,
    options: {
      attempts: 3,
      baseDelayMs: 100,
      maxDelayMs: 5_000,
      sleep: async (ms) => {
        waits.push(ms);
      },
      ...overrides,
    },
  };
}

afterEach(() => {
  resetFluxerDiscovery();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fluxer media base", () => {
  it("uses the discovered media endpoint", async () => {
    stubFluxerFetch(() => json({ id: "unused" }));
    await expect(fluxerMediaBase({})).resolves.toBe("https://fluxer.test/media");
  });

  it("prefers FLUXER_MEDIA_URL and strips trailing slashes", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("unexpected fetch");
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      fluxerMediaBase({ FLUXER_MEDIA_URL: "https://media.fluxer.test/root/" }),
    ).resolves.toBe("https://media.fluxer.test/root");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falls back to the default media host when discovery fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("discovery down");
      }),
    );

    await expect(fluxerMediaBase({})).resolves.toBe("https://fluxerusercontent.com");
  });
});

describe("fluxer request retries", () => {
  it("retries 429 using JSON retry_after seconds then succeeds", async () => {
    const { waits, options } = retryRecorder();
    const calls = stubFluxerFetch((call) =>
      call === 1 ? json({ retry_after: 1.25 }, 429) : json({ id: "1" }),
    );

    const response = await call(fluxerEnv, "/channels/223456789012345678/messages", {
      retry: options,
    });

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([1_250]);
  });

  it("retries 429 using the Retry-After header seconds", async () => {
    const { waits, options } = retryRecorder();
    const calls = stubFluxerFetch((call) =>
      call === 1
        ? new Response("slow down", { status: 429, headers: { "retry-after": "0.5" } })
        : json({ id: "1" }),
    );

    const response = await call(fluxerEnv, "/channels/223456789012345678/messages", {
      retry: options,
    });

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([500]);
  });

  it("retries 5xx with bounded exponential backoff then succeeds", async () => {
    const { waits, options } = retryRecorder({ maxDelayMs: 150 });
    const calls = stubFluxerFetch((call) => {
      if (call === 1) return new Response("down", { status: 500 });
      if (call === 2) return new Response("down", { status: 502 });
      return json({ id: "2" });
    });

    const response = await call(fluxerEnv, "/channels/223456789012345678/messages", {
      retry: options,
    });

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([100, 150]);
  });

  it("retries network errors then succeeds", async () => {
    const { waits, options } = retryRecorder();
    let calls = 0;
    stubFluxerFetch(() => {
      calls += 1;
      if (calls === 1) throw new Error("offline");
      return json({ id: "3" });
    });

    const response = await call(fluxerEnv, "/channels/223456789012345678/messages", {
      retry: options,
    });

    expect(response.status).toBe(200);
    expect(calls).toBe(2);
    expect(waits).toEqual([100]);
  });

  it("returns the last 5xx response after attempts are exhausted", async () => {
    const { waits, options } = retryRecorder();
    const calls = stubFluxerFetch((call) => new Response(`failure ${call}`, { status: 503 }));

    const response = await call(fluxerEnv, "/channels/223456789012345678/messages", {
      retry: options,
    });

    expect(response.status).toBe(503);
    await expect(response.text()).resolves.toBe("failure 3");
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([100, 200]);
  });

  it("rethrows the last network error after attempts are exhausted", async () => {
    const { waits, options } = retryRecorder();
    let calls = 0;
    stubFluxerFetch(() => {
      calls += 1;
      throw new Error(`offline ${calls}`);
    });

    await expect(
      call(fluxerEnv, "/channels/223456789012345678/messages", { retry: options }),
    ).rejects.toThrow("offline 3");
    expect(calls).toBe(3);
    expect(waits).toEqual([100, 200]);
  });

  it("does not retry 4xx responses other than 429", async () => {
    for (const status of [400, 403, 404]) {
      const { waits, options } = retryRecorder();
      const calls = stubFluxerFetch(() => new Response("no", { status }));

      const response = await call(fluxerEnv, `/channels/223456789012345678/messages?${status}`, {
        retry: options,
      });

      expect(response.status).toBe(status);
      expect(calls).toHaveLength(1);
      expect(waits).toEqual([]);
    }
  });
});
