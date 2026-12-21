import type { Platform } from "./platform.ts";

// Rank is computed from per-bucket counts instead of scanning every member:
// rank = members in higher buckets + members ahead inside your own bucket + 1.
export const XP_BUCKET = 100;

const ready = new WeakSet<SqlStorage>();

export function ensureRankSupport(sql: SqlStorage): void {
  if (ready.has(sql)) return;

  sql.exec("CREATE INDEX IF NOT EXISTS levels_xp_idx ON levels(platform, xp)");
  sql.exec(
    `CREATE TABLE IF NOT EXISTS levels_meta (
      key TEXT NOT NULL PRIMARY KEY,
      value TEXT NOT NULL
    ) WITHOUT ROWID`,
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS xp_buckets (
      platform TEXT NOT NULL,
      bucket INTEGER NOT NULL,
      count INTEGER NOT NULL,
      PRIMARY KEY (platform, bucket)
    ) WITHOUT ROWID`,
  );

  const backfilled = sql
    .exec<{ value: string }>("SELECT value FROM levels_meta WHERE key = 'xp_buckets_v1'")
    .toArray()[0];
  if (!backfilled) {
    sql.exec(
      `INSERT INTO xp_buckets (platform, bucket, count)
       SELECT platform, xp / ${XP_BUCKET}, COUNT(*) FROM levels GROUP BY platform, xp / ${XP_BUCKET}
       ON CONFLICT(platform, bucket) DO UPDATE SET count = excluded.count`,
    );
    sql.exec("INSERT INTO levels_meta (key, value) VALUES ('xp_buckets_v1', '1')");
  }

  ready.add(sql);
}

export function moveRankBucket(
  sql: SqlStorage,
  platform: Platform,
  from: number | null,
  to: number,
): void {
  if (from === to) return;
  if (from !== null) {
    sql.exec(
      "UPDATE xp_buckets SET count = count - 1 WHERE platform = ? AND bucket = ?",
      platform,
      from,
    );
    sql.exec(
      "DELETE FROM xp_buckets WHERE platform = ? AND bucket = ? AND count <= 0",
      platform,
      from,
    );
  }
  sql.exec(
    `INSERT INTO xp_buckets (platform, bucket, count) VALUES (?, ?, 1)
     ON CONFLICT(platform, bucket) DO UPDATE SET count = count + 1`,
    platform,
    to,
  );
}

export function rebuildRankBuckets(sql: SqlStorage, platform: Platform): void {
  ensureRankSupport(sql);
  sql.exec("DELETE FROM xp_buckets WHERE platform = ?", platform);
  sql.exec(
    `INSERT INTO xp_buckets (platform, bucket, count)
     SELECT platform, xp / ${XP_BUCKET}, COUNT(*) FROM levels
     WHERE platform = ?
     GROUP BY platform, xp / ${XP_BUCKET}`,
    platform,
  );
}

export function rankFor(sql: SqlStorage, platform: Platform, xp: number, userId: string): number {
  const bucket = Math.floor(xp / XP_BUCKET);
  const higher =
    sql
      .exec<{ n: number }>(
        "SELECT COALESCE(SUM(count), 0) AS n FROM xp_buckets WHERE platform = ? AND bucket > ?",
        platform,
        bucket,
      )
      .toArray()[0]?.n ?? 0;
  const ahead =
    sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM levels WHERE platform = ? AND xp > ? AND xp < ?",
        platform,
        xp,
        (bucket + 1) * XP_BUCKET,
      )
      .toArray()[0]?.n ?? 0;
  const tied =
    sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM levels WHERE platform = ? AND xp = ? AND user_id < ?",
        platform,
        xp,
        userId,
      )
      .toArray()[0]?.n ?? 0;

  return Number(higher) + Number(ahead) + Number(tied) + 1;
}
