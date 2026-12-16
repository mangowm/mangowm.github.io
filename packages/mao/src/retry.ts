export type RetrySleep = (ms: number) => Promise<void>;

export type RetryConfig = {
  /** Total number of attempts, including the first request. */
  attempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  sleep: RetrySleep;
  now: () => number;
};

export type RetryOptions = Partial<RetryConfig>;

const defaultSleep: RetrySleep = async (ms) => {
  if (ms <= 0) return;
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
};

const DEFAULT_RETRY: RetryConfig = {
  attempts: 3,
  baseDelayMs: 300,
  maxDelayMs: 5_000,
  sleep: defaultSleep,
  now: () => Date.now(),
};

let retryConfig: RetryConfig = { ...DEFAULT_RETRY };

export function configureRetry(options: RetryOptions): void {
  retryConfig = normalize({ ...retryConfig, ...options });
}

export function resetRetry(): void {
  retryConfig = { ...DEFAULT_RETRY };
}

function normalize(config: RetryConfig): RetryConfig {
  return {
    attempts: Math.max(
      1,
      Math.floor(Number.isFinite(config.attempts) ? config.attempts : DEFAULT_RETRY.attempts),
    ),
    baseDelayMs: Math.max(
      0,
      Number.isFinite(config.baseDelayMs) ? config.baseDelayMs : DEFAULT_RETRY.baseDelayMs,
    ),
    maxDelayMs: Math.max(
      0,
      Number.isFinite(config.maxDelayMs) ? config.maxDelayMs : DEFAULT_RETRY.maxDelayMs,
    ),
    sleep: config.sleep,
    now: config.now,
  };
}

function resolveRetry(options?: RetryOptions | false): RetryConfig {
  if (options === false) return { ...retryConfig, attempts: 1 };
  if (!options) return retryConfig;
  return normalize({ ...retryConfig, ...options });
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function backoffMs(attempt: number, config: RetryConfig): number {
  return Math.min(config.baseDelayMs * 2 ** attempt, config.maxDelayMs);
}

function parseRetryAfterHeader(value: string, now: number): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);

  const date = Date.parse(trimmed);
  if (Number.isFinite(date)) return Math.max(0, date - now);
  return null;
}

async function retryAfterMsOf(response: Response, now: number): Promise<number | null> {
  const candidates: number[] = [];

  const header = response.headers.get("retry-after");
  if (header) {
    const parsed = parseRetryAfterHeader(header, now);
    if (parsed !== null) candidates.push(parsed);
  }

  if (isRetryableStatus(response.status)) {
    try {
      const body = (await response.clone().json()) as Record<string, unknown> | null;
      const retryAfter = body?.retry_after;
      if (typeof retryAfter === "number" && Number.isFinite(retryAfter) && retryAfter >= 0) {
        candidates.push(Math.round(retryAfter * 1000));
      } else if (typeof retryAfter === "string") {
        const parsed = parseRetryAfterHeader(retryAfter, now);
        if (parsed !== null) candidates.push(parsed);
      }

      const retryAfterMs = body?.retry_after_ms;
      if (typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs) && retryAfterMs >= 0) {
        candidates.push(Math.round(retryAfterMs));
      }
    } catch {
      // Ignore malformed rate-limit responses and fall back to backoff.
    }
  }

  return candidates.length > 0 ? Math.max(...candidates) : null;
}

function isReplayableBody(body: RequestInit["body"]): boolean {
  if (body == null) return true;
  if (typeof body === "object" && "getReader" in body) {
    const reader = (body as { getReader?: unknown }).getReader;
    if (typeof reader === "function") return false;
  }
  return true;
}

/**
 * Fetch with bounded retries for 429, 5xx, and network failures.
 * Other 4xx responses are returned immediately. Non-replayable bodies (streams)
 * are sent only once because a consumed stream cannot be resent.
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  options?: RetryOptions | false,
): Promise<Response> {
  const config = resolveRetry(options);
  const attempts = isReplayableBody(init.body) ? config.attempts : 1;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (error) {
      if (attempt + 1 >= attempts) throw error;
      await config.sleep(backoffMs(attempt, config));
      continue;
    }

    if (!isRetryableStatus(response.status) || attempt + 1 >= attempts) {
      return response;
    }

    const retryAfter = await retryAfterMsOf(response, config.now());
    const delay =
      retryAfter === null
        ? backoffMs(attempt, config)
        : Math.min(Math.max(0, retryAfter), config.maxDelayMs);
    await config.sleep(delay);
  }

  throw new Error("fetch retry attempts exhausted");
}
