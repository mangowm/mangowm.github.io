import { call } from "./discord.ts";
import { call as fluxerCall } from "./fluxer.ts";
import { tiersFromEnv, type TierEnv } from "./levelroles.ts";
import { isPlatform, type Platform } from "./platform.ts";
import { ROLE_REPLY_KEYS, roleReply } from "./replies.ts";
import {
  buttonRows,
  editPanel,
  panelId,
  parsePanelId,
  postPanel,
  selectRow,
  type PanelRow,
} from "./panel.ts";
import { ephemeral, json } from "./responses.ts";

const SNOWFLAKE = /^\d{17,20}$/;
const MANAGE_ROLES = 1n << 28n;
const MAX_ROLES = 25;
const MAX_BUTTON_LABEL = 80;
const MAX_SELECT_LABEL = 100;
const DEFAULT_PLACEHOLDER = "Choose a role";
const PRIMARY = 1;
const SECONDARY = 2;
const SUCCESS = 3;
const MODES: ReadonlySet<string> = new Set(["toggle", "add", "unique"]);
const LAYOUTS: ReadonlySet<string> = new Set(["buttons", "select"]);
const DEFAULT_EMBEDS = [{ title: "Roles", description: "Choose your roles." }];

export const ROLE_NAMESPACE = "rr";

export type RoleMode = "toggle" | "add" | "unique";
export type RoleLayout = "buttons" | "select";

const MODE_KEYS: Record<string, RoleMode> = { t: "toggle", a: "add", u: "unique" };

export type RolePanelRole = { id: string; name: string; label?: string };

export type RoleInteraction = {
  guild_id?: string;
  app_permissions?: string;
  member?: { user?: { id?: string; bot?: boolean }; roles?: string[] };
  data?: { custom_id?: unknown; component_type?: number; values?: unknown[] };
  message?: { id?: string; components?: unknown[] };
};

export type RoleEnv = TierEnv & {
  DISCORD_BOT_TOKEN: string;
  FLUXER_BOT_TOKEN?: string;
  FLUXER_API_URL?: string;
  FLUXER_GATEWAY_URL?: string;
  FLUXER_MEDIA_URL?: string;
  GATEWAY?: {
    getByName(name: string):
      | {
          getPanelConfig(messageId: string): unknown;
          savePanelConfig(messageId: string, config: unknown): unknown;
          deletePanelConfig(messageId: string): unknown;
        }
      | undefined;
  };
};

export type RoleResult = { ok: true; error?: undefined } | { error: string; ok?: undefined };

export type ValidatedRolePanel = {
  channelId: string;
  messageId?: string;
  embeds: unknown;
  roles: string[];
  labels: Record<string, string>;
  replies: Record<string, string>;
  grants: Record<string, string[]>;
  mode: RoleMode;
  layout: RoleLayout;
  placeholder: string;
};

export type RolePanelValidation =
  | { value: ValidatedRolePanel; error?: undefined }
  | { error: string; value?: undefined };

type GuildRole = { id: string; name: string; managed?: boolean };

type GuildRoleValidation =
  | { roles: RolePanelRole[]; error?: undefined }
  | { error: string; roles?: undefined };

export function parseRoleId(parts: unknown): { mode: RoleMode; roleId: string | undefined } | null {
  if (!Array.isArray(parts) || parts.length < 1 || parts.length > 2) return null;

  const [key, roleId] = parts as unknown[];
  const mode = typeof key === "string" ? MODE_KEYS[key] : undefined;
  if (!mode) return null;
  if (roleId !== undefined && (typeof roleId !== "string" || !SNOWFLAKE.test(roleId))) return null;

  return { mode, roleId: roleId as string | undefined };
}

export function buildRoleComponents(
  roles: readonly RolePanelRole[],
  {
    mode = "toggle",
    layout = "buttons",
    placeholder,
  }: { mode?: RoleMode; layout?: RoleLayout; placeholder?: string } = {},
): PanelRow[] {
  const key = mode === "add" ? "a" : mode === "unique" ? "u" : "t";

  if (layout === "select") {
    return selectRow({
      customId: panelId(ROLE_NAMESPACE, key),
      placeholder: placeholder || DEFAULT_PLACEHOLDER,
      options: roles.map((role) => ({
        label: truncate(role.label || role.name || role.id, MAX_SELECT_LABEL),
        value: role.id,
      })),
    });
  }

  return buttonRows(
    roles.map((role) => ({
      label: truncate(role.label || role.name || role.id, MAX_BUTTON_LABEL),
      customId: panelId(ROLE_NAMESPACE, key, role.id),
      style: mode === "add" ? SUCCESS : mode === "unique" ? PRIMARY : SECONDARY,
    })),
  );
}

export function createRolePanel(request: Request, env: RoleEnv): Promise<Response> {
  return saveRolePanel(request, env, false);
}

export function editRolePanel(request: Request, env: RoleEnv): Promise<Response> {
  return saveRolePanel(request, env, true);
}

async function saveRolePanel(request: Request, env: RoleEnv, editing: boolean): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return bad("invalid json");
  }

  if (!isRecord(body)) return bad("invalid platform");

  const { platform, ...rest } = body;
  if (!isPlatform(platform)) return bad("invalid platform");
  if (platform === "fluxer") {
    return json({ error: "Role panels are not supported on Fluxer." }, 400);
  }
  body = rest;

  const checked = validateRolePanel(body, editing);
  if (checked.error !== undefined) return bad(checked.error);

  const {
    channelId,
    messageId,
    embeds,
    roles,
    labels,
    replies,
    grants,
    mode,
    layout,
    placeholder,
  } = checked.value;

  let guildId: string;
  try {
    const response = await call(env, `/channels/${channelId}`);
    if (!response.ok) return bad("channel not found");
    const channel: unknown = await response.json();
    if (!isRecord(channel) || typeof channel.guild_id !== "string") {
      return bad("channel is not in a server");
    }
    guildId = channel.guild_id;
  } catch (error) {
    console.error("role panel channel lookup failed", error);
    return json({ error: "discord unavailable" }, 502);
  }

  let guildRoles: GuildRole[];
  try {
    const response = await call(env, `/guilds/${guildId}/roles`);
    if (!response.ok) return json({ error: "could not read server roles" }, 502);
    const rolesResponse: unknown = await response.json();
    if (!Array.isArray(rolesResponse) || !rolesResponse.every(isGuildRole)) {
      return json({ error: "could not read server roles" }, 502);
    }
    guildRoles = rolesResponse;
  } catch (error) {
    console.error("role panel role lookup failed", error);
    return json({ error: "discord unavailable" }, 502);
  }

  const valid = validateGuildRoles(roles, labels, guildId, guildRoles, grants);
  if (valid.error !== undefined) return bad(valid.error);

  const components = buildRoleComponents(valid.roles, { mode, layout, placeholder });
  const result =
    messageId !== undefined
      ? await editPanel(env, { channelId, messageId, embeds, components })
      : await postPanel(env, { channelId, embeds, components });

  if (result.error !== undefined) return json({ error: result.error }, result.status ?? 502);

  await storePanelConfig(env, result.message.id, { replies, grants });

  return json({
    channelId,
    messageId: result.message.id,
    url: `https://discord.com/channels/${guildId}/${channelId}/${result.message.id}`,
    roles,
    ...(Object.keys(labels).length ? { labels } : {}),
    ...(Object.keys(replies).length ? { replies } : {}),
    ...(Object.keys(grants).length ? { grants } : {}),
    mode,
    layout,
  });
}

export async function handleRoleComponent(
  interaction: RoleInteraction,
  env: RoleEnv,
  parts: unknown,
): Promise<Response> {
  const parsed = parseRoleId(parts);
  if (!parsed) return ephemeral("This panel is out of date. Ask an admin to repost it.");

  const member = interaction.member;
  const user = member?.user;
  const guildId = interaction.guild_id;
  if (!guildId || !member || !user?.id) {
    return ephemeral("Role panels only work inside the server.");
  }

  if (user.bot) return ephemeral("Bots can't use role panels.");

  if (interaction.app_permissions !== undefined && !hasManageRoles(interaction.app_permissions)) {
    return ephemeral("I need the Manage Roles permission to do that.");
  }

  let roleId = parsed.roleId;
  if (roleId === undefined) {
    if (interaction.data?.component_type !== 3) {
      return ephemeral("This panel is out of date. Ask an admin to repost it.");
    }
    const values = interaction.data.values;
    if (!Array.isArray(values) || values.length !== 1) {
      return ephemeral("Select one role at a time.");
    }
    roleId = values[0] as string | undefined;
  }

  if (typeof roleId !== "string" || !SNOWFLAKE.test(roleId)) return ephemeral("Unknown role.");
  if (roleId === guildId) return ephemeral("That role can't be self-assigned.");

  const memberRoles = Array.isArray(member.roles) ? member.roles : [];
  const has = memberRoles.includes(roleId);
  // Match the reply to the clicked label, which can differ from the Discord role name.
  const roleName = roleLabelFromMessage(interaction.message, roleId) || `<@&${roleId}>`;
  const config = await panelConfig(env, interaction.message?.id);
  const replies = stringRecord(config.replies);
  const grants = grantRecord(config.grants);
  const vars = { role: roleName, roleId, user: `<@${user.id}>`, userId: user.id };

  if (parsed.mode === "unique") {
    const result = await applyUniqueRole(env, {
      guildId,
      userId: user.id,
      roleId,
      has,
      memberRoles,
      panelRoles: roleIdsFromMessage(interaction.message),
    });

    if (result.error !== undefined) return ephemeral(result.error);
    return ephemeral(roleReply(has ? "removed" : "added", vars, replies));
  }

  const extra = grants[roleId] ?? [];
  const targets = [roleId, ...grantTargets(env, memberRoles, extra)];

  if (parsed.mode === "add") {
    const missing = targets.filter((id) => !memberRoles.includes(id));
    if (missing.length === 0) return ephemeral(roleReply("already", vars, replies));

    const result = await addRoles(env, {
      guildId,
      userId: user.id,
      roleId,
      missing,
      memberRoles,
    });

    if (result.error !== undefined) return ephemeral(result.error);
    return ephemeral(roleReply("added", vars, replies));
  }

  if (has) {
    const result = await applyRole(env, {
      guildId,
      userId: user.id,
      roleId,
      action: "remove",
    });

    if (result.error !== undefined) return ephemeral(result.error);
    return ephemeral(roleReply("removed", vars, replies));
  }

  const missing = targets.filter((id) => !memberRoles.includes(id));
  const result = await addRoles(env, {
    guildId,
    userId: user.id,
    roleId,
    missing,
    memberRoles,
  });

  if (result.error !== undefined) return ephemeral(result.error);
  return ephemeral(roleReply("added", vars, replies));
}

// Never grant a level tier below one the member already holds.
function grantTargets(env: TierEnv, memberRoles: string[], extra: string[]): string[] {
  if (extra.length === 0) return extra;

  const tiers = tiersFromEnv(env);
  if (tiers.length === 0) return extra;

  const held = tiers.filter((tier) => memberRoles.includes(tier.roleId));
  const highest = held.reduce(
    (best, tier) => (!best || tier.level > best.level ? tier : best),
    null as (typeof tiers)[number] | null,
  );
  if (!highest) return extra;

  return extra.filter((roleId) => {
    const tier = tiers.find((entry) => entry.roleId === roleId);
    return !tier || tier.level > highest.level;
  });
}

async function panelConfig(
  env: RoleEnv,
  messageId: string | undefined,
): Promise<{ replies?: unknown; grants?: unknown }> {
  if (!messageId) return {};

  try {
    const config = await env.GATEWAY?.getByName("mao")?.getPanelConfig(messageId);
    return isRecord(config) ? config : {};
  } catch (error) {
    console.error("panel config load failed", error);
    return {};
  }
}

async function storePanelConfig(
  env: RoleEnv,
  messageId: string,
  { replies, grants }: { replies: Record<string, string>; grants: Record<string, string[]> },
): Promise<void> {
  try {
    const gateway = env.GATEWAY?.getByName("mao");
    if (!gateway) return;

    const config: { replies?: Record<string, string>; grants?: Record<string, string[]> } = {};
    if (Object.keys(replies).length > 0) config.replies = replies;
    if (Object.keys(grants).length > 0) config.grants = grants;

    if (Object.keys(config).length > 0) {
      await gateway.savePanelConfig(messageId, config);
    } else {
      await gateway.deletePanelConfig(messageId);
    }
  } catch (error) {
    console.error("panel config save failed", error);
  }
}

function roleLabelFromMessage(message: unknown, roleId: string): string | null {
  for (const component of messageComponents(message)) {
    if (component.type === 2) {
      const parsed = parsePanelId(component.custom_id);
      if (parsed?.namespace !== ROLE_NAMESPACE) continue;
      const role = parseRoleId(parsed.parts);
      if (role?.roleId === roleId && typeof component.label === "string") {
        return component.label;
      }
    } else if (component.type === 3 && Array.isArray(component.options)) {
      const option = component.options.find((entry) => isRecord(entry) && entry.value === roleId);
      if (isRecord(option) && typeof option.label === "string") return option.label;
    }
  }

  return null;
}

export async function applyRole(
  env: RoleEnv,
  {
    guildId,
    userId,
    roleId,
    action,
    reason = "Self-assigned via role panel",
    platform = "discord",
  }: {
    guildId: string;
    userId: string;
    roleId: string;
    action: "add" | "remove";
    reason?: string;
    platform?: Platform;
  },
): Promise<RoleResult> {
  if (platform === "fluxer" && !env.FLUXER_BOT_TOKEN) {
    return { error: "Fluxer role updates are not configured." };
  }

  const path = `/guilds/${guildId}/members/${userId}/roles/${roleId}`;
  const method = action === "add" ? "PUT" : "DELETE";
  const update = platform === "fluxer" ? fluxerCall : call;

  let response: Response;
  try {
    response = await update(env, path, {
      method,
      headers: { "x-audit-log-reason": encodeURIComponent(reason) },
    });
  } catch (error) {
    console.error("role update failed", error);
    return {
      error:
        platform === "fluxer"
          ? "Fluxer is unavailable. Try again."
          : "Discord is unavailable. Try again.",
    };
  }

  if (response.ok) return { ok: true };
  if (action === "remove" && response.status === 404) return { ok: true };

  const detail = await response.json().catch(() => ({}));
  console.error("role update rejected", method, path, response.status, detail);

  return roleFailure(response.status, platform);
}

async function addRoles(
  env: RoleEnv,
  {
    guildId,
    userId,
    roleId,
    missing,
    memberRoles,
  }: {
    guildId: string;
    userId: string;
    roleId: string;
    missing: string[];
    memberRoles: string[];
  },
): Promise<RoleResult> {
  if (missing.length === 1 && missing[0] === roleId) {
    return applyRole(env, { guildId, userId, roleId, action: "add" });
  }

  const roles = [...new Set([...memberRoles, ...missing])];
  return patchMemberRoles(env, { guildId, userId, roles });
}

export async function applyUniqueRole(
  env: RoleEnv,
  {
    guildId,
    userId,
    roleId,
    has,
    memberRoles,
    panelRoles,
  }: {
    guildId: string;
    userId: string;
    roleId: string;
    has: boolean;
    memberRoles: string[];
    panelRoles: unknown;
  },
): Promise<RoleResult> {
  const panel = Array.isArray(panelRoles)
    ? panelRoles.filter((role): role is string => typeof role === "string")
    : [];

  // Without the panel components, fall back to a plain toggle.
  if (!Array.isArray(memberRoles) || panel.length === 0) {
    return applyRole(env, { guildId, userId, roleId, action: has ? "remove" : "add" });
  }

  if (!panel.includes(roleId)) {
    return { error: "This panel is out of date. Ask an admin to repost it." };
  }

  const exposed = new Set(panel);
  const next = memberRoles.filter((id) => !exposed.has(id));
  if (!has) next.push(roleId);

  return patchMemberRoles(env, { guildId, userId, roles: next });
}

async function patchMemberRoles(
  env: RoleEnv,
  { guildId, userId, roles }: { guildId: string; userId: string; roles: string[] },
): Promise<RoleResult> {
  const path = `/guilds/${guildId}/members/${userId}`;

  let response: Response;
  try {
    response = await call(env, path, {
      method: "PATCH",
      body: JSON.stringify({ roles }),
      headers: { "x-audit-log-reason": encodeURIComponent("Self-assigned via role panel") },
    });
  } catch (error) {
    console.error("role update failed", error);
    return { error: "Discord is unavailable. Try again." };
  }

  if (response.ok) return { ok: true };

  const detail = await response.json().catch(() => ({}));
  console.error("role update rejected", "PATCH", path, response.status, detail);

  return roleFailure(response.status);
}

function roleFailure(status: number, platform: Platform = "discord"): RoleResult {
  if (status === 403) {
    return {
      error: "I can't manage that role. My role must be above it, and I need Manage Roles.",
    };
  }
  if (status === 404) return { error: "That role or member no longer exists." };
  if (status === 429) {
    return {
      error:
        platform === "fluxer"
          ? "Fluxer is rate limiting me. Try again in a moment."
          : "Discord is rate limiting me. Try again in a moment.",
    };
  }
  return {
    error:
      platform === "fluxer"
        ? "Fluxer rejected the role change. Try again."
        : "Discord rejected the role change. Try again.",
  };
}

function roleIdsFromMessage(message: unknown): string[] {
  const ids = new Set<string>();

  for (const component of messageComponents(message)) {
    const parsed = parsePanelId(component.custom_id);
    if (parsed?.namespace !== ROLE_NAMESPACE) continue;

    if (component.type === 2) {
      const role = parseRoleId(parsed.parts);
      if (role?.roleId) ids.add(role.roleId);
    } else if (component.type === 3 && Array.isArray(component.options)) {
      for (const option of component.options) {
        if (isRecord(option) && typeof option.value === "string" && SNOWFLAKE.test(option.value)) {
          ids.add(option.value);
        }
      }
    }
  }

  return [...ids];
}

function validateRolePanel(body: unknown, editing = false): RolePanelValidation {
  if (!isRecord(body)) {
    return { error: "expected an object" };
  }

  const allowed = [
    "channelId",
    "embeds",
    "roles",
    "labels",
    "replies",
    "grants",
    "mode",
    "layout",
    "placeholder",
  ];
  if (editing) allowed.push("messageId");
  const unsupported = Object.keys(body).filter((key) => !allowed.includes(key));
  if (unsupported.length > 0) {
    return { error: `unsupported fields: ${unsupported.join(", ")}` };
  }

  const {
    channelId,
    messageId,
    embeds = DEFAULT_EMBEDS,
    roles,
    labels = {},
    replies = {},
    grants = {},
    mode = "toggle",
    layout = "buttons",
    placeholder = DEFAULT_PLACEHOLDER,
  } = body;

  if (typeof channelId !== "string" || !SNOWFLAKE.test(channelId)) {
    return { error: "invalid channelId" };
  }

  let validMessageId: string | undefined;
  if (editing) {
    if (typeof messageId !== "string" || !SNOWFLAKE.test(messageId)) {
      return { error: "invalid messageId" };
    }
    validMessageId = messageId;
  }

  if (!Array.isArray(embeds)) return { error: "embeds must be an array" };
  if (!Array.isArray(roles) || roles.length === 0) {
    return { error: "roles must be a non-empty array" };
  }
  if (roles.length > MAX_ROLES) {
    return { error: `roles must contain at most ${MAX_ROLES} entries` };
  }
  if (new Set(roles).size !== roles.length) return { error: "roles must be unique" };
  for (const roleId of roles) {
    if (typeof roleId !== "string" || !SNOWFLAKE.test(roleId)) {
      return { error: "invalid role id" };
    }
  }
  if (!isRoleMode(mode)) return { error: "mode must be toggle, add or unique" };
  if (!isRoleLayout(layout)) return { error: "layout must be buttons or select" };
  if (typeof placeholder !== "string") return { error: "placeholder must be a string" };
  if (placeholder.length > 150) {
    return { error: "placeholder must be at most 150 characters" };
  }
  if (!isRecord(labels)) {
    return { error: "labels must be an object" };
  }

  const custom: Record<string, string> = {};
  const maxLabel = layout === "select" ? MAX_SELECT_LABEL : MAX_BUTTON_LABEL;
  for (const [roleId, label] of Object.entries(labels)) {
    if (!SNOWFLAKE.test(roleId) || !roles.includes(roleId)) {
      return { error: `label for unknown role: ${roleId}` };
    }
    if (typeof label !== "string") {
      return { error: `label for ${roleId} must be a string` };
    }

    const text = label.trim();
    if (!text) continue;
    if (text.length > maxLabel) {
      return { error: `label for ${roleId} must be at most ${maxLabel} characters` };
    }
    if (/[\r\n]/.test(text)) {
      return { error: `label for ${roleId} must be a single line` };
    }

    custom[roleId] = text;
  }

  if (!isRecord(replies)) {
    return { error: "replies must be an object" };
  }

  const customReplies: Record<string, string> = {};
  for (const [key, value] of Object.entries(replies)) {
    if (!(ROLE_REPLY_KEYS as readonly string[]).includes(key)) {
      return { error: `unsupported reply: ${key}` };
    }
    if (typeof value !== "string") {
      return { error: `reply ${key} must be a string` };
    }

    const text = value.trim();
    if (!text) continue;
    if (text.length > 2000) {
      return { error: `reply ${key} must be at most 2000 characters` };
    }
    customReplies[key] = text;
  }

  if (!isRecord(grants)) {
    return { error: "grants must be an object" };
  }

  const customGrants: Record<string, string[]> = {};
  for (const [roleId, extra] of Object.entries(grants)) {
    if (!SNOWFLAKE.test(roleId) || !roles.includes(roleId)) {
      return { error: `grant for unknown role: ${roleId}` };
    }
    if (!Array.isArray(extra)) {
      return { error: `grants for ${roleId} must be an array` };
    }
    if (new Set(extra).size !== extra.length) {
      return { error: `duplicate grant for ${roleId}` };
    }

    const ids: string[] = [];
    for (const id of extra) {
      if (typeof id !== "string" || !SNOWFLAKE.test(id)) {
        return { error: `invalid grant role for ${roleId}` };
      }
      if (id === roleId) {
        return { error: "a role cannot grant itself" };
      }
      ids.push(id);
    }

    if (ids.length > 0) customGrants[roleId] = ids;
  }

  if (mode === "unique" && Object.keys(customGrants).length > 0) {
    return { error: "grants are not supported with unique mode" };
  }

  return {
    value: {
      channelId,
      ...(editing ? { messageId: validMessageId as string } : {}),
      embeds,
      roles: roles as string[],
      labels: custom,
      replies: customReplies,
      grants: customGrants,
      mode,
      layout,
      placeholder,
    },
  };
}

function validateGuildRoles(
  requested: string[],
  labels: Record<string, string>,
  guildId: string,
  guildRoles: GuildRole[],
  grants: Record<string, string[]> = {},
): GuildRoleValidation {
  const byId = new Map(guildRoles.map((role) => [role.id, role]));
  const roles: RolePanelRole[] = [];

  for (const roleId of requested) {
    const role = byId.get(roleId);
    if (!role) return { error: `unknown role: ${roleId}` };
    if (role.id === guildId) return { error: "the @everyone role cannot be self-assigned" };
    if (role.managed) return { error: `role ${role.name} is managed by an integration` };
    roles.push({
      id: role.id,
      name: role.name,
      ...(labels[role.id] ? { label: labels[role.id] } : {}),
    });
  }

  for (const extra of Object.values(grants)) {
    for (const roleId of extra) {
      const role = byId.get(roleId);
      if (!role) return { error: `unknown role: ${roleId}` };
      if (role.id === guildId) return { error: "the @everyone role cannot be granted" };
      if (role.managed) return { error: `role ${role.name} is managed by an integration` };
    }
  }

  return { roles };
}

function hasManageRoles(permissions: string): boolean {
  try {
    return (BigInt(permissions) & MANAGE_ROLES) === MANAGE_ROLES;
  } catch {
    return true;
  }
}

function truncate(value: string | undefined, max: number): string {
  const text = String(value ?? "");
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function bad(error: string): Response {
  return json({ error }, 400);
}

function messageComponents(message: unknown): Record<string, unknown>[] {
  if (!isRecord(message) || !Array.isArray(message.components)) return [];

  const components: Record<string, unknown>[] = [];
  for (const row of message.components) {
    if (!isRecord(row) || !Array.isArray(row.components)) continue;
    for (const component of row.components) {
      if (isRecord(component)) components.push(component);
    }
  }
  return components;
}

function stringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};

  const record: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") record[key] = entry;
  }
  return record;
}

function grantRecord(value: unknown): Record<string, string[]> {
  if (!isRecord(value)) return {};

  const record: Record<string, string[]> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!Array.isArray(entry)) continue;
    const ids = entry.filter((id): id is string => typeof id === "string");
    if (ids.length === entry.length) record[key] = ids;
  }
  return record;
}

function isRoleMode(value: unknown): value is RoleMode {
  return typeof value === "string" && MODES.has(value);
}

function isRoleLayout(value: unknown): value is RoleLayout {
  return typeof value === "string" && LAYOUTS.has(value);
}

function isGuildRole(value: unknown): value is GuildRole {
  return isRecord(value) && typeof value.id === "string" && typeof value.name === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
