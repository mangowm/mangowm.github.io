import { call } from "./discord.js";
import { buildEmbeds } from "./embed.js";
import { ephemeral } from "./responses.js";

export function panelId(namespace, ...parts) {
  return [namespace, ...parts].join(":");
}

export function parsePanelId(value) {
  if (typeof value !== "string") return null;

  const parts = value.split(":");
  if (parts.length < 2) return null;

  const [namespace, ...rest] = parts;
  if (!namespace || rest.some((part) => part.length === 0)) return null;

  return { namespace, parts: rest };
}

export function buttonRows(buttons, perRow = 5) {
  const size = Math.min(Math.max(perRow, 1), 5);
  const rows = [];

  for (let index = 0; index < buttons.length; index += size) {
    rows.push({
      type: 1,
      components: buttons.slice(index, index + size).map((button) => ({
        type: 2,
        style: button.style ?? 2,
        label: button.label,
        custom_id: button.customId,
        ...(button.emoji === undefined ? {} : { emoji: button.emoji }),
        ...(button.disabled === undefined ? {} : { disabled: button.disabled }),
      })),
    });
  }

  return rows;
}

export function selectRow({
  customId,
  placeholder,
  options,
  minValues = 1,
  maxValues = 1,
  disabled,
}) {
  return [
    {
      type: 1,
      components: [
        {
          type: 3,
          custom_id: customId,
          placeholder,
          min_values: minValues,
          max_values: maxValues,
          options,
          ...(disabled === undefined ? {} : { disabled }),
        },
      ],
    },
  ];
}

export function postPanel(env, { channelId, embeds, components }) {
  return savePanel(env, { channelId, embeds, components });
}

export function editPanel(env, { channelId, messageId, embeds, components }) {
  return savePanel(env, { channelId, messageId, embeds, components });
}

async function savePanel(env, { channelId, messageId, embeds, components }) {
  const built = buildEmbeds(embeds);
  if (built.error) return { error: built.error, status: 400 };

  const editing = typeof messageId === "string";
  const failure = editing ? "could not edit the panel" : "could not post the panel";
  const path = editing
    ? `/channels/${channelId}/messages/${messageId}`
    : `/channels/${channelId}/messages`;

  let response;
  try {
    response = await call(env, path, {
      method: editing ? "PATCH" : "POST",
      body: JSON.stringify({
        embeds: built.embeds,
        components,
        allowed_mentions: { parse: [] },
      }),
    });
  } catch (error) {
    console.error("panel save failed", error);
    return { error: "discord unavailable", status: 502 };
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("panel save failed", response.status, detail);
    return { error: failure, status: 502 };
  }

  let message;
  try {
    message = await response.json();
  } catch (error) {
    console.error("panel save returned invalid json", error);
    return { error: failure, status: 502 };
  }

  if (typeof message?.id !== "string") return { error: failure, status: 502 };
  return { message };
}

export async function handlePanelComponent(interaction, env, handlers) {
  const parsed = parsePanelId(interaction.data?.custom_id);
  if (!parsed) return ephemeral("This panel is out of date. Ask an admin to repost it.");

  const handler = handlers[parsed.namespace];
  if (typeof handler !== "function") {
    return ephemeral("This panel is out of date. Ask an admin to repost it.");
  }

  try {
    return await handler(interaction, env, parsed.parts);
  } catch (error) {
    console.error("panel interaction failed", error);
    return ephemeral("Something went wrong. Try again.");
  }
}
