export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

export const reply = (data) => json({ type: 4, data });

export const ephemeral = (content, data = {}) =>
  reply({ content, flags: 64, allowed_mentions: { parse: [] }, ...data });

export const deferred = () => json({ type: 5, data: { flags: 64 } });
