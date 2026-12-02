import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { handle } from "./app.js";

const SECRET = "super-secret-value";
const env = { GATEWAY_SECRET: SECRET };
const deps = { getGateway: () => ({ start: async () => ({}), state: async () => ({}) }) };

const asset = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8");

describe("embed builder", () => {
  it("serves a static page with separated styles and script", () => {
    const html = asset("builder.html");

    expect(html).toContain("<title>mao embed builder</title>");
    expect(html).toContain('href="/builder.css"');
    expect(html).toContain('src="/builder.js"');
    expect(html).toContain('id="json-dialog"');
    expect(html).toContain('<template id="field-template">');
    expect(html).toContain('id="type"');
    expect(html).toContain('id="action"');
    expect(html).toContain('id="message"');
    expect(html).toContain('id="message-field"');
    expect(html).toContain('id="edit-last"');
    expect(html).toContain('id="panel-section"');
    expect(html).toContain('id="roles"');
    expect(html).toContain('id="mode"');
    expect(html).toContain('value="unique"');
    expect(html).toContain('id="layout"');
    expect(html).toContain('id="placeholder"');
    expect(html).not.toContain("<style");
    expect(html).not.toContain(SECRET);

    expect(asset("builder.css")).toContain(".embed .bar");
    expect(asset("builder.css")).toContain(".panel-button");
    expect(asset("builder.js")).toContain("dialog.showModal()");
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

  it("keeps the client dependency free and secret free", () => {
    const script = asset("builder.js");

    expect(script).toContain("AbortSignal.timeout(15000)");
    expect(script).toContain("URL.canParse");
    expect(script).toContain('"/send"');
    expect(script).toContain('"/roles/panel"');
    expect(script).toContain('"/messages"');
    expect(script).toContain('"PATCH"');
    expect(script).toContain("isEdit");
    expect(script).toContain("messageId");
    expect(script).toContain("panelPayload");
    expect(script).toContain("readRoles");
    expect(script).not.toContain(SECRET);
  });

  it("redirects the root to the builder", async () => {
    const response = await handle(new Request("https://worker.test/"), env, deps);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://worker.test/builder");
  });
});
