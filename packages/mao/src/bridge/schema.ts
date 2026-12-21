const BRIDGE_SCHEMA_VERSION = 3;
const initialized = new WeakSet<SqlStorage>();

export function ensureBridge(sql: SqlStorage): void {
  if (initialized.has(sql)) return;

  sql.exec(
    `CREATE TABLE IF NOT EXISTS bridge_links (
      source TEXT NOT NULL,
      source_id TEXT NOT NULL,
      source_channel_id TEXT,
      target TEXT NOT NULL,
      target_channel_id TEXT NOT NULL,
      target_message_id TEXT NOT NULL,
      target_webhook_id TEXT,
      target_webhook_token TEXT,
      link_group TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL,
      PRIMARY KEY (source, source_id)
    ) WITHOUT ROWID`,
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS bridge_webhooks (
      platform TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      webhook_id TEXT NOT NULL,
      token TEXT NOT NULL,
      PRIMARY KEY (platform, channel_id)
    ) WITHOUT ROWID`,
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS bridge_cursors (
      platform TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      PRIMARY KEY (platform, channel_id)
    ) WITHOUT ROWID`,
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS bridge_link_messages (
      platform TEXT NOT NULL,
      message_id TEXT NOT NULL,
      link_group TEXT NOT NULL,
      PRIMARY KEY (platform, message_id)
    ) WITHOUT ROWID`,
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS bridge_catchup_state (
      platform TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      next_attempt_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL,
      PRIMARY KEY (platform, channel_id)
    ) WITHOUT ROWID`,
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS bridge_meta (
      key TEXT NOT NULL PRIMARY KEY,
      value TEXT NOT NULL
    ) WITHOUT ROWID`,
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS bridge_threads (
      platform TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      parent_channel_id TEXT NOT NULL,
      peer_platform TEXT NOT NULL,
      peer_thread_id TEXT NOT NULL,
      peer_parent_channel_id TEXT NOT NULL,
      starter_message_id TEXT,
      peer_starter_message_id TEXT,
      link_group TEXT,
      state TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL,
      PRIMARY KEY (platform, thread_id)
    ) WITHOUT ROWID`,
  );
  sql.exec(
    `CREATE TABLE IF NOT EXISTS bridge_channel_meta (
      platform TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      type INTEGER,
      available_tags TEXT,
      flags INTEGER,
      fetched_at INTEGER NOT NULL,
      PRIMARY KEY (platform, channel_id)
    ) WITHOUT ROWID`,
  );
  sql.exec(
    "CREATE INDEX IF NOT EXISTS bridge_threads_peer_idx ON bridge_threads(peer_platform, peer_thread_id)",
  );
  sql.exec(
    "CREATE INDEX IF NOT EXISTS bridge_threads_parent_idx ON bridge_threads(platform, parent_channel_id, created_at)",
  );
  sql.exec(
    "CREATE INDEX IF NOT EXISTS bridge_links_target_message_idx ON bridge_links(target, target_message_id)",
  );
  sql.exec(
    "CREATE INDEX IF NOT EXISTS bridge_link_messages_group_idx ON bridge_link_messages(link_group)",
  );

  const version = sql
    .exec<{ value: string }>("SELECT value FROM bridge_meta WHERE key = 'schema_version'")
    .toArray()[0];
  if (Number(version?.value ?? 0) >= BRIDGE_SCHEMA_VERSION) {
    initialized.add(sql);
    return;
  }

  const columns = new Set(
    sql
      .exec<{ name: string }>("PRAGMA table_info(bridge_links)")
      .toArray()
      .map((row) => row.name),
  );
  if (!columns.has("link_group")) {
    sql.exec("ALTER TABLE bridge_links ADD COLUMN link_group TEXT");
  }
  if (!columns.has("status")) {
    sql.exec("ALTER TABLE bridge_links ADD COLUMN status TEXT NOT NULL DEFAULT 'active'");
  }
  if (!columns.has("source_channel_id")) {
    sql.exec("ALTER TABLE bridge_links ADD COLUMN source_channel_id TEXT");
  }

  sql.exec(
    `UPDATE bridge_links
     SET link_group = source || ':' || source_id
     WHERE link_group IS NULL OR link_group = ''`,
  );
  sql.exec(
    `UPDATE bridge_links
     SET status = 'active'
     WHERE status IS NULL OR status NOT IN ('active', 'pending')`,
  );
  sql.exec("CREATE INDEX IF NOT EXISTS bridge_links_group_idx ON bridge_links(link_group)");
  sql.exec(
    "CREATE INDEX IF NOT EXISTS bridge_links_source_channel_idx ON bridge_links(source, source_channel_id)",
  );
  sql.exec(
    "CREATE INDEX IF NOT EXISTS bridge_links_target_channel_idx ON bridge_links(target, target_channel_id)",
  );
  sql.exec(
    `INSERT OR IGNORE INTO bridge_link_messages (platform, message_id, link_group)
     SELECT source, source_id, link_group FROM bridge_links
     WHERE link_group IS NOT NULL AND link_group <> ''`,
  );
  sql.exec(
    `INSERT OR IGNORE INTO bridge_link_messages (platform, message_id, link_group)
     SELECT target, target_message_id, link_group FROM bridge_links
     WHERE link_group IS NOT NULL AND link_group <> ''
       AND status = 'active' AND target_message_id <> ''`,
  );
  sql.exec(
    `INSERT INTO bridge_meta (key, value) VALUES ('schema_version', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    String(BRIDGE_SCHEMA_VERSION),
  );
  initialized.add(sql);
}
