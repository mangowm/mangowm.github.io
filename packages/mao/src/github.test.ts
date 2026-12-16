import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { handle } from "./app.ts";
import { configureRetry } from "./retry.ts";

configureRetry({ baseDelayMs: 0, maxDelayMs: 0, sleep: async () => {} });

const SECRET = "github-secret";
const CHANNEL = "123456789012345678";
const ROUTED = "223456789012345678";

const env = {
  DISCORD_BOT_TOKEN: "bot-token",
  GITHUB_WEBHOOK_SECRET: SECRET,
  GITHUB_ORG: "mangowm",
  GITHUB_CHANNEL_ID: CHANNEL,
};

const deps = {
  getGateway: () => ({
    start: async () => ({}),
    state: async () => ({}),
    importLevels: async () => 0,
    exportLevels: async () => [],
  }),
};

const sender = {
  login: "DreamMaoMao",
  avatar_url: "https://avatars.githubusercontent.com/u/1",
};

const repo = {
  full_name: "mangowm/mango",
  name: "mango",
  private: false,
  html_url: "https://github.com/mangowm/mango",
  owner: { login: "mangowm", avatar_url: "https://avatars.githubusercontent.com/u/2" },
  pushed_at: "2026-11-23T10:07:34Z",
};

const base = () => ({ repository: repo, sender });

type WebhookOptions = { contentType?: string; signature?: string; secret?: string };
type FetchInit = RequestInit & { headers: Record<string, string>; body: any };
type FetchCall = { url: string; init: FetchInit };
type TestEmbed = {
  title: string;
  description?: string;
  url?: string;
  color?: number;
  author?: { name: string; icon_url?: string; url?: string };
  footer?: { text: string };
  fields: { name: string; value: string }[];
};
type TestBody = {
  embeds: TestEmbed[];
  allowed_mentions?: { parse: never[] };
  flags?: number;
};

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

const signature = (body: string, secret = SECRET): string =>
  `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

function webhook(event: string, payload: unknown, options: WebhookOptions = {}): Request {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);

  return new Request("https://worker.test/github", {
    method: "POST",
    headers: {
      "content-type": options.contentType ?? "application/json",
      "x-github-event": event,
      "x-hub-signature-256": options.signature ?? signature(body, options.secret),
    },
    body,
  });
}

function stubDiscord(status = 200): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: urlOf(input), init: init as FetchInit });
      return new Response(status >= 400 ? "nope" : "{}", { status });
    }),
  );
  return calls;
}

const postBody = (call: FetchCall): TestBody => JSON.parse(call.init.body);
const embedOf = (call: FetchCall): TestEmbed => postBody(call).embeds[0];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("github webhook", () => {
  it("rejects an unsigned request", async () => {
    const calls = stubDiscord();
    const request = new Request("https://worker.test/github", { method: "POST", body: "{}" });

    const response = await handle(request, env, deps);
    expect(response.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("rejects a wrong signature", async () => {
    const calls = stubDiscord();
    const request = webhook("push", base(), { signature: `sha256=${"00".repeat(32)}` });

    const response = await handle(request, env, deps);
    expect(response.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("answers a signed ping", async () => {
    const calls = stubDiscord();
    const response = await handle(webhook("ping", { zen: "hi" }), env, deps);

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe("pong");
    expect(calls).toHaveLength(0);
  });

  it("rejects a signed but invalid payload", async () => {
    const calls = stubDiscord();
    const response = await handle(webhook("push", "{"), env, deps);

    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("ignores events mao does not format", async () => {
    const calls = stubDiscord();
    const response = await handle(webhook("watch", base()), env, deps);

    expect(response.status).toBe(204);
    expect(calls).toHaveLength(0);
  });

  it("rejects non-POST requests", async () => {
    const response = await handle(new Request("https://worker.test/github"), env, deps);
    expect(response.status).toBe(405);
  });

  it("ignores foreign organizations", async () => {
    const calls = stubDiscord();
    const payload = {
      ...base(),
      repository: { ...repo, owner: { login: "someone" } },
      action: "published",
      release: { tag_name: "0.18.6" },
    };

    const response = await handle(webhook("release", payload), env, deps);
    expect(response.status).toBe(204);
    expect(calls).toHaveLength(0);
  });

  it("ignores private repositories by default", async () => {
    const calls = stubDiscord();
    const payload = {
      ...base(),
      repository: { ...repo, private: true },
      action: "published",
      release: { tag_name: "0.18.6" },
    };

    const response = await handle(webhook("release", payload), env, deps);
    expect(response.status).toBe(204);
    expect(calls).toHaveLength(0);
  });

  it("allows private repositories when configured", async () => {
    const calls = stubDiscord();
    const payload = {
      ...base(),
      repository: { ...repo, private: true },
      action: "published",
      release: { tag_name: "0.18.6", name: "V0.18.6" },
    };

    const response = await handle(
      webhook("release", payload),
      { ...env, GITHUB_INCLUDE_PRIVATE: "true" },
      deps,
    );
    expect(response.status).toBe(202);
    expect(calls).toHaveLength(1);
  });

  it("honours the repository allowlist", async () => {
    const calls = stubDiscord();
    const payload = {
      ...base(),
      action: "published",
      release: { tag_name: "0.18.6" },
    };

    const response = await handle(
      webhook("release", payload),
      { ...env, GITHUB_REPOS: "mangowm/mangobar" },
      deps,
    );

    expect(response.status).toBe(204);
    expect(calls).toHaveLength(0);
  });

  it("honours the branch allowlist", async () => {
    const calls = stubDiscord();
    const payload = {
      ...base(),
      ref: "refs/heads/feature",
      commits: [{ id: "a".repeat(40), message: "feat", url: "https://github.com/x" }],
    };

    const response = await handle(
      webhook("push", payload),
      { ...env, GITHUB_BRANCHES: "main" },
      deps,
    );
    expect(response.status).toBe(204);
    expect(calls).toHaveLength(0);
  });

  it("posts one embed per push and caps the commit list", async () => {
    const calls = stubDiscord();
    const commits = Array.from({ length: 7 }, (_, index) => ({
      id: `${index}`.repeat(40),
      message: `commit ${index}`,
      url: `https://github.com/mangowm/mango/commit/${index}`,
    }));
    const payload = {
      ...base(),
      ref: "refs/heads/main",
      compare: "https://github.com/mangowm/mango/compare/a...b",
      head_commit: { timestamp: "2026-11-23T10:07:20Z" },
      commits,
    };

    const response = await handle(webhook("push", payload), env, deps);
    expect(response.status).toBe(202);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://discord.com/api/v10/channels/${CHANNEL}/messages`);

    const body = postBody(calls[0]);
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.embeds).toHaveLength(1);
    expect(body.embeds[0].title).toContain("7 commits to main");
    expect(body.embeds[0].description).toContain("…and 2 more");
    expect(body.embeds[0].url).toBe(payload.compare);
  });

  it("silences push notifications when configured", async () => {
    const calls = stubDiscord();
    const payload = {
      ...base(),
      ref: "refs/heads/main",
      commits: [{ id: "a".repeat(40), message: "feat", url: "https://github.com/x" }],
    };

    const response = await handle(
      webhook("push", payload),
      { ...env, GITHUB_SILENT_PUSH: "true" },
      deps,
    );

    expect(response.status).toBe(202);
    expect(postBody(calls[0]).flags).toBe(4096);
  });

  it("skips tag pushes and deleted branches", async () => {
    const calls = stubDiscord();
    const tag = await handle(
      webhook("push", { ...base(), ref: "refs/tags/0.18.6", commits: [] }),
      env,
      deps,
    );
    const deleted = await handle(
      webhook("push", {
        ...base(),
        ref: "refs/heads/main",
        deleted: true,
        commits: [{ id: "a".repeat(40), message: "x" }],
      }),
      env,
      deps,
    );

    expect(tag.status).toBe(204);
    expect(deleted.status).toBe(204);
    expect(calls).toHaveLength(0);
  });

  it("formats a published release", async () => {
    const calls = stubDiscord();
    const payload = {
      ...base(),
      action: "published",
      release: {
        tag_name: "0.18.6",
        name: "V0.18.6",
        body: "Release notes",
        html_url: "https://github.com/mangowm/mango/releases/tag/0.18.6",
        prerelease: false,
        published_at: "2026-11-18T06:53:48Z",
        author: {
          login: "DreamMaoMao",
          avatar_url: "https://avatars.githubusercontent.com/u/1",
        },
      },
    };

    const response = await handle(webhook("release", payload), env, deps);
    expect(response.status).toBe(202);

    const embed = embedOf(calls[0]);
    expect(embed.title).toBe("RELEASE - v0.18.6");
    expect(embed.description).toBe("Release notes");
    expect(embed.color).toBe(0xd97706);
    expect(embed.fields.map((field) => field.name)).toContain("Project");
    expect(embed.author?.name).toBe("DreamMaoMao");
    expect(embed.author?.icon_url).toBe("https://avatars.githubusercontent.com/u/1");
    expect(embed.footer).toBeUndefined();
  });

  it("routes releases to the updates channel", async () => {
    const calls = stubDiscord();
    const payload = {
      ...base(),
      action: "published",
      release: {
        tag_name: "0.19.15",
        name: "V0.19.15",
        published_at: "2026-12-13T04:25:59Z",
        html_url: "https://github.com/mangowm/mango/releases/tag/0.19.15",
      },
    };

    const response = await handle(
      webhook("release", payload),
      { ...env, UPDATES_CHANNEL_ID: ROUTED },
      deps,
    );

    expect(response.status).toBe(202);
    expect(calls[0].url).toBe(`https://discord.com/api/v10/channels/${ROUTED}/messages`);
  });

  it("ignores release edits", async () => {
    const calls = stubDiscord();
    const response = await handle(
      webhook("release", { ...base(), action: "edited", release: { tag_name: "0.18.6" } }),
      env,
      deps,
    );

    expect(response.status).toBe(204);
    expect(calls).toHaveLength(0);
  });

  it("formats a merged pull request", async () => {
    const calls = stubDiscord();
    const payload = {
      ...base(),
      action: "closed",
      pull_request: {
        number: 1641,
        title: "client: inherit overlay when swallowing a terminal",
        body: "Details",
        html_url: "https://github.com/mangowm/mango/pull/1641",
        merged: true,
        merged_at: "2026-10-23T10:41:37Z",
        head: { ref: "feature" },
        base: { ref: "main" },
        additions: 120,
        deletions: 18,
      },
    };

    const response = await handle(webhook("pull_request", payload), env, deps);
    expect(response.status).toBe(202);

    const embed = embedOf(calls[0]);
    expect(embed.title).toContain("PR #1641 merged");
    expect(embed.color).toBe(0x8250df);
    expect(embed.fields.find((field) => field.name === "Branch")?.value).toBe("feature → main");
    expect(embed.fields.find((field) => field.name === "Changes")?.value).toBe("+120 −18");
  });

  it("ignores pull request synchronize events", async () => {
    const calls = stubDiscord();
    const response = await handle(
      webhook("pull_request", {
        ...base(),
        action: "synchronize",
        pull_request: { number: 1, title: "x" },
      }),
      env,
      deps,
    );

    expect(response.status).toBe(204);
    expect(calls).toHaveLength(0);
  });

  it("formats an opened issue", async () => {
    const calls = stubDiscord();
    const payload = {
      ...base(),
      action: "opened",
      issue: {
        number: 123,
        title: "Crash on startup",
        body: "Steps to reproduce",
        html_url: "https://github.com/mangowm/mango/issues/123",
        labels: [{ name: "bug" }],
        comments: 0,
        created_at: "2026-11-23T10:00:00Z",
      },
    };

    const response = await handle(webhook("issues", payload), env, deps);
    expect(response.status).toBe(202);

    const embed = embedOf(calls[0]);
    expect(embed.title).toContain("Issue #123 opened");
    expect(embed.description).toBe("Steps to reproduce");
    expect(embed.fields.find((field) => field.name === "Labels")?.value).toBe("bug");
  });

  it("formats a created discussion", async () => {
    const calls = stubDiscord();
    const payload = {
      ...base(),
      action: "created",
      discussion: {
        number: 9,
        title: "Ideas for the bar",
        body: "What do you think?",
        html_url: "https://github.com/mangowm/mango/discussions/9",
        category: { name: "Ideas" },
        comments: 2,
        created_at: "2026-11-23T10:00:00Z",
      },
    };

    const response = await handle(webhook("discussion", payload), env, deps);
    expect(response.status).toBe(202);

    const embed = embedOf(calls[0]);
    expect(embed.title).toContain("Discussion #9 created");
    expect(embed.fields.find((field) => field.name === "Category")?.value).toBe("Ideas");
  });

  it("accepts form-urlencoded payloads", async () => {
    const calls = stubDiscord();
    const payload = {
      ...base(),
      action: "opened",
      issue: {
        number: 1,
        title: "Form payload",
        html_url: "https://github.com/mangowm/mango/issues/1",
        created_at: "2026-11-23T10:00:00Z",
      },
    };
    const body = new URLSearchParams({ payload: JSON.stringify(payload) }).toString();

    const request = new Request("https://worker.test/github", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-github-event": "issues",
        "x-hub-signature-256": signature(body),
      },
      body,
    });

    const response = await handle(request, env, deps);
    expect(response.status).toBe(202);
    expect(calls).toHaveLength(1);
  });

  it("routes specific repositories to specific channels", async () => {
    const calls = stubDiscord();
    const feeds = JSON.stringify({ "MangoWM/Mango": { release: ROUTED } });
    const payload = {
      ...base(),
      action: "published",
      release: {
        tag_name: "0.18.6",
        name: "V0.18.6",
        html_url: "https://github.com/mangowm/mango/releases/tag/0.18.6",
      },
    };

    const response = await handle(
      webhook("release", payload),
      { ...env, GITHUB_FEEDS: feeds },
      deps,
    );

    expect(response.status).toBe(202);
    expect(calls[0].url).toBe(`https://discord.com/api/v10/channels/${ROUTED}/messages`);
  });

  it("reports a missing channel", async () => {
    const calls = stubDiscord();
    const response = await handle(
      webhook("release", {
        ...base(),
        action: "published",
        release: { tag_name: "0.18.6" },
      }),
      { ...env, GITHUB_CHANNEL_ID: "" },
      deps,
    );

    expect(response.status).toBe(503);
    expect(calls).toHaveLength(0);
  });

  it("reports a Discord failure", async () => {
    stubDiscord(500);
    const response = await handle(
      webhook("release", {
        ...base(),
        action: "published",
        release: { tag_name: "0.18.6" },
      }),
      env,
      deps,
    );

    expect(response.status).toBe(502);
  });

  it("reports a Discord network failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );

    const response = await handle(
      webhook("release", {
        ...base(),
        action: "published",
        release: { tag_name: "0.18.6" },
      }),
      env,
      deps,
    );

    expect(response.status).toBe(502);
  });
});
