export const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

export const reply = (data: Record<string, unknown>): Response => json({ type: 4, data });

export const ephemeral = (content: string, data: Record<string, unknown> = {}): Response =>
  reply({ content, flags: 64, allowed_mentions: { parse: [] }, ...data });

export const deferred = (): Response => json({ type: 5, data: { flags: 64 } });
