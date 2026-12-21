import { describe, expect, it } from "vite-plus/test";
import { memorySql } from "./bridge-test-helpers.ts";
import { ensureLevels } from "./level.ts";
import { moveRankBucket, rankFor, rebuildRankBuckets, XP_BUCKET } from "./rankbuckets.ts";

type Member = [user: string, xp: number];

function addMember(sql: SqlStorage, user: string, xp: number): void {
  sql.exec(
    "INSERT INTO levels (platform, user_id, xp, last_xp_at, last_reaction_at) VALUES ('discord', ?, ?, 0, 0)",
    user,
    xp,
  );
  moveRankBucket(sql, "discord", null, Math.floor(xp / XP_BUCKET));
}

function naiveRank(members: Member[], user: string): number {
  const xp = members.find(([id]) => id === user)![1];
  return 1 + members.filter(([id, other]) => other > xp || (other === xp && id < user)).length;
}

describe("rank buckets", () => {
  it("matches a naive count across buckets and ties", () => {
    const { sql } = memorySql();
    ensureLevels(sql);
    const members: Member[] = [
      ["a", 50],
      ["b", 150],
      ["c", 150],
      ["d", 250],
      ["e", 1200],
      ["f", 0],
    ];
    for (const [user, xp] of members) addMember(sql, user, xp);

    for (const [user, xp] of members) {
      expect(rankFor(sql, "discord", xp, user)).toBe(naiveRank(members, user));
    }
  });

  it("keeps buckets correct when a member crosses one", () => {
    const { sql } = memorySql();
    ensureLevels(sql);
    const members: Member[] = [
      ["a", 90],
      ["b", 120],
      ["c", 310],
    ];
    for (const [user, xp] of members) addMember(sql, user, xp);

    const from = Math.floor(90 / XP_BUCKET);
    const to = Math.floor(260 / XP_BUCKET);
    sql.exec("UPDATE levels SET xp = 260 WHERE platform = 'discord' AND user_id = 'a'");
    moveRankBucket(sql, "discord", from, to);
    members[0] = ["a", 260];

    for (const [user, xp] of members) {
      expect(rankFor(sql, "discord", xp, user)).toBe(naiveRank(members, user));
    }
  });

  it("rebuilds buckets for a platform from levels", () => {
    const { sql } = memorySql();
    ensureLevels(sql);
    const members: Member[] = [
      ["a", 50],
      ["b", 250],
      ["c", 250],
      ["d", 950],
    ];
    for (const [user, xp] of members) addMember(sql, user, xp);
    sql.exec("DELETE FROM xp_buckets WHERE platform = 'discord'");
    rebuildRankBuckets(sql, "discord");

    for (const [user, xp] of members) {
      expect(rankFor(sql, "discord", xp, user)).toBe(naiveRank(members, user));
    }
  });
});
