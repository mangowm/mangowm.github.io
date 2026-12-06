import { call } from "./discord.js";
import { tiersFromEnv } from "./levelroles.js";
import { ROLE_REPLY_KEYS, roleReply } from "./replies.js";
import { buttonRows, editPanel, panelId, parsePanelId, postPanel, selectRow } from "./panel.js";
import { ephemeral, json } from "./responses.js";

const SNOWFLAKE = /^\d{17,20}$/;
const MANAGE_ROLES = 1n << 28n;
const MAX_ROLES = 25;
const MAX_BUTTON_LABEL = 80;
const MAX_SELECT_LABEL = 100;
const DEFAULT_PLACEHOLDER = "Choose a role";
const PRIMARY = 1;
const SECONDARY = 2;
const SUCCESS = 3;
const MODES = new Set(["toggle", "add", "unique"]);
const MODE_KEYS = { t: "toggle", a: "add", u: "unique" };
const LAYOUTS = new Set(["buttons", "select"]);
const DEFAULT_EMBEDS = [{ title: "Roles", description: "Choose your roles." }];

export const ROLE_NAMESPACE = "rr";

export function parseRoleId(parts) {
  if (!Array.isArray(parts) || parts.length < 1 || parts.length > 2) return null;

  const [key, roleId] = parts;
  const mode = MODE_KEYS[key];
  if (!mode) return null;
  if (roleId !== undefined && !SNOWFLAKE.test(roleId)) return null;

  return { mode, roleId };
}

export function buildRoleComponents(
  roles,
  { mode = "toggle", layout = "buttons", placeholder } = {},
) {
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

export function createRolePanel(request, env) {
  return saveRolePanel(request, env, false);
}

export function editRolePanel(request, env) {
  return saveRolePanel(request, env, true);
}

async function saveRolePanel(request, env, editing) {
  let body;
  try {
    body = await request.json();
  } catch {
    return bad("invalid json");
  }

  const checked = validateRolePanel(body, editing);
  if (checked.error) return bad(checked.error);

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

  let channel;
  try {
    const response = await call(env, `/channels/${channelId}`);
    if (!response.ok) return bad("channel not found");
    channel = await response.json();
  } catch (error) {
    console.error("role panel channel lookup failed", error);
    return json({ error: "discord unavailable" }, 502);
  }

  if (!channel.guild_id) return bad("channel is not in a server");

  let guildRoles;
  try {
    const response = await call(env, `/guilds/${channel.guild_id}/roles`);
    if (!response.ok) return json({ error: "could not read server roles" }, 502);
    guildRoles = await response.json();
  } catch (error) {
    console.error("role panel role lookup failed", error);
    return json({ error: "discord unavailable" }, 502);
  }

  if (!Array.isArray(guildRoles)) return json({ error: "could not read server roles" }, 502);

  const valid = validateGuildRoles(roles, labels, channel.guild_id, guildRoles, grants);
  if (valid.error) return bad(valid.error);

  const components = buildRoleComponents(valid.roles, { mode, layout, placeholder });
  const result = editing
    ? await editPanel(env, { channelId, messageId, embeds, components })
    : await postPanel(env, { channelId, embeds, components });

  if (result.error) return json({ error: result.error }, result.status ?? 502);

  await storePanelConfig(env, result.message.id, { replies, grants });

  return json({
    channelId,
    messageId: result.message.id,
    url: `https://discord.com/channels/${channel.guild_id}/${channelId}/${result.message.id}`,
    roles,
    ...(Object.keys(labels).length ? { labels } : {}),
    ...(Object.keys(replies).length ? { replies } : {}),
    ...(Object.keys(grants).length ? { grants } : {}),
    mode,
    layout,
  });
}

export async function handleRoleComponent(interaction, env, parts) {
  const parsed = parseRoleId(parts);
  if (!parsed) return ephemeral("This panel is out of date. Ask an admin to repost it.");

  if (!interaction.guild_id || !interaction.member?.user?.id) {
    return ephemeral("Role panels only work inside the server.");
  }

  const member = interaction.member;
  if (member.user.bot) return ephemeral("Bots can't use role panels.");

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
    roleId = values[0];
  }

  if (typeof roleId !== "string" || !SNOWFLAKE.test(roleId)) return ephemeral("Unknown role.");
  if (roleId === interaction.guild_id) return ephemeral("That role can't be self-assigned.");

  const memberRoles = Array.isArray(member.roles) ? member.roles : [];
  const has = memberRoles.includes(roleId);
  // Match the reply to the clicked label, which can differ from the Discord role name.
  const roleName = roleLabelFromMessage(interaction.message, roleId) || `<@&${roleId}>`;
  const config = await panelConfig(env, interaction.message?.id);
  const replies = config.replies && typeof config.replies === "object" ? config.replies : {};
  const grants = config.grants && typeof config.grants === "object" ? config.grants : {};
  const vars = { role: roleName, roleId, user: `<@${member.user.id}>`, userId: member.user.id };

  if (parsed.mode === "unique") {
    const result = await applyUniqueRole(env, {
      guildId: interaction.guild_id,
      userId: member.user.id,
      roleId,
      has,
      memberRoles,
      panelRoles: roleIdsFromMessage(interaction.message),
    });

    if (result.error) return ephemeral(result.error);
    return ephemeral(roleReply(has ? "removed" : "added", vars, replies));
  }

  const extra = Array.isArray(grants[roleId]) ? grants[roleId] : [];
  const targets = [roleId, ...grantTargets(env, memberRoles, extra)];

  if (parsed.mode === "add") {
    const missing = targets.filter((id) => !memberRoles.includes(id));
    if (missing.length === 0) return ephemeral(roleReply("already", vars, replies));

    const result = await addRoles(env, {
      guildId: interaction.guild_id,
      userId: member.user.id,
      roleId,
      missing,
      memberRoles,
    });

    if (result.error) return ephemeral(result.error);
    return ephemeral(roleReply("added", vars, replies));
  }

  if (has) {
    const result = await applyRole(env, {
      guildId: interaction.guild_id,
      userId: member.user.id,
      roleId,
      action: "remove",
    });

    if (result.error) return ephemeral(result.error);
    return ephemeral(roleReply("removed", vars, replies));
  }

  const missing = targets.filter((id) => !memberRoles.includes(id));
  const result = await addRoles(env, {
    guildId: interaction.guild_id,
    userId: member.user.id,
    roleId,
    missing,
    memberRoles,
  });

  if (result.error) return ephemeral(result.error);
  return ephemeral(roleReply("added", vars, replies));
}

// Never grant a level tier below one the member already holds.
function grantTargets(env, memberRoles, extra) {
  if (extra.length === 0) return extra;

  const tiers = tiersFromEnv(env);
  if (tiers.length === 0) return extra;

  const held = tiers.filter((tier) => memberRoles.includes(tier.roleId));
  const highest = held.reduce(
    (best, tier) => (!best || tier.level > best.level ? tier : best),
    null,
  );
  if (!highest) return extra;

  return extra.filter((roleId) => {
    const tier = tiers.find((entry) => entry.roleId === roleId);
    return !tier || tier.level > highest.level;
  });
}

async function panelConfig(env, messageId) {
  if (!messageId) return {};

  try {
    const config = await env?.GATEWAY?.getByName("mao")?.getPanelConfig(messageId);
    return config && typeof config === "object" ? config : {};
  } catch (error) {
    console.error("panel config load failed", error);
    return {};
  }
}

async function storePanelConfig(env, messageId, { replies, grants }) {
  try {
    const gateway = env?.GATEWAY?.getByName("mao");
    if (!gateway) return;

    const config = {};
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

function roleLabelFromMessage(message, roleId) {
  const rows = Array.isArray(message?.components) ? message.components : [];

  for (const row of rows) {
    const components = Array.isArray(row?.components) ? row.components : [];
    for (const component of components) {
      if (component.type === 2) {
        const parsed = parsePanelId(component.custom_id);
        if (parsed?.namespace !== ROLE_NAMESPACE) continue;
        const role = parseRoleId(parsed.parts);
        if (role?.roleId === roleId && typeof component.label === "string") {
          return component.label;
        }
      } else if (component.type === 3 && Array.isArray(component.options)) {
        const option = component.options.find((entry) => entry?.value === roleId);
        if (option && typeof option.label === "string") return option.label;
      }
    }
  }

  return null;
}

export async function applyRole(
  env,
  { guildId, userId, roleId, action, reason = "Self-assigned via role panel" },
) {
  const path = `/guilds/${guildId}/members/${userId}/roles/${roleId}`;
  const method = action === "add" ? "PUT" : "DELETE";

  let response;
  try {
    response = await call(env, path, {
      method,
      headers: { "x-audit-log-reason": encodeURIComponent(reason) },
    });
  } catch (error) {
    console.error("role update failed", error);
    return { error: "Discord is unavailable. Try again." };
  }

  if (response.ok) return { ok: true };
  if (action === "remove" && response.status === 404) return { ok: true };

  const detail = await response.json().catch(() => ({}));
  console.error("role update rejected", method, path, response.status, detail);

  return roleFailure(response.status);
}

async function addRoles(env, { guildId, userId, roleId, missing, memberRoles }) {
  if (missing.length === 1 && missing[0] === roleId) {
    return applyRole(env, { guildId, userId, roleId, action: "add" });
  }

  const roles = [...new Set([...memberRoles, ...missing])];
  return patchMemberRoles(env, { guildId, userId, roles });
}

export async function applyUniqueRole(
  env,
  { guildId, userId, roleId, has, memberRoles, panelRoles },
) {
  const panel = Array.isArray(panelRoles) ? panelRoles : [];

  // Without the panel's components we cannot know the other roles, so fall back to a
  // plain toggle rather than guessing.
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

async function patchMemberRoles(env, { guildId, userId, roles }) {
  const path = `/guilds/${guildId}/members/${userId}`;

  let response;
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

function roleFailure(status) {
  if (status === 403) {
    return {
      error: "I can't manage that role. My role must be above it, and I need Manage Roles.",
    };
  }
  if (status === 404) return { error: "That role or member no longer exists." };
  if (status === 429) {
    return { error: "Discord is rate limiting me. Try again in a moment." };
  }
  return { error: "Discord rejected the role change. Try again." };
}

function roleIdsFromMessage(message) {
  const ids = new Set();
  const rows = Array.isArray(message?.components) ? message.components : [];

  for (const row of rows) {
    const components = Array.isArray(row?.components) ? row.components : [];
    for (const component of components) {
      const parsed = parsePanelId(component?.custom_id);
      if (parsed?.namespace !== ROLE_NAMESPACE) continue;

      if (component.type === 2) {
        const role = parseRoleId(parsed.parts);
        if (role?.roleId) ids.add(role.roleId);
      } else if (component.type === 3 && Array.isArray(component.options)) {
        for (const option of component.options) {
          if (typeof option?.value === "string" && SNOWFLAKE.test(option.value)) {
            ids.add(option.value);
          }
        }
      }
    }
  }

  return [...ids];
}

function validateRolePanel(body, editing = false) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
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
  const unknown = Object.keys(body).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) return { error: `unsupported fields: ${unknown.join(", ")}` };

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
  if (editing && (typeof messageId !== "string" || !SNOWFLAKE.test(messageId))) {
    return { error: "invalid messageId" };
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
    if (typeof roleId !== "string" || !SNOWFLAKE.test(roleId)) return { error: "invalid role id" };
  }
  if (!MODES.has(mode)) return { error: "mode must be toggle, add or unique" };
  if (!LAYOUTS.has(layout)) return { error: "layout must be buttons or select" };
  if (typeof placeholder !== "string") return { error: "placeholder must be a string" };
  if (placeholder.length > 150) return { error: "placeholder must be at most 150 characters" };
  if (labels === null || typeof labels !== "object" || Array.isArray(labels)) {
    return { error: "labels must be an object" };
  }

  const custom = {};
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

  if (replies === null || typeof replies !== "object" || Array.isArray(replies)) {
    return { error: "replies must be an object" };
  }

  const customReplies = {};
  for (const [key, value] of Object.entries(replies)) {
    if (!ROLE_REPLY_KEYS.includes(key)) {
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

  if (grants === null || typeof grants !== "object" || Array.isArray(grants)) {
    return { error: "grants must be an object" };
  }

  const customGrants = {};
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

    const ids = [];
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
      ...(editing ? { messageId } : {}),
      embeds,
      roles,
      labels: custom,
      replies: customReplies,
      grants: customGrants,
      mode,
      layout,
      placeholder,
    },
  };
}

function validateGuildRoles(requested, labels, guildId, guildRoles, grants = {}) {
  const byId = new Map(guildRoles.map((role) => [role.id, role]));
  const roles = [];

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

function hasManageRoles(permissions) {
  try {
    return (BigInt(permissions) & MANAGE_ROLES) === MANAGE_ROLES;
  } catch {
    return true;
  }
}

function truncate(value, max) {
  const text = String(value ?? "");
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function bad(error) {
  return json({ error }, 400);
}
