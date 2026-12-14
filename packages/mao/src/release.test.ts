import { describe, expect, it } from "vite-plus/test";
import { releaseEmbed } from "./release.ts";

const repository = {
  full_name: "mangowm/mango",
  name: "mango",
  html_url: "https://github.com/mangowm/mango",
};

const release = {
  tag_name: "0.19.15",
  name: "V0.19.15",
  body: "Fix two potential crashes in scenarios where animations are disabled.",
  html_url: "https://github.com/mangowm/mango/releases/tag/0.19.15",
  prerelease: false,
  published_at: "2026-12-13T04:25:59Z",
  author: {
    login: "DreamMaoMao",
    avatar_url: "https://avatars.githubusercontent.com/u/1",
  },
};

describe("release embed", () => {
  it("builds a stable release card", () => {
    const embed = releaseEmbed(repository, release);

    expect(embed?.author).toEqual({
      name: "DreamMaoMao",
      icon_url: "https://avatars.githubusercontent.com/u/1",
    });
    expect(embed?.title).toBe("RELEASE - v0.19.15");
    expect(embed?.url).toBe("https://github.com/mangowm/mango/releases/tag/0.19.15");
    expect(embed?.color).toBe(0xd97706);
    expect(embed?.fields).toEqual([
      { name: "Project", value: "mango", inline: true },
      { name: "Channel", value: "Stable", inline: true },
      {
        name: "Published",
        value: `<t:${Math.floor(new Date(release.published_at).getTime() / 1000)}:R>`,
        inline: true,
      },
    ]);
    expect(embed?.footer).toBeUndefined();
  });

  it("falls back to the webhook sender for the author", () => {
    const embed = releaseEmbed(
      repository,
      { ...release, author: undefined },
      {
        login: "octocat",
        avatar_url: "https://avatars.githubusercontent.com/u/2",
      },
    );

    expect(embed?.author).toEqual({
      name: "octocat",
      icon_url: "https://avatars.githubusercontent.com/u/2",
    });
  });

  it("omits the author when nobody is known", () => {
    const embed = releaseEmbed(repository, { ...release, author: undefined });
    expect(embed?.author).toBeUndefined();
  });

  it("marks a pre-release", () => {
    const embed = releaseEmbed(repository, { ...release, prerelease: true });

    expect(embed?.color).toBe(0xbf8700);
    expect(embed?.fields?.find((field) => field.name === "Channel")?.value).toBe("Pre-release");
  });

  it("formats release bullets as a list", () => {
    const embed = releaseEmbed(repository, {
      ...release,
      body: "- First fix\r\n- Second fix\n\n\n- Third fix",
    });

    expect(embed?.description).toBe("• First fix\n• Second fix\n\n• Third fix");
  });

  it("keeps the same title for a custom release name", () => {
    const embed = releaseEmbed(repository, { ...release, name: "Big Update" });
    expect(embed?.title).toBe("RELEASE - v0.19.15");
  });

  it("omits the published field when the date is missing", () => {
    const embed = releaseEmbed(repository, {
      ...release,
      published_at: undefined,
      created_at: undefined,
    });

    expect(embed?.fields?.map((field) => field.name)).toEqual(["Project", "Channel"]);
  });

  it("omits the project field when the repository has no name", () => {
    const embed = releaseEmbed({ html_url: "https://github.com/mangowm/mango" }, release);
    expect(embed?.fields?.map((field) => field.name)).toEqual(["Channel", "Published"]);
  });

  it("falls back to the last part of full_name for the project", () => {
    const embed = releaseEmbed({ full_name: "mangowm/mango" }, release);
    expect(embed?.fields?.[0]).toEqual({ name: "Project", value: "mango", inline: true });
  });

  it("falls back when there are no release notes", () => {
    const embed = releaseEmbed(repository, { ...release, body: "" });
    expect(embed?.description).toBe("No release notes.");
  });

  it("ignores a payload without a release", () => {
    expect(releaseEmbed(repository, undefined)).toBeNull();
    expect(releaseEmbed(undefined, release)).toBeNull();
    expect(releaseEmbed(repository, { html_url: "https://example.com" })).toBeNull();
  });
});
