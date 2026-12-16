import { describe, expect, it } from "vite-plus/test";
import { responseRetryAfterMs } from "./retry.ts";

function json(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("response retry-after parsing", () => {
  it("reads seconds and HTTP dates from the header", async () => {
    const now = 1_700_000_000_000;
    await expect(
      responseRetryAfterMs(
        new Response(null, { status: 429, headers: { "retry-after": "3" } }),
        now,
      ),
    ).resolves.toBe(3_000);
    await expect(
      responseRetryAfterMs(
        new Response(null, {
          status: 429,
          headers: { "retry-after": new Date(now + 4_000).toUTCString() },
        }),
        now,
      ),
    ).resolves.toBe(4_000);
  });

  it("uses the largest numeric value from the body", async () => {
    const response = json({ retry_after: 2, retry_after_ms: 2_500 }, 429, { "retry-after": "1" });
    await expect(responseRetryAfterMs(response, 0)).resolves.toBe(2_500);

    const stringSeconds = json({ retry_after: "1.5" }, 429);
    await expect(responseRetryAfterMs(stringSeconds, 0)).resolves.toBe(1_500);
  });

  it("ignores malformed or non-retryable responses", async () => {
    await expect(
      responseRetryAfterMs(new Response("{not json", { status: 429 }), 0),
    ).resolves.toBeNull();
    await expect(responseRetryAfterMs(json({ retry_after: 5 }, 400), 0)).resolves.toBeNull();
    await expect(responseRetryAfterMs(new Response(null, { status: 503 }), 0)).resolves.toBeNull();
  });
});
