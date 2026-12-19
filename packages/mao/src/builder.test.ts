import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { handle } from "./app.ts";

const env = { DISCORD_BOT_TOKEN: "bot-token", GATEWAY_SECRET: "gateway-secret" };
const deps = {
  getGateway: () => ({
    start: async () => ({}),
    state: async () => ({}),
    importLevels: async () => 0,
    exportLevels: async () => [],
  }),
};

const asset = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../public/${name}`, import.meta.url).href), "utf8");

describe("builder assets", () => {
  it("loads its styles and script as separate files", () => {
    const html = asset("builder.html");

    expect(html).toContain('href="/builder.css"');
    expect(html).toContain('src="/builder.js"');
    expect(html).not.toContain("<style");
  });

  it("includes the multi-file attachment picker", () => {
    const html = asset("builder.html");
    const script = asset("builder.js");

    expect(html).toContain('id="attachments"');
    expect(html).toContain("multiple");
    expect(script).toContain("formData.append(`files[${index}]`");
    expect(script).toContain("MAX_TOTAL_FILE_SIZE");
    expect(script).toContain("MAX_FILE_SIZE = 20 * 1024 * 1024");
    expect(script).toContain("MAX_TOTAL_FILE_SIZE = MAX_REQUEST_SIZE - MAX_FILE_SIZE");
  });

  it("renders role ID and display-name fields for each panel role", () => {
    const html = asset("builder.html");
    const script = asset("builder.js");

    expect(html).toContain('id="role-list"');
    expect(html).toContain('id="add-role"');
    expect(script).toContain('idInput.dataset.roleField = "id"');
    expect(script).toContain('labelInput.dataset.roleField = "label"');
    expect(script).toContain('grantsInput.dataset.roleField = "grants"');
    expect(script).toContain("renderRoleRows");
    expect(script).not.toContain('field("role-details")');
  });

  it("omits Discord-only panel fields from Fluxer payloads", () => {
    const script = asset("builder.js");

    expect(script).toContain("const fluxer = isFluxer();");
    expect(script).toContain('...(fluxer ? {} : { layout: field("layout").value })');
    expect(script).toContain("const replies = {};");
    expect(script).toContain("if (!fluxer) {");
    expect(script).toContain('if (!fluxer && data.layout === "select")');
  });

  it("includes a role's extra grants in the panel payload", () => {
    const html = asset("builder.html");
    const script = asset("builder.js");

    expect(html).toContain("Also grants");
    expect(script).toContain("grants[entry.id] = extra");
    expect(script).toContain("...(Object.keys(grants).length ? { grants } : {})");
  });

  it("lets each panel override its reply text", () => {
    const html = asset("builder.html");
    const script = asset("builder.js");

    expect(html).toContain('id="roleReplyAdded"');
    expect(html).toContain('id="roleReplyRemoved"');
    expect(html).toContain('id="roleReplyAlready"');
    expect(script).toContain('added: "roleReplyAdded"');
    expect(script).toContain("replies[kind] = text");
  });

  it("adds a platform selector preselecting Discord with a Fluxer option", () => {
    const html = asset("builder.html");
    const script = asset("builder.js");

    expect(html).toContain('id="platform"');
    expect(html).toContain('<option value="discord" selected>Discord</option>');
    expect(html).toContain('<option value="fluxer">Fluxer</option>');
    expect(html).toContain("Discord IDs have 17 to 20 digits. Fluxer IDs have 5 to 22 digits.");
    expect(html).toContain("On Fluxer, role panels use reaction roles");
    expect(html.toLowerCase()).toContain("discord or fluxer embed");
    expect(script).toContain('platform: field("platform").value');
  });

  it("includes platform in every payload, including role panels", () => {
    const script = asset("builder.js");

    expect(script).toContain("data.platform = platformValue();");
    expect(script).not.toContain("if (!isPanel()) data.platform");
  });

  it("supports Fluxer reaction panels while keeping Discord panel controls", () => {
    const html = asset("builder.html");
    const script = asset("builder.js");

    expect(script).toContain("const DISCORD_ID = /^\\d{17,20}$/;");
    expect(script).toContain("const FLUXER_ID = /^\\d{5,22}$/;");
    expect(script).toContain('const platformValue = () => (field("platform").value === "fluxer"');
    expect(script).toContain("const platformId = () => (isFluxer() ? FLUXER_ID : DISCORD_ID);");
    expect(script).toContain("platformId().test(role)");
    expect(script).toContain("roleRepliesEl.hidden = fluxer;");
    expect(script).toContain("layoutField.hidden = fluxer;");
    expect(script).toContain("panelFluxerHint.hidden = !fluxer;");
    expect(script).toContain('node("div", "panel-reactions")');
    expect(script).not.toContain("FLUXER_REACTIONS");
    expect(script).not.toContain("panelOption.disabled");
    expect(script).not.toContain("Role panels are Discord-only.");
    expect(html).toContain('id="role-replies"');
    expect(html).toContain('id="layout-field"');
    expect(html).toContain('id="panel-fluxer-hint"');
    expect(html).not.toContain("Role panels are not supported on Fluxer.");
  });

  it("ships a strict content security policy", () => {
    const headers = asset("_headers");

    for (const rule of [
      "Content-Security-Policy: default-src 'none'",
      "script-src 'self'",
      "style-src 'self'",
      "frame-ancestors 'none'",
      "X-Content-Type-Options: nosniff",
      "Referrer-Policy: no-referrer",
    ]) {
      expect(headers).toContain(rule);
    }
  });
});

describe("root", () => {
  it("redirects to the builder", async () => {
    const response = await handle(new Request("https://worker.test/"), env, deps);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://worker.test/builder");
  });
});
