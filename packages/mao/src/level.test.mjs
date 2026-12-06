import { describe, expect, it } from "vite-plus/test";
import { levelBody, levelProps } from "./level.js";

const message = {
  guild_id: "1430889676264177687",
  channel_id: "1577233432050798783",
  author: { id: "424242424242424242", username: "atheeq", global_name: "Atheeq" },
  member: { nick: "atheeq", roles: [] },
};

describe("level announcements", () => {
  it("includes level, earned tier and rank in one message", () => {
    const body = levelBody(message, 15, false, {
      tier: { name: "Sprout" },
      earned: true,
      rank: 7,
    });

    expect(body.content).toBe("atheeq reached level 15 · earned Sprout · rank #7");
  });

  it("shows the tier without earned when it did not change", () => {
    const body = levelBody(message, 32, false, {
      tier: { name: "Sapling" },
      earned: false,
      rank: 10,
    });

    expect(body.content).toBe("atheeq reached level 32 · Sapling · rank #10");
  });

  it("puts an earned tier and rank on the card subtitle", () => {
    const props = levelProps(message, 15, { tier: { name: "Sprout" }, earned: true, rank: 7 });

    expect(props.title).toBe("atheeq reached level 15");
    expect(props.subtitle).toBe("Earned Sprout · Rank #7");
  });

  it("puts an unchanged tier and rank on the card subtitle", () => {
    const props = levelProps(message, 32, { tier: { name: "Sapling" }, earned: false, rank: 10 });

    expect(props.subtitle).toBe("Sapling · Rank #10");
  });

  it("still shows a rank before the first tier", () => {
    const props = levelProps(message, 4, { rank: 50 });

    expect(props.subtitle).toBe("Rank #50");
  });
});
