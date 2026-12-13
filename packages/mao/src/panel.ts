import { call } from "./discord.ts";
import { buildEmbeds } from "./embed.ts";
import { ephemeral } from "./responses.ts";

export type ButtonInput = {
  label: string;
  customId: string;
  style?: number;
  emoji?: unknown;
  disabled?: boolean;
};

export type SelectOption = { label: string; value: string };

export type PanelComponent = {
  type: 2 | 3;
  custom_id: string;
  label?: string;
  style?: number;
  emoji?: unknown;
  disabled?: boolean;
  placeholder?: string;
  min_values?: number;
  max_values?: number;
  options?: SelectOption[];
};

export type PanelRow = { type: 1; components: PanelComponent[] };

export type PanelMessage = { id: string } & Record<string, unknown>;

export type PanelSaveResult =
  | { message: PanelMessage; error?: undefined; status?: undefined }
  | { error: string; status: number; message?: undefined };

export type PanelEnv = { DISCORD_BOT_TOKEN: string };

export type PanelInteraction = { data?: { custom_id?: unknown } };

export type PanelHandler<I, E> = (
  interaction: I,
  env: E,
  parts: string[],
) => Response | Promise<Response>;

export function panelId(namespace: string, ...parts: (string | number)[]): string {
  return [namespace, ...parts].join(":");
}

export function parsePanelId(value: unknown): { namespace: string; parts: string[] } | null {
  if (typeof value !== "string") return null;

  const parts = value.split(":");
  if (parts.length < 2) return null;

  const [namespace, ...rest] = parts;
  if (!namespace || rest.some((part) => part.length === 0)) return null;

  return { namespace, parts: rest };
}

export function buttonRows(buttons: readonly ButtonInput[], perRow = 5): PanelRow[] {
  const size = Math.min(Math.max(perRow, 1), 5);
  const rows: PanelRow[] = [];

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
}: {
  customId: string;
  placeholder: string;
  options: SelectOption[];
  minValues?: number;
  maxValues?: number;
  disabled?: boolean;
}): PanelRow[] {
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

export function postPanel(
  env: PanelEnv,
  {
    channelId,
    embeds,
    components,
  }: { channelId: string; embeds: unknown; components?: PanelRow[] },
): Promise<PanelSaveResult> {
  return savePanel(env, { channelId, embeds, components });
}

export function editPanel(
  env: PanelEnv,
  {
    channelId,
    messageId,
    embeds,
    components,
  }: { channelId: string; messageId: string; embeds: unknown; components?: PanelRow[] },
): Promise<PanelSaveResult> {
  return savePanel(env, { channelId, messageId, embeds, components });
}

async function savePanel(
  env: PanelEnv,
  {
    channelId,
    messageId,
    embeds,
    components,
  }: { channelId: string; messageId?: string; embeds: unknown; components?: PanelRow[] },
): Promise<PanelSaveResult> {
  const built = buildEmbeds(embeds);
  if (built.error !== undefined) return { error: built.error, status: 400 };

  const editing = typeof messageId === "string";
  const failure = editing ? "could not edit the panel" : "could not post the panel";
  const path = editing
    ? `/channels/${channelId}/messages/${messageId}`
    : `/channels/${channelId}/messages`;

  let response: Response;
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

  let message: unknown;
  try {
    message = await response.json();
  } catch (error) {
    console.error("panel save returned invalid json", error);
    return { error: failure, status: 502 };
  }

  if (!isRecord(message) || typeof message.id !== "string") {
    return { error: failure, status: 502 };
  }
  return { message: message as PanelMessage };
}

export async function handlePanelComponent<I extends PanelInteraction, E>(
  interaction: I,
  env: E,
  handlers: Record<string, PanelHandler<I, E>>,
): Promise<Response> {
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
