import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { call } from "./discord.ts";
import type { RetryOptions } from "./retry.ts";

const env = { DISCORD_BOT_TOKEN: "discord-token" };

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

function stubFetch(
  handler: (
    url: string,
    init: RequestInit | undefined,
    call: number,
  ) => Response | Promise<Response>,
): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: urlOf(input), init });
      return handler(urlOf(input), init, calls.length);
    }),
  );
  return calls;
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

const messagePath = "/channels/123456789012345678/messages";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("discord request retries", () => {
  it("retries 429 using the Retry-After header seconds then succeeds", async () => {
    const { waits, options } = retryRecorder();
    const calls = stubFetch((_url, _init, call) =>
      call === 1
        ? new Response("slow down", { status: 429, headers: { "retry-after": "2" } })
        : json({ id: "1" }),
    );

    const response = await call(env, messagePath, {
      method: "POST",
      body: JSON.stringify({ content: "hi" }),
      retry: options,
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ id: "1" });
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([2_000]);
  });

  it("retries 429 using an HTTP-date Retry-After header", async () => {
    const now = 1_700_000_000_000;
    const { waits, options } = retryRecorder({ now: () => now });
    const calls = stubFetch((_url, _init, call) =>
      call === 1
        ? new Response("slow down", {
            status: 429,
            headers: { "retry-after": new Date(now + 3_000).toUTCString() },
          })
        : json({ id: "1" }),
    );

    const response = await call(env, messagePath, { retry: options });

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([3_000]);
  });

  it("retries 429 using JSON retry_after seconds and preserves the final body", async () => {
    const { waits, options } = retryRecorder();
    const calls = stubFetch((_url, _init, call) =>
      call === 1 ? json({ retry_after: 1.5, message: "rate limited" }, 429) : json({ id: "2" }),
    );

    const response = await call(env, messagePath, { retry: options });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ id: "2" });
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([1_500]);
  });

  it("caps Retry-After waits at maxDelayMs", async () => {
    const { waits, options } = retryRecorder({ maxDelayMs: 1_000 });
    stubFetch((_url, _init, call) =>
      call === 1
        ? new Response("slow down", { status: 429, headers: { "retry-after": "30" } })
        : json({ id: "1" }),
    );

    await call(env, messagePath, { retry: options });
    expect(waits).toEqual([1_000]);
  });

  it("retries 5xx with capped exponential backoff then succeeds", async () => {
    const { waits, options } = retryRecorder({ maxDelayMs: 150 });
    const calls = stubFetch((_url, _init, call) => {
      if (call === 1) return new Response("down", { status: 500 });
      if (call === 2) return new Response("down", { status: 503 });
      return json({ id: "3" });
    });

    const response = await call(env, messagePath, { retry: options });

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([100, 150]);
  });

  it("honors Retry-After on a 5xx response", async () => {
    const { waits, options } = retryRecorder();
    stubFetch((_url, _init, call) =>
      call === 1
        ? new Response("unavailable", { status: 503, headers: { "retry-after": "1" } })
        : json({ id: "1" }),
    );

    await call(env, messagePath, { retry: options });
    expect(waits).toEqual([1_000]);
  });

  it("retries network errors with backoff then succeeds", async () => {
    const { waits, options } = retryRecorder();
    let calls = 0;
    stubFetch(() => {
      calls += 1;
      if (calls === 1) throw new Error("offline 1");
      if (calls === 2) throw new Error("offline 2");
      return json({ id: "4" });
    });

    const response = await call(env, messagePath, { retry: options });

    expect(response.status).toBe(200);
    expect(calls).toBe(3);
    expect(waits).toEqual([100, 200]);
  });

  it("returns the last 5xx response after attempts are exhausted", async () => {
    const { waits, options } = retryRecorder();
    const calls = stubFetch(
      (_url, _init, call) => new Response(`failure ${call}`, { status: call === 3 ? 503 : 500 }),
    );

    const response = await call(env, messagePath, { retry: options });

    expect(response.status).toBe(503);
    await expect(response.text()).resolves.toBe("failure 3");
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([100, 200]);
  });

  it("rethrows the last network error after attempts are exhausted", async () => {
    const { waits, options } = retryRecorder();
    let calls = 0;
    stubFetch(() => {
      calls += 1;
      throw new Error(`offline ${calls}`);
    });

    await expect(call(env, messagePath, { retry: options })).rejects.toThrow("offline 3");
    expect(calls).toBe(3);
    expect(waits).toEqual([100, 200]);
  });

  it("does not retry 4xx responses other than 429", async () => {
    for (const status of [400, 403, 404]) {
      const { waits, options } = retryRecorder();
      const calls = stubFetch(() => new Response("no", { status }));

      const response = await call(env, `${messagePath}?status=${status}`, { retry: options });

      expect(response.status).toBe(status);
      expect(calls).toHaveLength(1);
      expect(waits).toEqual([]);
    }
  });

  it("only logs the final failed response and respects quiet", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { options } = retryRecorder();
    let calls = 0;
    stubFetch(() => {
      calls += 1;
      return calls === 1 ? new Response("down", { status: 500 }) : json({ id: "5" });
    });

    await call(env, messagePath, { retry: options });
    expect(errors).not.toHaveBeenCalled();

    stubFetch(() => new Response("down", { status: 500 }));
    await call(env, messagePath, { retry: { ...options, sleep: async () => {} } });
    expect(errors).toHaveBeenCalledTimes(1);

    errors.mockClear();
    stubFetch(() => new Response("down", { status: 500 }));
    await call(env, messagePath, { quiet: true, retry: { ...options, sleep: async () => {} } });
    expect(errors).not.toHaveBeenCalled();
  });

  it("replays FormData bodies across retries", async () => {
    const { waits, options } = retryRecorder();
    const seenPayloads: string[] = [];
    const calls = stubFetch(async (_url, init, call) => {
      const body = init?.body;
      expect(body).toBeInstanceOf(FormData);
      const payload = (body as FormData).get("payload_json");
      expect(typeof payload).toBe("string");
      seenPayloads.push(payload as string);
      return call === 1 ? new Response("down", { status: 500 }) : json({ id: "7" });
    });
    const form = new FormData();
    form.set("payload_json", "retry");

    const response = await call(env, messagePath, {
      method: "POST",
      body: form,
      retry: options,
    });

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(seenPayloads).toEqual(["retry", "retry"]);
    expect(waits).toEqual([100]);
  });

  it("does not retry non-replayable stream bodies", async () => {
    const { waits, options } = retryRecorder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1]));
        controller.close();
      },
    });
    const calls = stubFetch(() => new Response("down", { status: 500 }));

    const response = await call(env, messagePath, { method: "POST", body, retry: options });

    expect(response.status).toBe(500);
    expect(calls).toHaveLength(1);
    expect(waits).toEqual([]);
  });
});
