import { DurableObject } from "cloudflare:workers";
import { boostMessage, isBoost } from "./boost.js";
import { ensureLevels, messageXp, reactionXp, restoreLevelRole } from "./level.js";
import { previewMessage } from "./preview.js";
import { welcomeMember } from "./welcome.js";

const GATEWAY = "wss://gateway.discord.gg";
const INTENTS = (1 << 0) | (1 << 1) | (1 << 9) | (1 << 10) | (1 << 15);
const MAX_DELAY = 60_000;
const KEEPALIVE = 60_000;
const SEEN_LIMIT = 200;
const decoder = new TextDecoder();

function ensurePanelConfig(sql) {
  sql.exec(
    `CREATE TABLE IF NOT EXISTS panel_config (
      message_id TEXT PRIMARY KEY,
      config TEXT NOT NULL
    ) WITHOUT ROWID`,
  );
}

export class Gateway extends DurableObject {
  socket = null;
  resumeUrl = null;
  sessionId = null;
  sequence = null;
  beatMs = 0;
  beatTimer = null;
  acked = true;
  tries = 0;
  error = null;
  lastPreview = null;
  lastWelcome = null;
  lastBoost = null;
  lastLevel = null;
  lastReaction = null;
  seen = new Set();

  constructor(ctx, env) {
    super(ctx, env);

    ctx.blockConcurrencyWhile(async () => {
      ensureLevels(this.ctx.storage.sql);
      ensurePanelConfig(this.ctx.storage.sql);
      if (!env.DISCORD_BOT_TOKEN) return;
      await this.keepalive();
      this.dial();
    });
  }

  async start() {
    this.error = null;
    this.tries = 0;
    this.hangup();
    this.keepalive();
    this.dial();
    return this.snapshot();
  }

  async state() {
    return this.snapshot();
  }

  importLevels(rows) {
    const sql = this.ctx.storage.sql;
    ensureLevels(sql);

    for (const [userId, xp] of rows) {
      sql.exec(
        `INSERT INTO levels (user_id, xp, last_xp_at) VALUES (?, ?, 0)
         ON CONFLICT(user_id) DO UPDATE SET xp = MAX(levels.xp, excluded.xp)`,
        userId,
        xp,
      );
    }

    return rows.length;
  }

  exportLevels() {
    const sql = this.ctx.storage.sql;
    ensureLevels(sql);
    return sql.exec("SELECT user_id, xp FROM levels ORDER BY xp DESC").toArray();
  }

  getPanelConfig(messageId) {
    const sql = this.ctx.storage.sql;
    ensurePanelConfig(sql);

    const row = sql
      .exec("SELECT config FROM panel_config WHERE message_id = ?", messageId)
      .toArray()[0];
    if (!row) return null;

    try {
      return JSON.parse(row.config);
    } catch {
      return null;
    }
  }

  savePanelConfig(messageId, config) {
    const sql = this.ctx.storage.sql;
    ensurePanelConfig(sql);
    sql.exec(
      `INSERT INTO panel_config (message_id, config) VALUES (?, ?)
       ON CONFLICT(message_id) DO UPDATE SET config = excluded.config`,
      messageId,
      JSON.stringify(config),
    );
  }

  deletePanelConfig(messageId) {
    const sql = this.ctx.storage.sql;
    ensurePanelConfig(sql);
    sql.exec("DELETE FROM panel_config WHERE message_id = ?", messageId);
  }

  async alarm() {
    if (this.error) return;
    this.keepalive();
    this.dial();
  }

  keepalive() {
    return this.ctx.storage.setAlarm(Date.now() + KEEPALIVE).catch(() => {});
  }

  snapshot() {
    return {
      online: this.socket?.readyState === WebSocket.OPEN,
      session: Boolean(this.sessionId),
      tries: this.tries,
      error: this.error,
      lastPreview: this.lastPreview,
      lastWelcome: this.lastWelcome,
      lastBoost: this.lastBoost,
      lastLevel: this.lastLevel,
      lastReaction: this.lastReaction,
    };
  }

  hangup() {
    const socket = this.socket;
    this.socket = null;
    this.sessionId = null;
    this.sequence = null;
    this.resumeUrl = null;

    if (socket) {
      socket.onmessage = null;
      socket.onclose = null;
      socket.close();
    }

    clearInterval(this.beatTimer);
    this.beatTimer = null;
  }

  dial() {
    if (this.socket && this.socket.readyState <= WebSocket.OPEN) return;

    const base = this.sessionId ? (this.resumeUrl ?? GATEWAY) : GATEWAY;
    let socket;
    try {
      socket = new WebSocket(`${base}/?v=10&encoding=json`);
    } catch (error) {
      this.fail(String(error?.message ?? error));
      return;
    }

    this.socket = socket;
    socket.onmessage = (event) => this.receive(event.data);
    socket.onclose = (event) => this.closed(event.code);
    socket.onerror = () => {};
  }

  receive(raw) {
    let payload;
    try {
      payload = JSON.parse(typeof raw === "string" ? raw : decoder.decode(raw));
    } catch {
      return;
    }

    if (payload.s) this.sequence = payload.s;

    switch (payload.op) {
      case 1:
        this.send(1, this.sequence);
        break;
      case 7:
        this.retry();
        break;
      case 9:
        this.sessionId = null;
        this.sequence = null;
        this.retry(1000 + Math.round(Math.random() * 4000));
        break;
      case 10:
        this.handshake(payload.d.heartbeat_interval);
        break;
      case 11:
        this.acked = true;
        break;
      case 0:
        this.dispatch(payload);
        break;
    }
  }

  dispatch({ t: type, d: data }) {
    if (type === "READY") {
      this.sessionId = data.session_id;
      this.resumeUrl = data.resume_gateway_url ?? null;
      this.tries = 0;
      this.error = null;
    }

    if (type === "RESUMED") this.tries = 0;
    if (type === "MESSAGE_CREATE" && this.isNew(data.id)) {
      if (isBoost(data)) this.boost(data);
      else {
        this.preview(data);
        this.message(data);
      }
    }
    if (type === "MESSAGE_REACTION_ADD") this.reaction(data);
    if (type === "GUILD_MEMBER_ADD") this.welcome(data);
  }

  isNew(id) {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    if (this.seen.size > SEEN_LIMIT) this.seen.delete(this.seen.values().next().value);
    return true;
  }

  handshake(interval) {
    this.beatMs = interval;

    const data = this.sessionId
      ? { token: this.env.DISCORD_BOT_TOKEN, session_id: this.sessionId, seq: this.sequence ?? 0 }
      : {
          token: this.env.DISCORD_BOT_TOKEN,
          intents: INTENTS,
          properties: { os: "linux", browser: "mao", device: "mao" },
        };

    this.send(this.sessionId ? 6 : 2, data);
    this.beat();
  }

  beat() {
    clearInterval(this.beatTimer);
    this.acked = true;
    this.beatTimer = setInterval(() => {
      if (!this.acked) {
        this.retry();
        return;
      }
      this.acked = false;
      this.send(1, this.sequence);
    }, this.beatMs);
  }

  send(op, d) {
    this.socket?.send(JSON.stringify({ op, d }));
  }

  preview(data) {
    this.ctx.waitUntil(
      previewMessage(data, this.env)
        .then((outcome) => {
          this.lastPreview = { at: Date.now(), outcome };
        })
        .catch((error) => {
          this.lastPreview = { at: Date.now(), outcome: "failed" };
          console.error("preview failed", error);
        }),
    );
  }

  welcome(data) {
    const key = `join:${data.guild_id}:${data.user?.id}:${data.joined_at}`;
    if (!this.isNew(key)) return;

    this.ctx.waitUntil(
      welcomeMember(data, this.env)
        .then((outcome) => {
          this.lastWelcome = { at: Date.now(), outcome };
        })
        .catch((error) => {
          this.lastWelcome = { at: Date.now(), outcome: "failed" };
          console.error("welcome failed", error);
        }),
    );

    this.ctx.waitUntil(
      restoreLevelRole(data, this.env, this.ctx.storage.sql)
        .then((result) => {
          if (result?.tier) {
            this.lastLevel = { at: Date.now(), outcome: `restored ${result.tier.name}` };
          }
        })
        .catch((error) => console.error("level role restore failed", error)),
    );
  }

  boost(data) {
    this.ctx.waitUntil(
      boostMessage(data, this.env)
        .then((outcome) => {
          this.lastBoost = { at: Date.now(), outcome };
        })
        .catch((error) => {
          this.lastBoost = { at: Date.now(), outcome: "failed" };
          console.error("boost failed", error);
        }),
    );
  }

  message(data) {
    this.ctx.waitUntil(
      messageXp(data, this.env, this.ctx.storage.sql)
        .then((outcome) => {
          this.lastLevel = { at: Date.now(), outcome };
        })
        .catch((error) => {
          this.lastLevel = { at: Date.now(), outcome: "failed" };
          console.error("level failed", error);
        }),
    );
  }

  reaction(data) {
    this.ctx.waitUntil(
      reactionXp(data, this.env, this.ctx.storage.sql)
        .then((outcome) => {
          this.lastReaction = { at: Date.now(), outcome };
        })
        .catch((error) => {
          this.lastReaction = { at: Date.now(), outcome: "failed" };
          console.error("reaction failed", error);
        }),
    );
  }

  retry(delay = this.backoff()) {
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onmessage = null;
      socket.onclose = null;
      socket.close();
    }

    clearInterval(this.beatTimer);
    this.beatTimer = null;
    this.ctx.storage.setAlarm(Date.now() + delay).catch(() => {});
  }

  backoff() {
    this.tries += 1;
    const base = Math.min(1000 * 2 ** (this.tries - 1), MAX_DELAY);
    return Math.round(base + Math.random() * 1000);
  }

  fail(message) {
    this.error = message;
    this.tries = 0;
    console.error("gateway", message);
  }

  closed(code) {
    this.socket = null;
    clearInterval(this.beatTimer);
    this.beatTimer = null;

    if (code === 4004) return this.fail("discord rejected the bot token");
    if (code === 4013) return this.fail("invalid gateway intents");
    if (code === 4014) {
      return this.fail("enable the server members and message content intents");
    }

    if (code === 4003 || code === 4007 || code === 4009) {
      this.sessionId = null;
      this.sequence = null;
    }

    this.retry();
  }
}
