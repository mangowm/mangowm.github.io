import { describe, expect, it } from "vite-plus/test";
import { handle } from "./app.js";

const SECRET = "super-secret-value";
const env = { GATEWAY_SECRET: SECRET };
const deps = { getGateway: () => ({ start: async () => ({}), state: async () => ({}) }) };

const get = (path) => handle(new Request(`https://worker.test${path}`), env, deps);

describe("embed builder page", () => {
  it("serves the builder at /builder and /", async () => {
    for (const path of ["/builder", "/"]) {
      const response = await get(path);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");

      const html = await response.text();
      expect(html).toContain("<title>mao embed builder</title>");
      expect(html).toContain('id="json-dialog"');
      expect(html).toContain('src="/builder.js"');
      expect(html).toContain('<template id="field-template">');
      expect(html).not.toContain(SECRET);
    }
  });

  it("sets a strict content security policy", async () => {
    const csp = (await get("/builder")).headers.get("content-security-policy");

    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect((await get("/builder")).headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("serves the client module", async () => {
    const response = await get("/builder.js");

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/javascript; charset=utf-8");

    const script = await response.text();
    expect(script).toContain("dialog.showModal()");
    expect(script).toContain("AbortSignal.timeout(15000)");
    expect(script).toContain("URL.canParse");
    expect(script).toContain('fetch("/send"');
    expect(script).not.toContain(SECRET);
  });
});
