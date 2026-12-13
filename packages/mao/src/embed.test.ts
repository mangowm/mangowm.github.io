import { describe, expect, it } from "vite-plus/test";
import { buildEmbeds } from "./embed.ts";

const build = (embed: unknown) => buildEmbeds([embed]);

describe("embed builder", () => {
  it("normalizes text and hex colours", () => {
    const result = build({
      title: "  Hello  ",
      description: "  From mao  ",
      color: "#d97706",
    });

    expect(result.error).toBeUndefined();
    expect(result.embeds?.[0]).toEqual({
      title: "Hello",
      description: "From mao",
      color: 0xd97706,
    });
  });

  it("accepts integer and rgb colours", () => {
    expect(build({ title: "x", color: 0xd97706 }).embeds?.[0]?.color).toBe(0xd97706);
    expect(build({ title: "x", color: [217, 119, 6] }).embeds?.[0]?.color).toBe(0xd97706);
  });

  it("builds every embed part", () => {
    const result = build({
      title: "Release",
      url: "https://github.com/mangowm/mango/releases",
      description: "Notes",
      timestamp: "2026-12-02T10:00:00Z",
      author: {
        name: "mangowm",
        url: "https://github.com/mangowm",
        icon_url: "https://github.com/a.png",
      },
      footer: { text: "mango", icon_url: "https://github.com/f.png" },
      image: { url: "https://github.com/i.png" },
      thumbnail: { url: "https://github.com/t.png" },
      fields: [
        { name: "Tag", value: "0.19.0", inline: true },
        { name: "Branch", value: "main" },
      ],
    });

    expect(result.embeds?.[0]).toEqual({
      title: "Release",
      url: "https://github.com/mangowm/mango/releases",
      description: "Notes",
      timestamp: "2026-12-02T10:00:00.000Z",
      author: {
        name: "mangowm",
        url: "https://github.com/mangowm",
        icon_url: "https://github.com/a.png",
      },
      footer: { text: "mango", icon_url: "https://github.com/f.png" },
      image: { url: "https://github.com/i.png" },
      thumbnail: { url: "https://github.com/t.png" },
      fields: [
        { name: "Tag", value: "0.19.0", inline: true },
        { name: "Branch", value: "main" },
      ],
    });
  });

  it("rejects unsupported keys", () => {
    expect(build({ title: "x", type: "rich" })).toEqual({
      error: "embeds[0] has unsupported fields: type",
    });
    expect(build({ title: "x", footer: { text: "y", proxy_icon_url: "z" } })).toEqual({
      error: "embeds[0].footer has unsupported fields: proxy_icon_url",
    });
    expect(build({ title: "x", fields: [{ name: "a", value: "b", c: 1 }] })).toEqual({
      error: "embeds[0].fields[0] has unsupported fields: c",
    });
  });

  it("allows embed media URLs that refer to uploaded attachments", () => {
    expect(
      buildEmbeds([{ image: { url: "attachment://screenshot.PNG" } }], {
        attachmentNames: ["screenshot.PNG"],
      }).embeds?.[0]?.image?.url,
    ).toBe("attachment://screenshot.PNG");
    expect(
      buildEmbeds([{ thumbnail: { url: "attachment://café.png" } }], {
        attachmentNames: ["cafe\u0301.png"],
      }).embeds?.[0]?.thumbnail?.url,
    ).toBe("attachment://café.png");
  });

  it("rejects attachment URLs without a matching uploaded filename", () => {
    expect(
      buildEmbeds([{ image: { url: "attachment://missing.png" } }], {
        attachmentNames: ["present.png"],
      }),
    ).toEqual({
      error: "embeds[0].image.url references an attachment that is not being uploaded",
    });
  });

  it("rejects attachment URLs when matching filenames are ambiguous", () => {
    expect(
      buildEmbeds([{ image: { url: "attachment://same.png" } }], {
        attachmentNames: ["same.png", "SAME.PNG"],
      }),
    ).toEqual({
      error: "embeds[0].image.url references an ambiguous attachment filename",
    });
  });

  it("rejects malformed attachment URLs", () => {
    expect(build({ title: "x", image: { url: "attachment://" } })).toEqual({
      error: "embeds[0].image.url must be an http or https URL",
    });
  });

  it("rejects non-http urls", () => {
    expect(build({ title: "x", url: "ftp://example.com" })).toEqual({
      error: "embeds[0].url must be an http or https URL",
    });
    expect(build({ title: "x", image: { url: "/local.png" } })).toEqual({
      error: "embeds[0].image.url must be an http or https URL",
    });
  });

  it("rejects empty required text", () => {
    expect(build({ title: "x", fields: [{ name: " ", value: "b" }] })).toEqual({
      error: "embeds[0].fields[0].name cannot be empty",
    });
    expect(build({ title: "x", footer: { text: "" } })).toEqual({
      error: "embeds[0].footer.text cannot be empty",
    });
  });

  it("rejects an embed without visible content", () => {
    expect(build({ color: 0xd97706 })).toEqual({
      error: "embeds[0] needs a title, description, fields, author, footer, image or thumbnail",
    });
  });

  it("enforces per-field limits", () => {
    expect(build({ title: "a".repeat(257) })).toEqual({
      error: "embeds[0].title must be at most 256 characters",
    });
    expect(build({ description: "a".repeat(4097) })).toEqual({
      error: "embeds[0].description must be at most 4096 characters",
    });
    expect(build({ author: { name: "a".repeat(257) } })).toEqual({
      error: "embeds[0].author.name must be at most 256 characters",
    });
    expect(build({ footer: { text: "a".repeat(2049) } })).toEqual({
      error: "embeds[0].footer.text must be at most 2048 characters",
    });
    expect(build({ fields: [{ name: "a", value: "b".repeat(1025) }] })).toEqual({
      error: "embeds[0].fields[0].value must be at most 1024 characters",
    });
  });

  it("caps fields at 25", () => {
    const fields = Array.from({ length: 26 }, (_, index) => ({ name: `${index}`, value: "x" }));
    expect(build({ fields })).toEqual({
      error: "embeds[0].fields can hold at most 25 fields",
    });
  });

  it("caps the combined text at 6000 characters", () => {
    const ok = buildEmbeds([{ description: "a".repeat(4096) }, { description: "b".repeat(1904) }]);
    expect(ok.error).toBeUndefined();

    const over = buildEmbeds([
      { description: "a".repeat(4096) },
      { description: "b".repeat(1905) },
    ]);
    expect(over.error).toBe("embeds total 6001 characters, the limit is 6000");
  });

  it("caps embeds at 10", () => {
    const embeds = Array.from({ length: 11 }, () => ({ title: "x" }));
    expect(buildEmbeds(embeds)).toEqual({ error: "at most 10 embeds per message" });
  });

  it("requires a non-empty array", () => {
    expect(buildEmbeds([])).toEqual({ error: "embeds must be a non-empty array" });
    expect(buildEmbeds(undefined)).toEqual({ error: "embeds must be a non-empty array" });
  });
});
