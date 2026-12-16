import { describe, expect, it } from "vite-plus/test";
import { parseDiscovery } from "./fluxer.ts";

describe("fluxer discovery", () => {
  it("uses the public API endpoint for third-party clients", () => {
    expect(
      parseDiscovery({
        endpoints: {
          api: "https://web.fluxer.app/api",
          api_public: "https://fluxer.com/api",
          gateway: "wss://gateway.fluxer.com",
          media: "https://fluxerusercontent.com",
        },
      }),
    ).toEqual({
      api: "https://fluxer.com/api",
      gateway: "wss://gateway.fluxer.com",
      media: "https://fluxerusercontent.com",
    });
  });

  it("falls back to the client API endpoint when api_public is missing", () => {
    expect(
      parseDiscovery({
        endpoints: {
          api: "https://web.fluxer.app/api/",
          gateway: "wss://gateway.fluxer.com/",
        },
      }),
    ).toEqual({
      api: "https://web.fluxer.app/api",
      gateway: "wss://gateway.fluxer.com/",
      media: "https://fluxerusercontent.com",
    });
  });

  it("rejects a discovery document without required endpoints", () => {
    expect(() => parseDiscovery({ endpoints: { api_public: "https://fluxer.com/api" } })).toThrow(
      "missing endpoints",
    );
  });
});
