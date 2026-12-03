import { describe, expect, it } from "vite-plus/test";
import { levelBody, levelProps } from "./level.js";

const message = {
  guild_id: "1430889676264177687",
  channel_id: "1577233432050798783",
  author: { id: "424242424242424242", username: "atheeq", global_name: "Atheeq" },
  member: { nick: "atheeq", roles: [] },
};

describe("level announcements", () => {
  it("includes level, tier and rank in one message", () => {
    const body = levelBody(message, 40, false, { tier: { name: "Sprout" }, rank: 7 });

    expect(body.content).toContain("level 40");
    expect(body.content).toContain("Sprout");
    expect(body.content).toContain("#7");
  });

  it("puts the tier and rank on the card subtitle", () => {
    const props = levelProps(message, 40, { tier: { name: "Sprout" }, rank: 7 });

    expect(props.title).toBe("atheeq reached level 40");
    expect(props.subtitle).toBe("Earned Sprout · Rank #7");
  });

  it("still shows a rank before the first tier", () => {
    const props = levelProps(message, 5, { rank: 50 });

    expect(props.subtitle).toBe("Rank #50");
  });
});
