import { DurableObject } from "cloudflare:workers";
import { boostMessage, isBoost, type BoostMessage } from "./boost.ts";
import {
  catchUpBridgeDetailed,
  ensureBridge,
  pendingBridgeCatchUp,
  relayDiscordCreate,
  relayDiscordDelete,
  relayDiscordUpdate,
  type BridgeEnv,
  type DiscordBridgeMessage,
} from "./bridge.ts";
import {
  ensureLevels,
  messageXp,
  reactionXp,
  restoreLevelRole,
  type LevelMessage,
  type Reaction,
  type RestoreMember,
} from "./level.ts";
import type { LevelRow } from "./levels-csv.ts";
import { previewMessage, type PreviewMessage } from "./preview.ts";
import { welcomeMember, type WelcomeMember } from "./welcome.ts";

const GATEWAY = "wss://gateway.discord.gg";
const INTENTS = (1 << 0) | (1 << 1) | (1 << 9) | (1 << 10) | (1 << 15);
const MAX_DELAY = 60_000;
const KEEPALIVE = 60_000;
const SEEN_LIMIT = 200;
const decoder = new TextDecoder();

type LastOutcome = { at: number; outcome: string };

type GatewayPayload = {
  op: number;
  s?: number;
  t?: string;
  d?: unknown;
};

type ReadyData = {
  session_id: string;
  resume_gateway_url?: string | null;
};

type MessageCreateData = LevelMessage &
  PreviewMessage &
  BoostMessage & {
    id: string;
  };

type MemberAddData = WelcomeMember &
  RestoreMember & {
    joined_at?: string | null;
  };

function ensurePanelConfig(sql: SqlStorage): void {
  sql.exec(
    `CREATE TABLE IF NOT EXISTS panel_config (
      message_id TEXT PRIMARY KEY,
      config TEXT NOT NULL
    ) WITHOUT ROWID`,
  );
}

export class Gateway extends DurableObject<Env> {
  socket: WebSocket | null = null;
  resumeUrl: string | null = null;
  sessionId: string | null = null;
  sequence: number | null = null;
  beatMs = 0;
  beatTimer: number | null = null;
  acked = true;
  tries = 0;
  error: string | null = null;
  lastPreview: LastOutcome | null = null;
  lastWelcome: LastOutcome | null = null;
  lastBoost: LastOutcome | null = null;
  lastLevel: LastOutcome | null = null;
  lastReaction: LastOutcome | null = null;
  lastBridge: LastOutcome | null = null;
  seen = new Set<string>();
  alarmWrites: Promise<void> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);

    void ctx.blockConcurrencyWhile(async () => {
      ensureLevels(this.ctx.storage.sql);
      ensurePanelConfig(this.ctx.storage.sql);
      ensureBridge(this.ctx.storage.sql);
      if (!env.DISCORD_BOT_TOKEN) return;
      await this.keepalive();
      this.dial();
    });
  }

  async start() {
    this.error = null;
    this.tries = 0;
    this.hangup();
    void this.keepalive();
    this.dial();
    return this.snapshot();
  }

  async state() {
    return this.snapshot();
  }

  importLevels(rows: [string, number][]): number {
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

  exportLevels(): LevelRow[] {
    const sql = this.ctx.storage.sql;
    ensureLevels(sql);
    return sql.exec<LevelRow>("SELECT user_id, xp FROM levels ORDER BY xp DESC").toArray();
  }

  getPanelConfig(messageId: string): unknown {
    const sql = this.ctx.storage.sql;
    ensurePanelConfig(sql);

    const row = sql
      .exec<{ config: string }>("SELECT config FROM panel_config WHERE message_id = ?", messageId)
      .toArray()[0];
    if (!row) return null;

    try {
      return JSON.parse(row.config) as unknown;
    } catch {
      return null;
    }
  }

  savePanelConfig(messageId: string, config: unknown): void {
    const sql = this.ctx.storage.sql;
    ensurePanelConfig(sql);
    sql.exec(
      `INSERT INTO panel_config (message_id, config) VALUES (?, ?)
       ON CONFLICT(message_id) DO UPDATE SET config = excluded.config`,
      messageId,
      JSON.stringify(config),
    );
  }

  deletePanelConfig(messageId: string): void {
    const sql = this.ctx.storage.sql;
    ensurePanelConfig(sql);
    sql.exec("DELETE FROM panel_config WHERE message_id = ?", messageId);
  }

  alarm(): void {
    if (this.error) return;
    void this.keepalive();
    this.dial();
    if (pendingBridgeCatchUp("discord", this.ctx.storage.sql).length > 0) {
      this.catchUp(false);
    }
  }

  scheduleAlarm(at: number): Promise<void> {
    this.alarmWrites = this.alarmWrites
      .then(async () => {
        const current = await this.ctx.storage.getAlarm();
        if (current === null || at < current) {
          await this.ctx.storage.setAlarm(at);
        }
      })
      .catch(() => {});
    return this.alarmWrites;
  }

  keepalive(): Promise<void> {
    return this.scheduleAlarm(Date.now() + KEEPALIVE);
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
      lastBridge: this.lastBridge,
    };
  }

  hangup(): void {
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

  dial(): void {
    if (this.socket && this.socket.readyState <= WebSocket.OPEN) return;

    const base = this.sessionId ? (this.resumeUrl ?? GATEWAY) : GATEWAY;
    let socket: WebSocket;
    try {
      socket = new WebSocket(`${base}/?v=10&encoding=json`);
    } catch (error) {
      this.fail(String((error as { message?: unknown } | null)?.message ?? error));
      return;
    }

    this.socket = socket;
    socket.onmessage = (event) => this.receive(event.data as string | ArrayBuffer);
    socket.onclose = (event) => this.closed(event.code);
    socket.onerror = () => {};
  }

  receive(raw: string | ArrayBuffer): void {
    let payload: GatewayPayload;
    try {
      payload = JSON.parse(typeof raw === "string" ? raw : decoder.decode(raw)) as GatewayPayload;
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
        this.handshake((payload.d as { heartbeat_interval: number }).heartbeat_interval);
        break;
      case 11:
        this.acked = true;
        break;
      case 0:
        this.dispatch(payload);
        break;
    }
  }

  dispatch({ t: type, d: data }: GatewayPayload): void {
    if (type === "READY") {
      const ready = data as ReadyData;
      this.sessionId = ready.session_id;
      this.resumeUrl = ready.resume_gateway_url ?? null;
      this.tries = 0;
      this.error = null;
      this.catchUp();
    }

    if (type === "RESUMED") {
      this.tries = 0;
      this.catchUp();
    }
    if (type === "MESSAGE_CREATE") {
      const message = data as MessageCreateData;
      if (this.isNew(message.id)) {
        if (isBoost(message)) this.boost(message);
        else {
          this.preview(message);
          this.message(message);
        }
        this.bridgeCreate(message as unknown as DiscordBridgeMessage);
      }
    }
    if (type === "MESSAGE_UPDATE") {
      this.bridgeUpdate(data as DiscordBridgeMessage);
    }
    if (type === "MESSAGE_DELETE") this.bridgeDelete(data as { id: string });
    if (type === "MESSAGE_DELETE_BULK") {
      const { ids } = data as { ids?: unknown[] };
      for (const id of ids ?? []) {
        if (typeof id === "string") this.bridgeDelete({ id });
      }
    }
    if (type === "MESSAGE_REACTION_ADD") this.reaction(data as Reaction);
    if (type === "GUILD_MEMBER_ADD") this.welcome(data as MemberAddData);
  }

  isNew(id: string): boolean {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    if (this.seen.size > SEEN_LIMIT) {
      const oldest = this.seen.values().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    return true;
  }

  handshake(interval: number): void {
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

  beat(): void {
    clearInterval(this.beatTimer);
    this.acked = true;
    this.beatTimer = setInterval(() => {
      if (!this.acked) {
        this.retry();
        return;
      }
      this.acked = false;
      this.send(1, this.sequence);
    }, this.beatMs) as unknown as number;
  }

  send(op: number, d?: unknown): void {
    this.socket?.send(JSON.stringify({ op, d }));
  }

  preview(data: PreviewMessage): void {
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

  welcome(data: MemberAddData): void {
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

  boost(data: BoostMessage): void {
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

  message(data: LevelMessage): void {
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

  reaction(data: Reaction): void {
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

  catchUp(force = true): void {
    this.ctx.waitUntil(
      catchUpBridgeDetailed("discord", this.bridgeEnv(), this.ctx.storage.sql, { force })
        .then((result) => {
          if (result.pending) {
            const outcome =
              result.relayed > 0
                ? `caught up ${result.relayed}, retry pending`
                : "catch-up pending";
            this.lastBridge = { at: Date.now(), outcome };
            if (result.nextAttemptAt !== null) {
              void this.scheduleAlarm(result.nextAttemptAt);
            }
          } else if (result.relayed > 0) {
            this.lastBridge = { at: Date.now(), outcome: `caught up ${result.relayed}` };
          }
        })
        .catch((error) => {
          this.lastBridge = { at: Date.now(), outcome: "failed" };
          console.error("bridge catch-up failed", error);
        }),
    );
  }

  bridgeCreate(message: DiscordBridgeMessage): void {
    this.trackBridge(relayDiscordCreate(message, this.bridgeEnv(), this.ctx.storage.sql));
  }

  bridgeUpdate(message: DiscordBridgeMessage): void {
    this.trackBridge(relayDiscordUpdate(message, this.bridgeEnv(), this.ctx.storage.sql));
  }

  bridgeDelete(message: { id: string }): void {
    if (!message.id) return;
    this.trackBridge(relayDiscordDelete(message, this.bridgeEnv(), this.ctx.storage.sql));
  }

  trackBridge(work: Promise<string>): void {
    this.ctx.waitUntil(
      work
        .then((outcome) => {
          this.lastBridge = { at: Date.now(), outcome };
        })
        .catch((error) => {
          this.lastBridge = { at: Date.now(), outcome: "failed" };
          console.error("bridge failed", error);
        }),
    );
  }

  bridgeEnv(): BridgeEnv {
    return this.env as Env & BridgeEnv;
  }

  retry(delay = this.backoff()): void {
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onmessage = null;
      socket.onclose = null;
      socket.close();
    }

    clearInterval(this.beatTimer);
    this.beatTimer = null;
    void this.scheduleAlarm(Date.now() + delay);
  }

  backoff(): number {
    this.tries += 1;
    const base = Math.min(1000 * 2 ** (this.tries - 1), MAX_DELAY);
    return Math.round(base + Math.random() * 1000);
  }

  fail(message: string): void {
    this.error = message;
    this.tries = 0;
    console.error("gateway", message);
  }

  closed(code: number): void {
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
