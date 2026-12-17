import { describe, expect, it, vi } from "vite-plus/test";
import { exportLevels, importLevels } from "./levels-csv.ts";

const CSV = "user_id,xp\n424242424242424242,75\n";

describe("levels CSV platforms", () => {
  it("imports Discord levels from the platform query", async () => {
    const gateway = { importLevels: vi.fn(async () => 1), exportLevels: vi.fn(async () => []) };
    const response = await importLevels(
      new Request("https://worker.test/levels/import?platform=discord", {
        method: "POST",
        body: CSV,
      }),
      gateway,
    );

    expect(response.status).toBe(200);
    expect(gateway.importLevels).toHaveBeenCalledWith([["424242424242424242", 75]], "discord");
  });

  it("imports Fluxer levels from the platform query", async () => {
    const gateway = { importLevels: vi.fn(async () => 2), exportLevels: vi.fn(async () => []) };
    const response = await importLevels(
      new Request("https://worker.test/levels/import?platform=fluxer", {
        method: "POST",
        body: CSV,
      }),
      gateway,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ imported: 2 });
    expect(gateway.importLevels).toHaveBeenCalledWith([["424242424242424242", 75]], "fluxer");
  });

  it("rejects missing import platforms without falling back to Discord", async () => {
    const gateway = { importLevels: vi.fn(async () => 1), exportLevels: vi.fn(async () => []) };
    const response = await importLevels(
      new Request("https://worker.test/levels/import", { method: "POST", body: CSV }),
      gateway,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid platform" });
    expect(gateway.importLevels).not.toHaveBeenCalled();
  });

  it("rejects empty import platforms", async () => {
    const gateway = { importLevels: vi.fn(async () => 1), exportLevels: vi.fn(async () => []) };
    const response = await importLevels(
      new Request("https://worker.test/levels/import?platform=", { method: "POST", body: CSV }),
      gateway,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid platform" });
    expect(gateway.importLevels).not.toHaveBeenCalled();
  });

  it("rejects unknown import platforms without falling back to Discord", async () => {
    const gateway = { importLevels: vi.fn(async () => 1), exportLevels: vi.fn(async () => []) };
    const response = await importLevels(
      new Request("https://worker.test/levels/import?platform=slack", {
        method: "POST",
        body: CSV,
      }),
      gateway,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid platform" });
    expect(gateway.importLevels).not.toHaveBeenCalled();
  });

  it("exports Discord levels from the platform query", async () => {
    const gateway = {
      importLevels: vi.fn(async () => 0),
      exportLevels: vi.fn(async () => [{ user_id: "424242424242424242", xp: 10 }]),
    };
    const response = await exportLevels(
      new Request("https://worker.test/levels/export?platform=discord"),
      gateway,
    );

    expect(response.status).toBe(200);
    expect(gateway.exportLevels).toHaveBeenCalledWith("discord");
    await expect(response.text()).resolves.toBe("user_id,xp\n424242424242424242,10\n");
  });

  it("exports the selected platform while keeping the CSV shape", async () => {
    const gateway = {
      importLevels: vi.fn(async () => 0),
      exportLevels: vi.fn(async () => [{ user_id: "12345", xp: 75 }]),
    };
    const request = new Request("https://worker.test/levels/export?platform=fluxer");
    const response = await exportLevels(request, gateway);

    expect(response.status).toBe(200);
    expect(gateway.exportLevels).toHaveBeenCalledWith("fluxer");
    expect(response.headers.get("content-type")).toContain("text/csv");
    await expect(response.text()).resolves.toBe("user_id,xp\n12345,75\n");
  });

  it("rejects missing export platforms", async () => {
    const gateway = {
      importLevels: vi.fn(async () => 0),
      exportLevels: vi.fn(async () => []),
    };
    const response = await exportLevels(new Request("https://worker.test/levels/export"), gateway);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid platform" });
    expect(gateway.exportLevels).not.toHaveBeenCalled();
  });

  it("rejects empty export platforms", async () => {
    const gateway = {
      importLevels: vi.fn(async () => 0),
      exportLevels: vi.fn(async () => []),
    };
    const response = await exportLevels(
      new Request("https://worker.test/levels/export?platform="),
      gateway,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid platform" });
    expect(gateway.exportLevels).not.toHaveBeenCalled();
  });

  it("rejects unknown export platforms", async () => {
    const gateway = {
      importLevels: vi.fn(async () => 0),
      exportLevels: vi.fn(async () => []),
    };
    const response = await exportLevels(
      new Request("https://worker.test/levels/export?platform=slack"),
      gateway,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid platform" });
    expect(gateway.exportLevels).not.toHaveBeenCalled();
  });
});
