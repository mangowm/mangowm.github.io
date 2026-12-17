import { Buffer } from "node:buffer";
import { generateKeyPairSync, sign } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { handle } from "./app.ts";
import { buildRoleComponents, parseRoleId } from "./roles.ts";
import { configureRetry } from "./retry.ts";

configureRetry({ baseDelayMs: 0, maxDelayMs: 0, sleep: async () => {} });

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const publicKeyHex = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url").toString(
  "hex",
);

const SECRET = "gateway-secret";
const GUILD = "999999999999999999";
const CHANNEL = "123456789012345678";
const MESSAGE = "555555555555555555";
const USER = "424242424242424242";
const ROLE = "111111111111111111";
const OTHER = "222222222222222222";
const EXTRA = "333333333333333333";
const SEED = "666666666666666666";
const BUD = "777777777777777777";
const SPROUT = "888888888888888888";
const SAPLING = "101010101010101010";
const LOFTY = "121212121212121212";
const CANOPY = "131313131313131313";
const MANAGE_ROLES = "268435456";
const EMBEDS = [{ title: "Roles" }];

const env = {
  DISCORD_PUBLIC_KEY: publicKeyHex,
  DISCORD_BOT_TOKEN: "bot-token",
  GATEWAY_SECRET: SECRET,
  LEVEL_ROLE_SEED: SEED,
  LEVEL_ROLE_BUD: BUD,
  LEVEL_ROLE_SPROUT: SPROUT,
  LEVEL_ROLE_SAPLING: SAPLING,
  LEVEL_ROLE_LOFTY: LOFTY,
  LEVEL_ROLE_CANOPY: CANOPY,
};

const deps = {
  getGateway: () => ({
    start: async () => ({}),
    state: async () => ({}),
    importLevels: async () => 0,
    exportLevels: async () => [],
  }),
};

type GatewayStub = {
  getPanelConfig?: (messageId: string) => unknown;
  savePanelConfig?: (messageId: string, config: unknown) => unknown;
  deletePanelConfig?: (messageId: string) => unknown;
};

const gatewayStub = (gateway: GatewayStub) => ({
  getPanelConfig: async () => null,
  savePanelConfig: async () => {},
  deletePanelConfig: async () => {},
  ...gateway,
});

function interaction(payload: Record<string, unknown>) {
  const body = JSON.stringify(payload);
  const timestamp = "1700000000";
  const value = sign(null, Buffer.from(timestamp + body), privateKey).toString("hex");

  return new Request("https://worker.test/", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature-ed25519": value,
      "x-signature-timestamp": timestamp,
    },
    body,
  });
}

function panel(body: unknown, secret = SECRET) {
  return new Request("https://worker.test/roles/panel", {
    method: "POST",
    headers: { "content-type": "application/json", "x-gateway-secret": secret },
    body:
      typeof body === "string"
        ? body
        : JSON.stringify({ platform: "discord", ...(body as Record<string, unknown>) }),
  });
}

function editPanel(body: unknown, secret = SECRET) {
  return new Request("https://worker.test/roles/panel", {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-gateway-secret": secret },
    body:
      typeof body === "string"
        ? body
        : JSON.stringify({ platform: "discord", ...(body as Record<string, unknown>) }),
  });
}

type ComponentOptions = {
  roles?: string[];
  values?: unknown[];
  componentType?: number;
  permissions?: string | undefined;
  guild?: string | undefined;
  userId?: string;
  bot?: boolean;
  member?: boolean;
  message?: unknown;
};

function component(customId: string, options: ComponentOptions = {}) {
  const {
    roles = [],
    values,
    componentType = 2,
    permissions = MANAGE_ROLES,
    guild = GUILD,
    userId = USER,
    bot = false,
    member = true,
    message,
  } = options;

  const payload: Record<string, unknown> = {
    type: 3,
    application_id: "app",
    data: {
      custom_id: customId,
      component_type: componentType,
      ...(values === undefined ? {} : { values }),
    },
  };

  if (guild) payload.guild_id = guild;
  if (member) payload.member = { user: { id: userId, bot }, roles };
  else payload.user = { id: userId, bot };
  if (permissions !== undefined) payload.app_permissions = permissions;
  if (message !== undefined) payload.message = message;

  return payload;
}

function panelMessage(roles: string[], mode = "u", layout: "buttons" | "select" = "buttons") {
  if (layout === "select") {
    return {
      components: [
        {
          type: 1,
          components: [
            {
              type: 3,
              custom_id: `rr:${mode}`,
              options: roles.map((id) => ({ label: id, value: id })),
            },
          ],
        },
      ],
    };
  }

  return {
    components: [
      {
        type: 1,
        components: roles.map((id) => ({ type: 2, custom_id: `rr:${mode}:${id}` })),
      },
    ],
  };
}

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

function stubDiscord(handler: (url: string, init: FetchInit) => Response | Promise<Response>) {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = urlOf(input);
      calls.push({ url, init: init as FetchInit });
      return handler(url, init as FetchInit);
    }),
  );
  return calls;
}

function stubNoFetch() {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: urlOf(input), init: init as FetchInit });
      throw new Error("unexpected fetch");
    }),
  );
  return calls;
}

function guildRoles(overrides: { id: string; name: string; managed?: boolean }[] = []) {
  return [
    { id: GUILD, name: "@everyone", managed: false },
    { id: ROLE, name: "Red", managed: false },
    { id: OTHER, name: "Blue", managed: false },
    ...overrides,
  ];
}

function stubPanelApi(overrides: { channel?: unknown; roles?: unknown; message?: unknown } = {}) {
  return stubDiscord((url: string) => {
    if (url.endsWith(`/channels/${CHANNEL}`)) {
      return jsonResponse(overrides.channel ?? { id: CHANNEL, guild_id: GUILD });
    }
    if (url.endsWith(`/guilds/${GUILD}/roles`)) {
      return jsonResponse(overrides.roles ?? guildRoles());
    }
    if (url.endsWith(`/channels/${CHANNEL}/messages`)) {
      return jsonResponse(overrides.message ?? { id: MESSAGE });
    }
    if (url.endsWith(`/channels/${CHANNEL}/messages/${MESSAGE}`)) {
      return jsonResponse(overrides.message ?? { id: MESSAGE });
    }
    return new Response("not found", { status: 404 });
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("parseRoleId", () => {
  it("parses toggle, add and unique buttons", () => {
    expect(parseRoleId(["t", ROLE])).toEqual({ mode: "toggle", roleId: ROLE });
    expect(parseRoleId(["a", ROLE])).toEqual({ mode: "add", roleId: ROLE });
    expect(parseRoleId(["u", ROLE])).toEqual({ mode: "unique", roleId: ROLE });
  });

  it("parses selects without a role id", () => {
    expect(parseRoleId(["t"])).toEqual({ mode: "toggle", roleId: undefined });
    expect(parseRoleId(["a"])).toEqual({ mode: "add", roleId: undefined });
    expect(parseRoleId(["u"])).toEqual({ mode: "unique", roleId: undefined });
  });

  it("rejects malformed ids", () => {
    expect(parseRoleId(undefined)).toBeNull();
    expect(parseRoleId(["x", ROLE])).toBeNull();
    expect(parseRoleId(["t", "123"])).toBeNull();
    expect(parseRoleId(["t", ROLE, "extra"])).toBeNull();
  });
});

describe("buildRoleComponents", () => {
  const roles = Array.from({ length: 6 }, (_, index) => ({
    id: String(111111111111111111n + BigInt(index)),
    name: `Role ${index}`,
  }));

  it("splits buttons into rows of five", () => {
    const rows = buildRoleComponents(roles, { mode: "toggle" });

    expect(rows).toHaveLength(2);
    expect(rows[0].components).toHaveLength(5);
    expect(rows[1].components).toHaveLength(1);
    expect(rows[0].components[0]).toEqual({
      type: 2,
      style: 2,
      label: "Role 0",
      custom_id: `rr:t:${roles[0].id}`,
    });
  });

  it("uses success buttons for add-only panels", () => {
    const rows = buildRoleComponents([roles[0]], { mode: "add" });

    expect(rows[0].components[0].style).toBe(3);
    expect(rows[0].components[0].custom_id).toBe(`rr:a:${roles[0].id}`);
  });

  it("uses primary buttons and unique ids for pick-one panels", () => {
    const rows = buildRoleComponents([roles[0]], { mode: "unique" });

    expect(rows[0].components[0].style).toBe(1);
    expect(rows[0].components[0].custom_id).toBe(`rr:u:${roles[0].id}`);
  });

  it("uses a unique select id for pick-one selects", () => {
    const rows = buildRoleComponents([roles[0]], { mode: "unique", layout: "select" });

    expect(rows[0].components[0].custom_id).toBe("rr:u");
  });

  it("builds one select with the requested options", () => {
    const rows = buildRoleComponents(roles, {
      mode: "toggle",
      layout: "select",
      placeholder: "Pick a role",
    });

    expect(rows).toHaveLength(1);
    expect(rows[0].components[0]).toMatchObject({
      type: 3,
      custom_id: "rr:t",
      placeholder: "Pick a role",
      min_values: 1,
      max_values: 1,
    });
    expect(rows[0].components[0].options).toHaveLength(6);
    expect(rows[0].components[0].options?.[0]).toEqual({ label: "Role 0", value: roles[0].id });
  });

  it("truncates long button labels", () => {
    const rows = buildRoleComponents([{ id: ROLE, name: "x".repeat(120) }], {
      layout: "buttons",
    });

    expect(rows[0].components[0].label).toHaveLength(80);
  });

  it("uses custom labels for buttons", () => {
    const rows = buildRoleComponents([{ id: ROLE, name: "Verified", label: "Verify" }], {
      mode: "add",
    });

    expect(rows[0].components[0].label).toBe("Verify");
  });

  it("uses custom labels for select options", () => {
    const rows = buildRoleComponents([{ id: ROLE, name: "Verified", label: "Verify" }], {
      layout: "select",
    });

    expect(rows[0].components[0].options?.[0]).toEqual({ label: "Verify", value: ROLE });
  });

  it("falls back to the role name when a label is empty", () => {
    const rows = buildRoleComponents([{ id: ROLE, name: "Verified", label: "" }], {
      mode: "add",
    });

    expect(rows[0].components[0].label).toBe("Verified");
  });
});

describe("role panel endpoint", () => {
  it("rejects a request without the gateway secret", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({ channelId: CHANNEL, embeds: EMBEDS, roles: [ROLE] }, "wrong"),
      env,
      deps,
    );

    expect(response.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("creates a button panel and returns its location", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({ channelId: CHANNEL, embeds: [{ title: "Pick a role" }], roles: [ROLE, OTHER] }),
      env,
      deps,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      channelId: CHANNEL,
      messageId: "555555555555555555",
      url: `https://discord.com/channels/${GUILD}/${CHANNEL}/555555555555555555`,
      roles: [ROLE, OTHER],
      mode: "toggle",
      layout: "buttons",
    });

    const post = calls.find((call) => call.url.endsWith(`/channels/${CHANNEL}/messages`))!;
    expect(post).toBeTruthy();
    expect(JSON.parse(post.init.body)).toEqual({
      embeds: [{ title: "Pick a role" }],
      components: [
        {
          type: 1,
          components: [
            { type: 2, style: 2, label: "Red", custom_id: `rr:t:${ROLE}` },
            { type: 2, style: 2, label: "Blue", custom_id: `rr:t:${OTHER}` },
          ],
        },
      ],
      allowed_mentions: { parse: [] },
    });
  });

  it("creates a select panel", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({
        channelId: CHANNEL,
        embeds: EMBEDS,
        roles: [ROLE, OTHER],
        layout: "select",
        placeholder: "Pick one",
      }),
      env,
      deps,
    );

    expect(response.status).toBe(200);
    const post = calls.find((call) => call.url.endsWith(`/channels/${CHANNEL}/messages`))!;
    expect(JSON.parse(post.init.body).components).toEqual([
      {
        type: 1,
        components: [
          {
            type: 3,
            custom_id: "rr:t",
            placeholder: "Pick one",
            min_values: 1,
            max_values: 1,
            options: [
              { label: "Red", value: ROLE },
              { label: "Blue", value: OTHER },
            ],
          },
        ],
      },
    ]);
  });

  it("creates a panel with custom button labels", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({
        channelId: CHANNEL,
        embeds: EMBEDS,
        roles: [ROLE, OTHER],
        labels: { [ROLE]: "Verify" },
        mode: "add",
      }),
      env,
      deps,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      channelId: CHANNEL,
      messageId: MESSAGE,
      url: `https://discord.com/channels/${GUILD}/${CHANNEL}/${MESSAGE}`,
      roles: [ROLE, OTHER],
      labels: { [ROLE]: "Verify" },
      mode: "add",
      layout: "buttons",
    });

    const post = calls.find((call) => call.url.endsWith(`/channels/${CHANNEL}/messages`))!;
    expect(JSON.parse(post.init.body).components[0].components).toEqual([
      { type: 2, style: 3, label: "Verify", custom_id: `rr:a:${ROLE}` },
      { type: 2, style: 3, label: "Blue", custom_id: `rr:a:${OTHER}` },
    ]);
  });

  it("trims custom labels and drops empty ones", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({
        channelId: CHANNEL,
        embeds: EMBEDS,
        roles: [ROLE, OTHER],
        labels: { [ROLE]: "  Verify  ", [OTHER]: "   " },
      }),
      env,
      deps,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      labels: { [ROLE]: "Verify" },
    });

    const post = calls.find((call) => call.url.endsWith(`/channels/${CHANNEL}/messages`))!;
    expect(JSON.parse(post.init.body).components[0].components).toEqual([
      { type: 2, style: 2, label: "Verify", custom_id: `rr:t:${ROLE}` },
      { type: 2, style: 2, label: "Blue", custom_id: `rr:t:${OTHER}` },
    ]);
  });

  it("creates a select panel with custom option labels", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({
        channelId: CHANNEL,
        embeds: EMBEDS,
        roles: [ROLE, OTHER],
        labels: { [ROLE]: "x".repeat(100) },
        layout: "select",
      }),
      env,
      deps,
    );

    expect(response.status).toBe(200);
    const post = calls.find((call) => call.url.endsWith(`/channels/${CHANNEL}/messages`))!;
    expect(JSON.parse(post.init.body).components[0].components[0].options).toEqual([
      { label: "x".repeat(100), value: ROLE },
      { label: "Blue", value: OTHER },
    ]);
  });

  it("creates an add-only panel", async () => {
    const calls = stubPanelApi();
    await handle(
      panel({ channelId: CHANNEL, embeds: EMBEDS, roles: [ROLE], mode: "add" }),
      env,
      deps,
    );

    const post = calls.find((call) => call.url.endsWith(`/channels/${CHANNEL}/messages`))!;
    expect(JSON.parse(post.init.body).components[0].components[0]).toMatchObject({
      style: 3,
      custom_id: `rr:a:${ROLE}`,
    });
  });

  it("creates a unique panel", async () => {
    const calls = stubPanelApi();
    await handle(
      panel({ channelId: CHANNEL, embeds: EMBEDS, roles: [ROLE], mode: "unique" }),
      env,
      deps,
    );

    const post = calls.find((call) => call.url.endsWith(`/channels/${CHANNEL}/messages`))!;
    expect(JSON.parse(post.init.body).components[0].components[0]).toMatchObject({
      style: 1,
      custom_id: `rr:u:${ROLE}`,
    });
  });

  it("creates a panel with role grants", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({
        channelId: CHANNEL,
        embeds: EMBEDS,
        roles: [ROLE],
        grants: { [ROLE]: [OTHER] },
      }),
      env,
      deps,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      roles: [ROLE],
      grants: { [ROLE]: [OTHER] },
    });

    const post = calls.find((call) => call.url.endsWith(`/channels/${CHANNEL}/messages`))!;
    expect(JSON.parse(post.init.body).components[0].components).toEqual([
      { type: 2, style: 2, label: "Red", custom_id: `rr:t:${ROLE}` },
    ]);
  });

  it("rejects grants for roles outside the panel", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({
        channelId: CHANNEL,
        embeds: EMBEDS,
        roles: [ROLE],
        grants: { [OTHER]: [EXTRA] },
      }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: `grant for unknown role: ${OTHER}`,
    });
    expect(calls).toHaveLength(0);
  });

  it("rejects grants for unknown guild roles", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({
        channelId: CHANNEL,
        embeds: EMBEDS,
        roles: [ROLE],
        grants: { [ROLE]: [EXTRA] },
      }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: `unknown role: ${EXTRA}` });
    expect(calls.some((call) => call.url.endsWith(`/channels/${CHANNEL}/messages`))).toBe(false);
  });

  it("rejects managed grant roles", async () => {
    const calls = stubPanelApi({
      roles: [...guildRoles(), { id: EXTRA, name: "Bot", managed: true }],
    });
    const response = await handle(
      panel({
        channelId: CHANNEL,
        embeds: EMBEDS,
        roles: [ROLE],
        grants: { [ROLE]: [EXTRA] },
      }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "role Bot is managed by an integration",
    });
    expect(calls.some((call) => call.url.endsWith(`/channels/${CHANNEL}/messages`))).toBe(false);
  });

  it("rejects grants with unique mode", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({
        channelId: CHANNEL,
        embeds: EMBEDS,
        roles: [ROLE],
        mode: "unique",
        grants: { [ROLE]: [OTHER] },
      }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "grants are not supported with unique mode",
    });
    expect(calls).toHaveLength(0);
  });

  it("rejects unsupported fields", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({ channelId: CHANNEL, embeds: EMBEDS, roles: [ROLE], extra: true }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "unsupported fields: extra" });
    expect(calls).toHaveLength(0);
  });

  it("rejects duplicate roles", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({ channelId: CHANNEL, embeds: EMBEDS, roles: [ROLE, ROLE] }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "roles must be unique" });
    expect(calls).toHaveLength(0);
  });

  it("rejects labels for roles outside the panel", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({
        channelId: CHANNEL,
        embeds: EMBEDS,
        roles: [ROLE],
        labels: { [OTHER]: "Verify" },
      }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: `label for unknown role: ${OTHER}`,
    });
    expect(calls).toHaveLength(0);
  });

  it("rejects non-object labels", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({ channelId: CHANNEL, embeds: EMBEDS, roles: [ROLE], labels: ["Verify"] }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "labels must be an object" });
    expect(calls).toHaveLength(0);
  });

  it("rejects non-string labels", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({ channelId: CHANNEL, embeds: EMBEDS, roles: [ROLE], labels: { [ROLE]: 7 } }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: `label for ${ROLE} must be a string`,
    });
    expect(calls).toHaveLength(0);
  });

  it("rejects button labels over 80 characters", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({
        channelId: CHANNEL,
        embeds: EMBEDS,
        roles: [ROLE],
        labels: { [ROLE]: "x".repeat(81) },
      }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: `label for ${ROLE} must be at most 80 characters`,
    });
    expect(calls).toHaveLength(0);
  });

  it("rejects multi-line labels", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({
        channelId: CHANNEL,
        embeds: EMBEDS,
        roles: [ROLE],
        labels: { [ROLE]: "Verify\nnow" },
      }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: `label for ${ROLE} must be a single line`,
    });
    expect(calls).toHaveLength(0);
  });

  it("rejects more than 25 roles", async () => {
    const calls = stubPanelApi();
    const roles = Array.from({ length: 26 }, (_, index) =>
      String(111111111111111111n + BigInt(index)),
    );

    const response = await handle(panel({ channelId: CHANNEL, embeds: EMBEDS, roles }), env, deps);
    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("rejects an unknown mode", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({ channelId: CHANNEL, embeds: EMBEDS, roles: [ROLE], mode: "exclusive" }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "mode must be toggle, add or unique",
    });
    expect(calls).toHaveLength(0);
  });

  it("rejects an unknown layout", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({ channelId: CHANNEL, embeds: EMBEDS, roles: [ROLE], layout: "grid" }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "layout must be buttons or select",
    });
    expect(calls).toHaveLength(0);
  });

  it("rejects the @everyone role", async () => {
    stubPanelApi();
    const response = await handle(
      panel({ channelId: CHANNEL, embeds: EMBEDS, roles: [GUILD] }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "the @everyone role cannot be self-assigned",
    });
  });

  it("rejects managed roles", async () => {
    stubPanelApi({
      roles: [
        { id: GUILD, name: "@everyone", managed: false },
        { id: ROLE, name: "Bot", managed: true },
      ],
    });

    const response = await handle(
      panel({ channelId: CHANNEL, embeds: EMBEDS, roles: [ROLE] }),
      env,
      deps,
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "role Bot is managed by an integration",
    });
  });

  it("rejects unknown roles", async () => {
    stubPanelApi({ roles: [{ id: GUILD, name: "@everyone", managed: false }] });
    const response = await handle(
      panel({ channelId: CHANNEL, embeds: EMBEDS, roles: [ROLE] }),
      env,
      deps,
    );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: `unknown role: ${ROLE}` });
  });

  it("rejects channels outside a server", async () => {
    stubPanelApi({ channel: { id: CHANNEL } });
    const response = await handle(
      panel({ channelId: CHANNEL, embeds: EMBEDS, roles: [ROLE] }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "channel is not in a server" });
  });

  it("uses a default embed when embeds are omitted", async () => {
    const calls = stubPanelApi();
    const response = await handle(panel({ channelId: CHANNEL, roles: [ROLE] }), env, deps);

    expect(response.status).toBe(200);
    const post = calls.find((call) => call.url.endsWith(`/channels/${CHANNEL}/messages`))!;
    expect(JSON.parse(post.init.body).embeds).toEqual([
      { title: "Roles", description: "Choose your roles." },
    ]);
  });

  it("rejects content because panels are embeds only", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({ channelId: CHANNEL, embeds: EMBEDS, roles: [ROLE], content: "Pick" }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "unsupported fields: content" });
    expect(calls).toHaveLength(0);
  });

  it("rejects an empty embed list", async () => {
    stubPanelApi();
    const response = await handle(
      panel({ channelId: CHANNEL, embeds: [], roles: [ROLE] }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "embeds must be a non-empty array" });
  });

  it("rejects malformed json", async () => {
    const calls = stubPanelApi();
    const response = await handle(panel("{"), env, deps);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid json" });
    expect(calls).toHaveLength(0);
  });

  it("rejects a missing platform", async () => {
    const calls = stubNoFetch();

    for (const platform of [undefined, null, ""]) {
      const response = await handle(
        panel({ platform, channelId: CHANNEL, embeds: EMBEDS, roles: [ROLE] }),
        env,
        deps,
      );

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ error: "invalid platform" });
    }

    expect(calls).toHaveLength(0);
  });

  it("rejects an unknown platform", async () => {
    const calls = stubNoFetch();
    const response = await handle(
      panel({ platform: "matrix", channelId: CHANNEL, embeds: EMBEDS, roles: [ROLE] }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid platform" });
    expect(calls).toHaveLength(0);
  });
});

describe("role panel edit endpoint", () => {
  it("rejects a request without the gateway secret", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      editPanel({ channelId: CHANNEL, messageId: MESSAGE, embeds: EMBEDS, roles: [ROLE] }, "wrong"),
      env,
      deps,
    );

    expect(response.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("edits a panel and returns its location", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      editPanel({
        channelId: CHANNEL,
        messageId: MESSAGE,
        embeds: [{ title: "Pick a role" }],
        roles: [ROLE, OTHER],
        mode: "add",
      }),
      env,
      deps,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      channelId: CHANNEL,
      messageId: MESSAGE,
      url: `https://discord.com/channels/${GUILD}/${CHANNEL}/${MESSAGE}`,
      roles: [ROLE, OTHER],
      mode: "add",
      layout: "buttons",
    });

    const patch = calls.find((call) =>
      call.url.endsWith(`/channels/${CHANNEL}/messages/${MESSAGE}`),
    )!;
    expect(patch).toBeTruthy();
    expect(patch.init.method).toBe("PATCH");
    expect(JSON.parse(patch.init.body)).toEqual({
      embeds: [{ title: "Pick a role" }],
      components: [
        {
          type: 1,
          components: [
            { type: 2, style: 3, label: "Red", custom_id: `rr:a:${ROLE}` },
            { type: 2, style: 3, label: "Blue", custom_id: `rr:a:${OTHER}` },
          ],
        },
      ],
      allowed_mentions: { parse: [] },
    });
  });

  it("rebuilds components with custom labels", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      editPanel({
        channelId: CHANNEL,
        messageId: MESSAGE,
        embeds: EMBEDS,
        roles: [ROLE, OTHER],
        labels: { [OTHER]: "Verify" },
        mode: "add",
      }),
      env,
      deps,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      labels: { [OTHER]: "Verify" },
    });

    const patch = calls.find((call) =>
      call.url.endsWith(`/channels/${CHANNEL}/messages/${MESSAGE}`),
    )!;
    expect(JSON.parse(patch.init.body).components[0].components).toEqual([
      { type: 2, style: 3, label: "Red", custom_id: `rr:a:${ROLE}` },
      { type: 2, style: 3, label: "Verify", custom_id: `rr:a:${OTHER}` },
    ]);
  });

  it("rebuilds select components when the layout changes", async () => {
    const calls = stubPanelApi();
    await handle(
      editPanel({
        channelId: CHANNEL,
        messageId: MESSAGE,
        embeds: EMBEDS,
        roles: [ROLE, OTHER],
        layout: "select",
        placeholder: "Pick one",
      }),
      env,
      deps,
    );

    const patch = calls.find((call) =>
      call.url.endsWith(`/channels/${CHANNEL}/messages/${MESSAGE}`),
    )!;
    expect(JSON.parse(patch.init.body).components).toEqual([
      {
        type: 1,
        components: [
          {
            type: 3,
            custom_id: "rr:t",
            placeholder: "Pick one",
            min_values: 1,
            max_values: 1,
            options: [
              { label: "Red", value: ROLE },
              { label: "Blue", value: OTHER },
            ],
          },
        ],
      },
    ]);
  });

  it("rejects a missing or invalid message id", async () => {
    const calls = stubPanelApi();

    for (const messageId of [undefined, "nope"]) {
      const response = await handle(
        editPanel({ channelId: CHANNEL, messageId, embeds: EMBEDS, roles: [ROLE] }),
        env,
        deps,
      );

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ error: "invalid messageId" });
    }

    expect(calls).toHaveLength(0);
  });

  it("rejects messageId when creating a panel", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({ channelId: CHANNEL, messageId: MESSAGE, embeds: EMBEDS, roles: [ROLE] }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "unsupported fields: messageId",
    });
    expect(calls).toHaveLength(0);
  });

  it("reports a Discord failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubDiscord((url: string) => {
      if (url.endsWith(`/channels/${CHANNEL}`)) {
        return jsonResponse({ id: CHANNEL, guild_id: GUILD });
      }
      if (url.endsWith(`/guilds/${GUILD}/roles`)) return jsonResponse(guildRoles());
      return new Response("nope", { status: 403 });
    });

    const response = await handle(
      editPanel({
        channelId: CHANNEL,
        messageId: MESSAGE,
        embeds: EMBEDS,
        roles: [ROLE],
      }),
      env,
      deps,
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({ error: "could not edit the panel" });
  });
});

describe("role panel interactions", () => {
  it("adds a role the member does not have", async () => {
    const calls = stubDiscord(() => new Response(null, { status: 204 }));
    const response = await handle(interaction(component(`rr:t:${ROLE}`)), env, deps);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      type: 4,
      data: {
        content: `You now have the <@&${ROLE}> role.`,
        flags: 64,
        allowed_mentions: { parse: [] },
      },
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `https://discord.com/api/v10/guilds/${GUILD}/members/${USER}/roles/${ROLE}`,
    );
    expect(calls[0].init.method).toBe("PUT");
    expect(calls[0].init.headers["x-audit-log-reason"]).toBe(
      encodeURIComponent("Self-assigned via role panel"),
    );
  });

  it("uses the custom button label in the reply", async () => {
    stubDiscord(() => new Response(null, { status: 204 }));
    const response = await handle(
      interaction(
        component(`rr:t:${ROLE}`, {
          message: {
            components: [
              {
                type: 1,
                components: [{ type: 2, label: "Verify", custom_id: `rr:t:${ROLE}` }],
              },
            ],
          },
        }),
      ),
      env,
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("You now have the Verify role.");
  });

  it("uses the custom select label in the reply", async () => {
    stubDiscord(() => new Response(null, { status: 204 }));
    const response = await handle(
      interaction(
        component("rr:t", {
          componentType: 3,
          values: [ROLE],
          message: {
            components: [
              {
                type: 1,
                components: [
                  {
                    type: 3,
                    custom_id: "rr:t",
                    options: [{ label: "Verify", value: ROLE }],
                  },
                ],
              },
            ],
          },
        }),
      ),
      env,
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("You now have the Verify role.");
  });

  it("uses the custom label when the add-only role is already held", async () => {
    const calls = stubNoFetch();
    const response = await handle(
      interaction(
        component(`rr:a:${ROLE}`, {
          roles: [ROLE],
          message: {
            components: [
              {
                type: 1,
                components: [{ type: 2, label: "Verify", custom_id: `rr:a:${ROLE}` }],
              },
            ],
          },
        }),
      ),
      env,
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("You already have the Verify role.");
    expect(calls).toHaveLength(0);
  });

  it("uses the panel's stored reply overrides", async () => {
    stubDiscord(() => new Response(null, { status: 204 }));
    const gateway = {
      getPanelConfig: async (messageId: string) =>
        messageId === MESSAGE ? { replies: { added: "You are verified." } } : null,
    };
    const response = await handle(
      interaction(
        component(`rr:t:${ROLE}`, {
          message: {
            id: MESSAGE,
            components: [
              {
                type: 1,
                components: [{ type: 2, label: "Verify", custom_id: `rr:t:${ROLE}` }],
              },
            ],
          },
        }),
      ),
      { ...env, GATEWAY: { getByName: () => gatewayStub(gateway) } },
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("You are verified.");
  });

  it("ignores non-string stored reply overrides", async () => {
    stubDiscord(() => new Response(null, { status: 204 }));
    const gateway = {
      getPanelConfig: async () => ({ replies: { added: 42 } }),
    };
    const response = await handle(
      interaction(
        component(`rr:t:${ROLE}`, {
          message: {
            id: MESSAGE,
            components: [
              {
                type: 1,
                components: [{ type: 2, label: "Verify", custom_id: `rr:t:${ROLE}` }],
              },
            ],
          },
        }),
      ),
      { ...env, GATEWAY: { getByName: () => gatewayStub(gateway) } },
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("You now have the Verify role.");
  });

  it("ignores grants with non-string role ids", async () => {
    const calls = stubDiscord(() => new Response(null, { status: 204 }));
    const gateway = {
      getPanelConfig: async () => ({ grants: { [ROLE]: [OTHER, 7] } }),
    };
    const response = await handle(
      interaction(
        component(`rr:t:${ROLE}`, {
          message: {
            id: MESSAGE,
            components: [
              {
                type: 1,
                components: [{ type: 2, label: "Verify", custom_id: `rr:t:${ROLE}` }],
              },
            ],
          },
        }),
      ),
      { ...env, GATEWAY: { getByName: () => gatewayStub(gateway) } },
      deps,
    );

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].init.method).toBe("PUT");
    expect(calls[0].url).toBe(
      `https://discord.com/api/v10/guilds/${GUILD}/members/${USER}/roles/${ROLE}`,
    );
  });

  it("renders reply override tokens", async () => {
    stubDiscord(() => new Response(null, { status: 204 }));
    const gateway = {
      getPanelConfig: async () => ({
        replies: { removed: "You are no longer {role}, {user}." },
      }),
    };
    const response = await handle(
      interaction(
        component(`rr:t:${ROLE}`, {
          roles: [ROLE],
          message: {
            id: MESSAGE,
            components: [
              {
                type: 1,
                components: [{ type: 2, label: "Verify", custom_id: `rr:t:${ROLE}` }],
              },
            ],
          },
        }),
      ),
      { ...env, GATEWAY: { getByName: () => gatewayStub(gateway) } },
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe(`You are no longer Verify, <@${USER}>.`);
  });

  it("stores reply overrides with the panel message", async () => {
    stubPanelApi();
    const saved: [string, unknown][] = [];
    const gateway = {
      savePanelConfig: async (messageId: string, config: unknown) =>
        saved.push([messageId, config]),
      deletePanelConfig: async () => {},
    };
    const response = await handle(
      panel({
        channelId: CHANNEL,
        embeds: EMBEDS,
        roles: [ROLE],
        replies: { added: "You are verified." },
      }),
      { ...env, GATEWAY: { getByName: () => gatewayStub(gateway) } },
      deps,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      messageId: MESSAGE,
      replies: { added: "You are verified." },
    });
    expect(saved).toEqual([[MESSAGE, { replies: { added: "You are verified." } }]]);
  });

  it("stores grants with the panel message", async () => {
    stubPanelApi();
    const saved: [string, unknown][] = [];
    const gateway = {
      savePanelConfig: async (messageId: string, config: unknown) =>
        saved.push([messageId, config]),
      deletePanelConfig: async () => {},
    };
    const response = await handle(
      panel({
        channelId: CHANNEL,
        embeds: EMBEDS,
        roles: [ROLE],
        grants: { [ROLE]: [OTHER] },
      }),
      { ...env, GATEWAY: { getByName: () => gatewayStub(gateway) } },
      deps,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      messageId: MESSAGE,
      grants: { [ROLE]: [OTHER] },
    });
    expect(saved).toEqual([[MESSAGE, { grants: { [ROLE]: [OTHER] } }]]);
  });

  it("adds granted roles with the clicked role", async () => {
    const calls = stubDiscord(() => new Response(null, { status: 204 }));
    const gateway = {
      getPanelConfig: async () => ({ grants: { [ROLE]: [OTHER] } }),
    };
    const response = await handle(
      interaction(
        component(`rr:a:${ROLE}`, {
          message: {
            id: MESSAGE,
            components: [
              {
                type: 1,
                components: [{ type: 2, label: "Verify", custom_id: `rr:a:${ROLE}` }],
              },
            ],
          },
        }),
      ),
      { ...env, GATEWAY: { getByName: () => gatewayStub(gateway) } },
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("You now have the Verify role.");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://discord.com/api/v10/guilds/${GUILD}/members/${USER}`);
    expect(calls[0].init.method).toBe("PATCH");
    expect(JSON.parse(calls[0].init.body)).toEqual({ roles: [ROLE, OTHER] });
  });

  it("skips a lower tier grant when the member already has a higher tier", async () => {
    const calls = stubDiscord(() => new Response(null, { status: 204 }));
    const gateway = {
      getPanelConfig: async () => ({ grants: { [ROLE]: [SEED] } }),
    };
    const response = await handle(
      interaction(
        component(`rr:a:${ROLE}`, {
          roles: [SEED, BUD],
          message: {
            id: MESSAGE,
            components: [
              {
                type: 1,
                components: [{ type: 2, label: "Verify", custom_id: `rr:a:${ROLE}` }],
              },
            ],
          },
        }),
      ),
      { ...env, GATEWAY: { getByName: () => gatewayStub(gateway) } },
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("You now have the Verify role.");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `https://discord.com/api/v10/guilds/${GUILD}/members/${USER}/roles/${ROLE}`,
    );
    expect(calls[0].init.method).toBe("PUT");
  });

  it("grants seed when the member has no tier", async () => {
    const calls = stubDiscord(() => new Response(null, { status: 204 }));
    const gateway = {
      getPanelConfig: async () => ({ grants: { [ROLE]: [SEED] } }),
    };
    const response = await handle(
      interaction(
        component(`rr:a:${ROLE}`, {
          message: {
            id: MESSAGE,
            components: [
              {
                type: 1,
                components: [{ type: 2, label: "Verify", custom_id: `rr:a:${ROLE}` }],
              },
            ],
          },
        }),
      ),
      { ...env, GATEWAY: { getByName: () => gatewayStub(gateway) } },
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("You now have the Verify role.");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://discord.com/api/v10/guilds/${GUILD}/members/${USER}`);
    expect(calls[0].init.method).toBe("PATCH");
    expect(JSON.parse(calls[0].init.body)).toEqual({ roles: [ROLE, SEED] });
  });

  it("adds only the missing granted role", async () => {
    const calls = stubDiscord(() => new Response(null, { status: 204 }));
    const gateway = {
      getPanelConfig: async () => ({ grants: { [ROLE]: [OTHER] } }),
    };
    const response = await handle(
      interaction(
        component(`rr:a:${ROLE}`, {
          roles: [ROLE],
          message: {
            id: MESSAGE,
            components: [
              {
                type: 1,
                components: [{ type: 2, label: "Verify", custom_id: `rr:a:${ROLE}` }],
              },
            ],
          },
        }),
      ),
      { ...env, GATEWAY: { getByName: () => gatewayStub(gateway) } },
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("You now have the Verify role.");
    expect(calls).toHaveLength(1);
    expect(calls[0].init.method).toBe("PATCH");
    expect(JSON.parse(calls[0].init.body)).toEqual({ roles: [ROLE, OTHER] });
  });

  it("replies already when the clicked role and its grants are held", async () => {
    const calls = stubNoFetch();
    const gateway = {
      getPanelConfig: async () => ({ grants: { [ROLE]: [OTHER] } }),
    };
    const response = await handle(
      interaction(
        component(`rr:a:${ROLE}`, {
          roles: [ROLE, OTHER],
          message: {
            id: MESSAGE,
            components: [
              {
                type: 1,
                components: [{ type: 2, label: "Verify", custom_id: `rr:a:${ROLE}` }],
              },
            ],
          },
        }),
      ),
      { ...env, GATEWAY: { getByName: () => gatewayStub(gateway) } },
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("You already have the Verify role.");
    expect(calls).toHaveLength(0);
  });

  it("removes only the clicked role when grants are configured", async () => {
    const calls = stubDiscord(() => new Response(null, { status: 204 }));
    const gateway = {
      getPanelConfig: async () => ({ grants: { [ROLE]: [OTHER] } }),
    };
    const response = await handle(
      interaction(
        component(`rr:t:${ROLE}`, {
          roles: [ROLE, OTHER],
          message: {
            id: MESSAGE,
            components: [
              {
                type: 1,
                components: [{ type: 2, label: "Verify", custom_id: `rr:t:${ROLE}` }],
              },
            ],
          },
        }),
      ),
      { ...env, GATEWAY: { getByName: () => gatewayStub(gateway) } },
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("You no longer have the Verify role.");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `https://discord.com/api/v10/guilds/${GUILD}/members/${USER}/roles/${ROLE}`,
    );
    expect(calls[0].init.method).toBe("DELETE");
  });

  it("rejects unknown reply keys", async () => {
    const calls = stubPanelApi();
    const response = await handle(
      panel({
        channelId: CHANNEL,
        embeds: EMBEDS,
        roles: [ROLE],
        replies: { nope: "x" },
      }),
      env,
      deps,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "unsupported reply: nope" });
    expect(calls).toHaveLength(0);
  });

  it("removes a role the member already has", async () => {
    const calls = stubDiscord(() => new Response(null, { status: 204 }));
    const response = await handle(
      interaction(component(`rr:t:${ROLE}`, { roles: [ROLE] })),
      env,
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe(`You no longer have the <@&${ROLE}> role.`);
    expect(calls[0].init.method).toBe("DELETE");
  });

  it("treats a missing role on remove as success", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubDiscord(() => jsonResponse({ code: 10011 }, 404));

    const response = await handle(
      interaction(component(`rr:t:${ROLE}`, { roles: [ROLE] })),
      env,
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe(`You no longer have the <@&${ROLE}> role.`);
  });

  it("does not call Discord when an add-only member already has the role", async () => {
    const calls = stubNoFetch();
    const response = await handle(
      interaction(component(`rr:a:${ROLE}`, { roles: [ROLE] })),
      env,
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe(`You already have the <@&${ROLE}> role.`);
    expect(calls).toHaveLength(0);
  });

  it("adds a missing role for an add-only panel", async () => {
    const calls = stubDiscord(() => new Response(null, { status: 204 }));
    await handle(interaction(component(`rr:a:${ROLE}`)), env, deps);

    expect(calls[0].init.method).toBe("PUT");
  });

  it("swaps to one role in a unique panel with a single request", async () => {
    const calls = stubDiscord(() => jsonResponse({ roles: [ROLE, EXTRA] }));
    const response = await handle(
      interaction(
        component(`rr:u:${ROLE}`, {
          roles: [OTHER, EXTRA],
          message: panelMessage([ROLE, OTHER]),
        }),
      ),
      env,
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe(`You now have the <@&${ROLE}> role.`);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://discord.com/api/v10/guilds/${GUILD}/members/${USER}`);
    expect(calls[0].init.method).toBe("PATCH");
    expect(JSON.parse(calls[0].init.body)).toEqual({ roles: [EXTRA, ROLE] });
    expect(calls[0].init.headers["x-audit-log-reason"]).toBe(
      encodeURIComponent("Self-assigned via role panel"),
    );
  });

  it("deselects the current role in a unique panel", async () => {
    const calls = stubDiscord(() => jsonResponse({ roles: [EXTRA] }));
    const response = await handle(
      interaction(
        component(`rr:u:${ROLE}`, {
          roles: [ROLE, EXTRA],
          message: panelMessage([ROLE, OTHER]),
        }),
      ),
      env,
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe(`You no longer have the <@&${ROLE}> role.`);
    expect(JSON.parse(calls[0].init.body)).toEqual({ roles: [EXTRA] });
  });

  it("reads unique select options from the panel message", async () => {
    const calls = stubDiscord(() => jsonResponse({ roles: [ROLE] }));
    await handle(
      interaction(
        component("rr:u", {
          componentType: 3,
          values: [ROLE],
          roles: [OTHER, EXTRA],
          message: panelMessage([ROLE, OTHER], "u", "select"),
        }),
      ),
      env,
      deps,
    );

    expect(calls[0].init.method).toBe("PATCH");
    expect(JSON.parse(calls[0].init.body)).toEqual({ roles: [EXTRA, ROLE] });
  });

  it("rejects a unique click for a role that is not on the panel", async () => {
    const calls = stubNoFetch();
    const response = await handle(
      interaction(
        component(`rr:u:${ROLE}`, {
          message: panelMessage([OTHER]),
        }),
      ),
      env,
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("This panel is out of date. Ask an admin to repost it.");
    expect(calls).toHaveLength(0);
  });

  it("falls back to a single role update when the panel message is unavailable", async () => {
    const calls = stubDiscord(() => new Response(null, { status: 204 }));
    const response = await handle(interaction(component(`rr:u:${ROLE}`)), env, deps);

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe(`You now have the <@&${ROLE}> role.`);
    expect(calls[0].init.method).toBe("PUT");
  });

  it("explains a hierarchy failure for a unique panel", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubDiscord(() => jsonResponse({ code: 50013 }, 403));

    const response = await handle(
      interaction(
        component(`rr:u:${ROLE}`, {
          message: panelMessage([ROLE, OTHER]),
        }),
      ),
      env,
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe(
      "I can't manage that role. My role must be above it, and I need Manage Roles.",
    );
  });

  it("uses the select value as the role", async () => {
    const calls = stubDiscord(() => new Response(null, { status: 204 }));
    const response = await handle(
      interaction(component("rr:t", { componentType: 3, values: [ROLE] })),
      env,
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe(`You now have the <@&${ROLE}> role.`);
    expect(calls[0].url).toContain(`/roles/${ROLE}`);
  });

  it("rejects an empty select submission", async () => {
    const calls = stubNoFetch();
    const response = await handle(
      interaction(component("rr:t", { componentType: 3, values: [] })),
      env,
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("Select one role at a time.");
    expect(calls).toHaveLength(0);
  });

  it("rejects interactions outside a server", async () => {
    const calls = stubNoFetch();
    const response = await handle(
      interaction(component(`rr:t:${ROLE}`, { guild: undefined, member: false })),
      env,
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("Role panels only work inside the server.");
    expect(calls).toHaveLength(0);
  });

  it("rejects bots", async () => {
    const calls = stubNoFetch();
    const response = await handle(interaction(component(`rr:t:${ROLE}`, { bot: true })), env, deps);

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("Bots can't use role panels.");
    expect(calls).toHaveLength(0);
  });

  it("rejects a missing Manage Roles permission", async () => {
    const calls = stubNoFetch();
    const response = await handle(
      interaction(component(`rr:t:${ROLE}`, { permissions: "0" })),
      env,
      deps,
    );

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("I need the Manage Roles permission to do that.");
    expect(calls).toHaveLength(0);
  });

  it("rejects the @everyone role", async () => {
    const calls = stubNoFetch();
    const response = await handle(interaction(component(`rr:t:${GUILD}`)), env, deps);

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("That role can't be self-assigned.");
    expect(calls).toHaveLength(0);
  });

  it("rejects unknown custom ids", async () => {
    const calls = stubNoFetch();
    const response = await handle(interaction(component("unknown")), env, deps);

    const body = (await response.json()) as { data: { content: string } };
    expect(body.data.content).toBe("This panel is out of date. Ask an admin to repost it.");
    expect(calls).toHaveLength(0);
  });

  it("explains a role hierarchy failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubDiscord(() => jsonResponse({ code: 50013 }, 403));

    const response = await handle(interaction(component(`rr:t:${ROLE}`)), env, deps);
    const body = (await response.json()) as { data: { content: string } };

    expect(body.data.content).toBe(
      "I can't manage that role. My role must be above it, and I need Manage Roles.",
    );
  });

  it("explains rate limiting", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubDiscord(() => jsonResponse({ retry_after: 5 }, 429));

    const response = await handle(interaction(component(`rr:t:${ROLE}`)), env, deps);
    const body = (await response.json()) as { data: { content: string } };

    expect(body.data.content).toBe("Discord is rate limiting me. Try again in a moment.");
  });

  it("explains a Discord outage", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubDiscord(() => {
      throw new Error("offline");
    });

    const response = await handle(interaction(component(`rr:t:${ROLE}`)), env, deps);
    const body = (await response.json()) as { data: { content: string } };

    expect(body.data.content).toBe("Discord is unavailable. Try again.");
  });
});
