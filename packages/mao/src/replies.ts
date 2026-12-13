const MAX_LENGTH = 2000;

export type RoleReplyKind = "added" | "removed" | "already";
export type RoleReplyVars = Record<string, string | number | undefined>;
export type RoleReplyOverrides = Partial<Record<RoleReplyKind, string>>;

export const DEFAULT_ROLE_REPLIES: Record<RoleReplyKind, string> = {
  added: "You now have the {role} role.",
  removed: "You no longer have the {role} role.",
  already: "You already have the {role} role.",
};

export const ROLE_REPLY_KEYS = Object.keys(DEFAULT_ROLE_REPLIES);

export function renderReply(template: string, vars: RoleReplyVars = {}): string {
  return String(template)
    .replace(/\{(role|roleId|user|userId)\}/g, (match: string, key: string) =>
      vars[key] === undefined ? match : String(vars[key]),
    )
    .slice(0, MAX_LENGTH);
}

export function roleReply(
  kind: RoleReplyKind,
  vars: RoleReplyVars,
  overrides: RoleReplyOverrides = {},
): string {
  const template = overrides[kind] || DEFAULT_ROLE_REPLIES[kind];
  return renderReply(template, vars);
}
