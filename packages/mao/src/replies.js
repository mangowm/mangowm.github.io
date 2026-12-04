const MAX_LENGTH = 2000;

export const DEFAULT_ROLE_REPLIES = {
  added: "You now have the {role} role.",
  removed: "You no longer have the {role} role.",
  already: "You already have the {role} role.",
};

export const ROLE_REPLY_KEYS = Object.keys(DEFAULT_ROLE_REPLIES);

export function renderReply(template, vars = {}) {
  return String(template)
    .replace(/\{(role|roleId|user|userId)\}/g, (match, key) =>
      vars[key] === undefined ? match : String(vars[key]),
    )
    .slice(0, MAX_LENGTH);
}

export function roleReply(kind, vars, overrides = {}) {
  const template = overrides?.[kind] || DEFAULT_ROLE_REPLIES[kind];
  return renderReply(template, vars);
}
