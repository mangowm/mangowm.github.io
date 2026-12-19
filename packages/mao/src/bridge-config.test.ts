import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { bridgeChannel, bridgeChannels, webhookFromUrl } from "./bridge.ts";
import { env, prepareBridgeTest, resetBridgeTest } from "./bridge-test-helpers.ts";

beforeEach(prepareBridgeTest);
afterEach(resetBridgeTest);

describe("bridge channels", () => {
  it("reads discord/fluxer pairs", () => {
    expect(bridgeChannels(env)).toEqual([
      { discord: "123456789012345678", fluxer: "223456789012345678" },
      { discord: "323456789012345678", fluxer: "423456789012345678" },
    ]);
  });

  it("drops invalid entries and duplicates", () => {
    const channels = bridgeChannels({
      ...env,
      BRIDGE_CHANNELS: JSON.stringify([
        { discord: "123456789012345678", fluxer: "223456789012345678" },
        { discord: "123456789012345678", fluxer: "223456789012345678" },
        { discord: "not-a-channel", fluxer: "423456789012345678" },
        { discord: 1, fluxer: "423456789012345678" },
        "nope",
      ]),
    });

    expect(channels).toHaveLength(1);
  });

  it("ignores exact duplicate pairs without logging an error", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const channels = bridgeChannels({
      ...env,
      BRIDGE_CHANNELS: JSON.stringify([
        { discord: "123456789012345678", fluxer: "223456789012345678" },
        { discord: "123456789012345678", fluxer: "223456789012345678" },
      ]),
    });

    expect(channels).toEqual([{ discord: "123456789012345678", fluxer: "223456789012345678" }]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("keeps the first mapping when a Discord channel is reused", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const conflicting = {
      ...env,
      BRIDGE_CHANNELS: JSON.stringify([
        { discord: "123456789012345678", fluxer: "223456789012345678" },
        { discord: "123456789012345678", fluxer: "423456789012345678" },
        { discord: "323456789012345678", fluxer: "523456789012345678" },
      ]),
    };

    const channels = bridgeChannels(conflicting);
    expect(channels).toEqual([
      { discord: "123456789012345678", fluxer: "223456789012345678" },
      { discord: "323456789012345678", fluxer: "523456789012345678" },
    ]);
    expect(errors).toHaveBeenCalledTimes(1);
    const message = String(errors.mock.calls[0][0]);
    expect(message).toContain("discord channel 123456789012345678");
    expect(message).toContain("fluxer channel 223456789012345678");
    expect(message).toContain("423456789012345678");
    expect(bridgeChannel(conflicting, "discord", "123456789012345678")?.fluxer).toBe(
      "223456789012345678",
    );
    expect(bridgeChannel(conflicting, "fluxer", "423456789012345678")).toBeNull();
    expect(bridgeChannel(conflicting, "discord", "323456789012345678")?.fluxer).toBe(
      "523456789012345678",
    );
  });

  it("keeps the first mapping when a Fluxer channel is reused", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const conflicting = {
      ...env,
      BRIDGE_CHANNELS: JSON.stringify([
        { discord: "123456789012345678", fluxer: "223456789012345678" },
        { discord: "323456789012345678", fluxer: "223456789012345678" },
        { discord: "423456789012345678", fluxer: "523456789012345678" },
      ]),
    };

    const channels = bridgeChannels(conflicting);
    expect(channels).toEqual([
      { discord: "123456789012345678", fluxer: "223456789012345678" },
      { discord: "423456789012345678", fluxer: "523456789012345678" },
    ]);
    expect(errors).toHaveBeenCalledTimes(1);
    const message = String(errors.mock.calls[0][0]);
    expect(message).toContain("fluxer channel 223456789012345678");
    expect(message).toContain("discord channel 123456789012345678");
    expect(message).toContain("323456789012345678");
    expect(bridgeChannel(conflicting, "fluxer", "223456789012345678")?.discord).toBe(
      "123456789012345678",
    );
    expect(bridgeChannel(conflicting, "discord", "323456789012345678")).toBeNull();
    expect(bridgeChannel(conflicting, "fluxer", "523456789012345678")?.discord).toBe(
      "423456789012345678",
    );
  });

  it("ignores legacy thread flags so all mappings support threads", () => {
    const channels = bridgeChannels({
      ...env,
      BRIDGE_CHANNELS: JSON.stringify([
        { discord: "123456789012345678", fluxer: "223456789012345678", threads: true },
        { discord: "323456789012345678", fluxer: "423456789012345678", threads: "true" },
        { discord: "523456789012345678", fluxer: "623456789012345678", threads: false },
      ]),
    });

    expect(channels).toEqual([
      { discord: "123456789012345678", fluxer: "223456789012345678" },
      { discord: "323456789012345678", fluxer: "423456789012345678" },
      { discord: "523456789012345678", fluxer: "623456789012345678" },
    ]);
  });

  it("returns an empty list for bad JSON", () => {
    expect(bridgeChannels({ ...env, BRIDGE_CHANNELS: "{" })).toEqual([]);
  });

  it("finds a mapping in either direction", () => {
    expect(bridgeChannel(env, "discord", "123456789012345678")?.fluxer).toBe("223456789012345678");
    expect(bridgeChannel(env, "fluxer", "223456789012345678")?.discord).toBe("123456789012345678");
    expect(bridgeChannel(env, "discord", "999999999999999999")).toBeNull();
  });
});

describe("webhook URLs", () => {
  it("extracts the id and token", () => {
    expect(webhookFromUrl("https://discord.com/api/webhooks/123456789012345678/token_abc")).toEqual(
      {
        id: "123456789012345678",
        token: "token_abc",
      },
    );
  });

  it("rejects unrelated URLs", () => {
    expect(webhookFromUrl("https://example.com/webhooks/nope")).toBeNull();
  });
});
