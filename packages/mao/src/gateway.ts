import { DurableObject } from "cloudflare:workers";
import { boostMessage, isBoost, type BoostMessage } from "./boost.ts";
import {
  catchUpBridgeDetailed,
  ensureBridge,
  mirrorThreadCreate,
  mirrorThreadDelete,
  mirrorThreadUpdate,
  pendingBridgeCatchUp,
  relayDiscordCreate,
  relayDiscordDelete,
  relayDiscordUpdate,
  relayFluxerCreate,
  relayFluxerDelete,
  relayFluxerUpdate,
  type BridgeEnv,
  type BridgeThreadCreate,
  type BridgeThreadDelete,
  type BridgeThreadUpdate,
  type DiscordBridgeMessage,
  type Platform,
} from "./bridge.ts";
import { getUser as discordGetUser } from "./discord.ts";
import { currentUser, fluxerEndpoints, removeUserReaction, type FluxerMessage } from "./fluxer.ts";
import { handleRoleReaction, type RoleEnv } from "./roles.ts";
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
import { rebuildRankBuckets } from "./rankbuckets.ts";
import { welcomeMember, type WelcomeMember } from "./welcome.ts";

const DISCORD_GATEWAY = "wss://gateway.discord.gg";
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
  user?: { id?: string | null } | null;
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

type FluxerReadyData = {
  session_id: string;
  user?: { id?: string | null } | null;
};

type MessageDelete = {
  id: string;
  channel_id?: string | null;
};

type MessageDeleteBulk = {
  ids?: unknown[];
  channel_id?: string | null;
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
  discordSocket: WebSocket | null = null;
  discordResumeUrl: string | null = null;
  discordSessionId: string | null = null;
  discordSequence: number | null = null;
  discordBeatMs = 0;
  discordBeatTimer: number | null = null;
  discordAcked = true;
  discordTries = 0;
  discordError: string | null = null;
  discordRetryAt: number | null = null;
  discordSeen = new Set<string>();
  discordBotUserId: string | null = null;

  fluxerSocket: WebSocket | null = null;
  fluxerSessionId: string | null = null;
  fluxerSequence: number | null = null;
  fluxerBeatMs = 0;
  fluxerBeatTimer: number | null = null;
  fluxerAcked = true;
  fluxerTries = 0;
  fluxerError: string | null = null;
  fluxerRetryAt: number | null = null;
  fluxerDialing: Promise<void> | null = null;
  fluxerGeneration = 0;
  fluxerSeen = new Set<string>();
  fluxerBotUserId: string | null = null;

  lastPreview: LastOutcome | null = null;
  lastWelcome: LastOutcome | null = null;
  lastBoost: LastOutcome | null = null;
  lastLevel: LastOutcome | null = null;
  lastReaction: LastOutcome | null = null;
  lastBridge: LastOutcome | null = null;
  lastFluxerBridge: LastOutcome | null = null;
  lastFluxerPreview: LastOutcome | null = null;
  lastFluxerWelcome: LastOutcome | null = null;
  lastFluxerLevel: LastOutcome | null = null;
  lastFluxerReaction: LastOutcome | null = null;
  bridgePausedUntil = 0; // DO rows-read limit hit; bridge work resumes after the UTC reset

  alarmWrites: Promise<void> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);

    void ctx.blockConcurrencyWhile(async () => {
      ensureLevels(this.ctx.storage.sql);
      ensurePanelConfig(this.ctx.storage.sql);
      ensureBridge(this.ctx.storage.sql);
      this.discordBotUserId = readBridgeMeta(this.ctx.storage.sql, "bot_user_id:discord");
      this.fluxerBotUserId = readBridgeMeta(this.ctx.storage.sql, "bot_user_id:fluxer");

      if (env.DISCORD_BOT_TOKEN || env.FLUXER_BOT_TOKEN) await this.keepalive();
    });

    if (env.DISCORD_BOT_TOKEN) this.dialDiscord();
    if (env.FLUXER_BOT_TOKEN) this.ctx.waitUntil(this.dialFluxer());
  }

  async start() {
    this.discordError = null;
    this.discordTries = 0;
    this.discordRetryAt = null;
    this.hangupDiscord();
    void this.keepalive();
    this.dialDiscord();
    return this.snapshotDiscord();
  }

  async state() {
    return this.snapshotDiscord();
  }

  async startFluxer() {
    this.fluxerError = null;
    this.fluxerTries = 0;
    this.fluxerRetryAt = null;
    this.hangupFluxer();
    this.fluxerDialing = null;
    void this.keepalive();
    await this.dialFluxer();
    return this.snapshotFluxer();
  }

  async stateFluxer() {
    return this.snapshotFluxer();
  }

  importLevels(rows: [string, number][], platform: Platform): number {
    const sql = this.ctx.storage.sql;
    ensureLevels(sql);

    for (const [userId, xp] of rows) {
      sql.exec(
        `INSERT INTO levels (platform, user_id, xp, last_xp_at) VALUES (?, ?, ?, 0)
         ON CONFLICT(platform, user_id) DO UPDATE SET xp = MAX(levels.xp, excluded.xp)`,
        platform,
        userId,
        xp,
      );
    }
    rebuildRankBuckets(sql, platform);

    return rows.length;
  }

  exportLevels(platform: Platform): LevelRow[] {
    const sql = this.ctx.storage.sql;
    ensureLevels(sql);
    return sql
      .exec<LevelRow>(
        "SELECT user_id, xp FROM levels WHERE platform = ? ORDER BY xp DESC",
        platform,
      )
      .toArray();
  }

  rememberBotUserId(platform: Platform, value: unknown): void {
    if (typeof value !== "string" || !value) return;
    const sql = this.ctx.storage.sql;
    ensureBridge(sql);
    sql.exec(
      `INSERT INTO bridge_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      `bot_user_id:${platform}`,
      value,
    );
    if (platform === "discord") this.discordBotUserId = value;
    else this.fluxerBotUserId = value;
  }

  async identifyBot(platform: Platform): Promise<void> {
    try {
      const id =
        platform === "fluxer"
          ? (await currentUser(this.env)).id
          : (await discordGetUser(this.env, "@me")).id;
      this.rememberBotUserId(platform, id);
    } catch (error) {
      console.error(
        platform === "fluxer"
          ? "fluxer bot identity lookup failed"
          : "discord bot identity lookup failed",
        error,
      );
    }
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
    const now = Date.now();
    const discord = Boolean(this.env.DISCORD_BOT_TOKEN) && !this.discordError;
    const fluxer = Boolean(this.env.FLUXER_BOT_TOKEN) && !this.fluxerError;

    if (discord || fluxer) void this.keepalive();

    if (discord) {
      if (this.discordRetryAt === null || this.discordRetryAt <= now) {
        this.dialDiscord();
      } else {
        void this.scheduleAlarm(this.discordRetryAt);
      }
    }

    if (fluxer) {
      if (this.fluxerRetryAt === null || this.fluxerRetryAt <= now) {
        this.ctx.waitUntil(this.dialFluxer());
      } else {
        void this.scheduleAlarm(this.fluxerRetryAt);
      }
    }

    const sql = this.ctx.storage.sql;
    if (now >= this.bridgePausedUntil) {
      try {
        if (pendingBridgeCatchUp("discord", sql).some((item) => item.nextAttemptAt <= now)) {
          this.catchUp("discord", false);
        }
        if (pendingBridgeCatchUp("fluxer", sql).some((item) => item.nextAttemptAt <= now)) {
          this.catchUp("fluxer", false);
        }
      } catch (error) {
        this.pauseBridge(error);
      }
    }
  }

  pauseBridge(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes("Exceeded allowed rows read")) return;
    const reset = new Date();
    reset.setUTCHours(24, 0, 0, 0);
    this.bridgePausedUntil = Math.max(this.bridgePausedUntil, reset.getTime());
    console.error("bridge paused until", new Date(this.bridgePausedUntil).toISOString());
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

  snapshotDiscord() {
    return {
      online: this.discordSocket?.readyState === WebSocket.OPEN,
      session: Boolean(this.discordSessionId),
      tries: this.discordTries,
      error: this.discordError,
      lastPreview: this.lastPreview,
      lastWelcome: this.lastWelcome,
      lastBoost: this.lastBoost,
      lastLevel: this.lastLevel,
      lastReaction: this.lastReaction,
      lastBridge: this.lastBridge,
    };
  }

  snapshotFluxer() {
    return {
      online: this.fluxerSocket?.readyState === WebSocket.OPEN,
      session: Boolean(this.fluxerSessionId),
      tries: this.fluxerTries,
      error: this.fluxerError,
      lastPreview: this.lastFluxerPreview,
      lastWelcome: this.lastFluxerWelcome,
      lastLevel: this.lastFluxerLevel,
      lastReaction: this.lastFluxerReaction,
      lastBridge: this.lastFluxerBridge,
    };
  }

  hangupDiscord(): void {
    const socket = this.discordSocket;
    this.discordSocket = null;
    this.discordSessionId = null;
    this.discordSequence = null;
    this.discordResumeUrl = null;
    this.discordRetryAt = null;

    if (socket) {
      socket.onmessage = null;
      socket.onclose = null;
      socket.close();
    }

    clearInterval(this.discordBeatTimer);
    this.discordBeatTimer = null;
  }

  hangupFluxer(): void {
    const socket = this.fluxerSocket;
    this.fluxerSocket = null;
    this.fluxerSessionId = null;
    this.fluxerSequence = null;
    this.fluxerRetryAt = null;
    this.fluxerGeneration += 1;

    if (socket) {
      socket.onmessage = null;
      socket.onclose = null;
      socket.close();
    }

    clearInterval(this.fluxerBeatTimer);
    this.fluxerBeatTimer = null;
  }

  dialDiscord(): void {
    if (this.discordSocket && this.discordSocket.readyState <= WebSocket.OPEN) return;
    this.discordRetryAt = null;

    const base = this.discordSessionId
      ? (this.discordResumeUrl ?? DISCORD_GATEWAY)
      : DISCORD_GATEWAY;
    let socket: WebSocket;
    try {
      socket = new WebSocket(`${base}/?v=10&encoding=json`);
    } catch (error) {
      this.failDiscord(String((error as { message?: unknown } | null)?.message ?? error));
      return;
    }

    this.discordSocket = socket;
    socket.onmessage = (event) => this.receiveDiscord(event.data as string | ArrayBuffer);
    socket.onclose = (event) => this.closedDiscord(event.code);
    socket.onerror = () => {};
  }

  async dialFluxer(): Promise<void> {
    if (this.fluxerSocket && this.fluxerSocket.readyState <= WebSocket.OPEN) return;
    if (!this.env.FLUXER_BOT_TOKEN) return;
    if (this.fluxerDialing) return this.fluxerDialing;

    const generation = this.fluxerGeneration;
    this.fluxerRetryAt = null;

    const work = (async () => {
      let base: string;
      try {
        base = (await fluxerEndpoints(this.env)).gateway;
      } catch (error) {
        if (generation === this.fluxerGeneration) {
          this.failFluxer(String((error as { message?: unknown } | null)?.message ?? error));
        }
        return;
      }

      if (generation !== this.fluxerGeneration) return;
      if (this.fluxerSocket && this.fluxerSocket.readyState <= WebSocket.OPEN) return;

      const separator = base.includes("?") ? "&" : "?";
      let socket: WebSocket;
      try {
        socket = new WebSocket(`${base}${separator}v=1&encoding=json`);
      } catch (error) {
        this.failFluxer(String((error as { message?: unknown } | null)?.message ?? error));
        return;
      }

      this.fluxerSocket = socket;
      socket.onmessage = (event) => this.receiveFluxer(event.data as string | ArrayBuffer);
      socket.onclose = (event) => this.closedFluxer(event.code);
      socket.onerror = () => {};
    })();

    this.fluxerDialing = work;
    try {
      await work;
    } finally {
      if (this.fluxerDialing === work) this.fluxerDialing = null;
    }
  }

  receiveDiscord(raw: string | ArrayBuffer): void {
    let payload: GatewayPayload;
    try {
      payload = JSON.parse(typeof raw === "string" ? raw : decoder.decode(raw)) as GatewayPayload;
    } catch {
      return;
    }

    if (payload.s) this.discordSequence = payload.s;

    switch (payload.op) {
      case 1:
        this.sendDiscord(1, this.discordSequence);
        break;
      case 7:
        this.retryDiscord();
        break;
      case 9:
        this.discordSessionId = null;
        this.discordSequence = null;
        this.retryDiscord(1000 + Math.round(Math.random() * 4000));
        break;
      case 10:
        this.handshakeDiscord((payload.d as { heartbeat_interval: number }).heartbeat_interval);
        break;
      case 11:
        this.discordAcked = true;
        break;
      case 0:
        this.dispatchDiscord(payload);
        break;
    }
  }

  receiveFluxer(raw: string | ArrayBuffer): void {
    let payload: GatewayPayload;
    try {
      payload = JSON.parse(typeof raw === "string" ? raw : decoder.decode(raw)) as GatewayPayload;
    } catch {
      return;
    }

    if (typeof payload.s === "number") this.fluxerSequence = payload.s;

    switch (payload.op) {
      case 1:
        this.sendFluxer(1, this.fluxerSequence);
        break;
      case 7:
        this.retryFluxer();
        break;
      case 9:
        this.fluxerSessionId = null;
        this.fluxerSequence = null;
        this.retryFluxer(1000 + Math.round(Math.random() * 4000));
        break;
      case 10:
        this.handshakeFluxer((payload.d as { heartbeat_interval: number }).heartbeat_interval);
        break;
      case 11:
        this.fluxerAcked = true;
        break;
      case 0:
        this.dispatchFluxer(payload);
        break;
    }
  }

  dispatchDiscord({ t: type, d: data }: GatewayPayload): void {
    if (type === "READY") {
      const ready = data as ReadyData;
      this.discordSessionId = ready.session_id;
      this.discordResumeUrl = ready.resume_gateway_url ?? null;
      this.discordTries = 0;
      this.discordError = null;
      this.discordRetryAt = null;
      if (ready.user?.id) this.rememberBotUserId("discord", ready.user.id);
      else this.ctx.waitUntil(this.identifyBot("discord"));
      this.catchUp("discord");
    }

    if (type === "RESUMED") {
      this.discordTries = 0;
      this.discordRetryAt = null;
      this.catchUp("discord");
    }
    if (type === "MESSAGE_CREATE") {
      const message = data as MessageCreateData;
      if (this.isNewDiscord(message.id)) {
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
    if (type === "THREAD_CREATE") this.bridgeThreadCreate("discord", data as BridgeThreadCreate);
    if (type === "THREAD_UPDATE") this.bridgeThreadUpdate("discord", data as BridgeThreadUpdate);
    if (type === "THREAD_DELETE") this.bridgeThreadDelete("discord", data as BridgeThreadDelete);
  }

  dispatchFluxer({ t: type, d: data, s: seq }: GatewayPayload): void {
    if (type === "READY") {
      const ready = data as FluxerReadyData;
      this.fluxerSessionId = ready.session_id;
      this.fluxerTries = 0;
      this.fluxerError = null;
      this.fluxerRetryAt = null;
      if (ready.user?.id) this.rememberBotUserId("fluxer", ready.user.id);
      else this.ctx.waitUntil(this.identifyBot("fluxer"));
      this.catchUp("fluxer");
    }

    if (type === "RESUMED") {
      this.fluxerTries = 0;
      this.fluxerRetryAt = null;
      this.catchUp("fluxer");
    }

    if (type === "MESSAGE_CREATE") {
      const message = data as FluxerMessage;
      if (this.isNewFluxer(message.id)) {
        this.preview(message, "fluxer");
        this.message(message as unknown as LevelMessage, "fluxer");
        this.fluxerCreate(message);
      }
    }

    if (type === "MESSAGE_UPDATE") this.fluxerUpdate(data as FluxerMessage);
    if (type === "MESSAGE_DELETE") this.fluxerDelete(data as MessageDelete);
    if (type === "MESSAGE_DELETE_BULK") this.fluxerDeleteBulk(data as MessageDeleteBulk);
    if (type === "MESSAGE_REACTION_ADD") {
      const reaction = data as Reaction;
      this.reaction(reaction, "fluxer");
      this.roleReaction(reaction, seq);
    }
    if (type === "GUILD_MEMBER_ADD") this.welcome(data as MemberAddData, "fluxer");
    if (type === "THREAD_CREATE") this.bridgeThreadCreate("fluxer", data as BridgeThreadCreate);
    if (type === "THREAD_UPDATE") this.bridgeThreadUpdate("fluxer", data as BridgeThreadUpdate);
    if (type === "THREAD_DELETE") this.bridgeThreadDelete("fluxer", data as BridgeThreadDelete);
  }

  isNewDiscord(id: string): boolean {
    if (this.discordSeen.has(id)) return false;
    this.discordSeen.add(id);
    if (this.discordSeen.size > SEEN_LIMIT) {
      const oldest = this.discordSeen.values().next().value;
      if (oldest !== undefined) this.discordSeen.delete(oldest);
    }
    return true;
  }

  isNewFluxer(id: string): boolean {
    if (!id) return false;
    if (this.fluxerSeen.has(id)) return false;
    this.fluxerSeen.add(id);
    if (this.fluxerSeen.size > SEEN_LIMIT) {
      const oldest = this.fluxerSeen.values().next().value;
      if (oldest !== undefined) this.fluxerSeen.delete(oldest);
    }
    return true;
  }

  handshakeDiscord(interval: number): void {
    this.discordBeatMs = interval;

    const data = this.discordSessionId
      ? {
          token: this.env.DISCORD_BOT_TOKEN,
          session_id: this.discordSessionId,
          seq: this.discordSequence ?? 0,
        }
      : {
          token: this.env.DISCORD_BOT_TOKEN,
          intents: INTENTS,
          properties: { os: "linux", browser: "mao", device: "mao" },
        };

    this.sendDiscord(this.discordSessionId ? 6 : 2, data);
    this.beatDiscord();
  }

  handshakeFluxer(interval: number): void {
    this.fluxerBeatMs = interval;

    const data = this.fluxerSessionId
      ? {
          token: this.env.FLUXER_BOT_TOKEN,
          session_id: this.fluxerSessionId,
          seq: this.fluxerSequence ?? 0,
        }
      : {
          token: this.env.FLUXER_BOT_TOKEN,
          properties: { os: "linux", browser: "mao", device: "mao" },
        };

    this.sendFluxer(this.fluxerSessionId ? 6 : 2, data);
    this.beatFluxer();
  }

  beatDiscord(): void {
    clearInterval(this.discordBeatTimer);
    this.discordAcked = true;
    this.discordBeatTimer = setInterval(() => {
      if (!this.discordAcked) {
        this.retryDiscord();
        return;
      }
      this.discordAcked = false;
      this.sendDiscord(1, this.discordSequence);
    }, this.discordBeatMs) as unknown as number;
  }

  beatFluxer(): void {
    clearInterval(this.fluxerBeatTimer);
    this.fluxerAcked = true;
    this.fluxerBeatTimer = setInterval(() => {
      if (!this.fluxerAcked) {
        this.retryFluxer();
        return;
      }
      this.fluxerAcked = false;
      this.sendFluxer(1, this.fluxerSequence);
    }, this.fluxerBeatMs) as unknown as number;
  }

  sendDiscord(op: number, d?: unknown): void {
    this.discordSocket?.send(JSON.stringify({ op, d }));
  }

  sendFluxer(op: number, d?: unknown): void {
    this.fluxerSocket?.send(JSON.stringify({ op, d }));
  }

  setPreview(platform: Platform, outcome: string): void {
    const value = { at: Date.now(), outcome };
    if (platform === "discord") this.lastPreview = value;
    else this.lastFluxerPreview = value;
  }

  setWelcome(platform: Platform, outcome: string): void {
    const value = { at: Date.now(), outcome };
    if (platform === "discord") this.lastWelcome = value;
    else this.lastFluxerWelcome = value;
  }

  setLevel(platform: Platform, outcome: string): void {
    const value = { at: Date.now(), outcome };
    if (platform === "discord") this.lastLevel = value;
    else this.lastFluxerLevel = value;
  }

  setReaction(platform: Platform, outcome: string): void {
    const value = { at: Date.now(), outcome };
    if (platform === "discord") this.lastReaction = value;
    else this.lastFluxerReaction = value;
  }

  preview(data: PreviewMessage, platform: Platform = "discord"): void {
    this.ctx.waitUntil(
      previewMessage(data, this.env, platform)
        .then((outcome) => {
          this.setPreview(platform, outcome);
        })
        .catch((error) => {
          this.setPreview(platform, "failed");
          console.error(platform === "fluxer" ? "fluxer preview failed" : "preview failed", error);
        }),
    );
  }

  welcome(data: MemberAddData, platform: Platform = "discord"): void {
    const key = `join:${data.guild_id}:${data.user?.id}:${data.joined_at}`;
    const fresh = platform === "fluxer" ? this.isNewFluxer(key) : this.isNewDiscord(key);
    if (!fresh) return;

    this.ctx.waitUntil(
      welcomeMember(data, this.env, platform)
        .then((outcome) => {
          this.setWelcome(platform, outcome);
        })
        .catch((error) => {
          this.setWelcome(platform, "failed");
          console.error(platform === "fluxer" ? "fluxer welcome failed" : "welcome failed", error);
        }),
    );

    this.ctx.waitUntil(
      restoreLevelRole(data, this.env, this.ctx.storage.sql, platform)
        .then((result) => {
          if (result?.tier) {
            this.setLevel(platform, `restored ${result.tier.name}`);
          }
        })
        .catch((error) =>
          console.error(
            platform === "fluxer"
              ? "fluxer level role restore failed"
              : "level role restore failed",
            error,
          ),
        ),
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

  message(data: LevelMessage, platform: Platform = "discord"): void {
    this.ctx.waitUntil(
      messageXp(data, this.env, this.ctx.storage.sql, platform)
        .then((outcome) => {
          this.setLevel(platform, outcome);
        })
        .catch((error) => {
          this.setLevel(platform, "failed");
          console.error(platform === "fluxer" ? "fluxer level failed" : "level failed", error);
        }),
    );
  }

  roleReaction(data: Reaction, seq?: number): void {
    const {
      message_id: messageId,
      channel_id: channelId,
      guild_id: guildId,
      user_id: userId,
    } = data;
    const emoji = data.emoji;
    if (!messageId || !channelId || !guildId || !userId) return;
    if (!emoji || typeof emoji.name !== "string" || !emoji.name) return;
    if (emoji.id !== undefined && emoji.id !== null && typeof emoji.id !== "string") return;
    const emojiKey = emoji.id ? `${emoji.name}:${emoji.id}` : emoji.name;
    if (userId === this.fluxerBotUserId || data.member?.user?.bot) return;
    if (!this.isNewFluxer(`reaction:${messageId}:${userId}:${emojiKey}:${seq ?? ""}`)) return;

    const memberRoles = Array.isArray(data.member?.roles)
      ? data.member.roles.filter((role): role is string => typeof role === "string")
      : undefined;

    this.ctx.waitUntil(
      handleRoleReaction(this.env as unknown as RoleEnv, this, {
        messageId,
        guildId,
        userId,
        emoji: emojiKey,
        memberRoles,
      })
        .then(async (outcome) => {
          if (outcome === "ignored") return;
          try {
            const response = await removeUserReaction(
              this.env,
              channelId,
              messageId,
              emojiKey,
              userId,
            );
            if (!response.ok) {
              console.error(
                "fluxer reaction cleanup failed",
                response.status,
                response.status === 403
                  ? "MANAGE_MESSAGES permission may be missing"
                  : response.statusText,
              );
            }
          } catch (error) {
            console.error("fluxer reaction cleanup failed", error);
          }
        })
        .catch((error) => {
          console.error("fluxer role reaction failed", error);
        }),
    );
  }

  reaction(data: Reaction, platform: Platform = "discord"): void {
    this.ctx.waitUntil(
      reactionXp(data, this.env, this.ctx.storage.sql, platform)
        .then((outcome) => {
          this.setReaction(platform, outcome);
        })
        .catch((error) => {
          this.setReaction(platform, "failed");
          console.error(
            platform === "fluxer" ? "fluxer reaction failed" : "reaction failed",
            error,
          );
        }),
    );
  }

  catchUp(platform: Platform, force = true): void {
    this.ctx.waitUntil(
      catchUpBridgeDetailed(platform, this.bridgeEnv(), this.ctx.storage.sql, { force })
        .then((result) => {
          if (result.pending) {
            const outcome =
              result.relayed > 0
                ? `caught up ${result.relayed}, retry pending`
                : "catch-up pending";
            this.setLastBridge(platform, outcome);
            if (result.nextAttemptAt !== null) {
              void this.scheduleAlarm(result.nextAttemptAt);
            }
          } else if (result.relayed > 0) {
            this.setLastBridge(platform, `caught up ${result.relayed}`);
          }
        })
        .catch((error) => {
          this.setLastBridge(platform, "failed");
          this.pauseBridge(error);
          console.error(
            platform === "discord" ? "bridge catch-up failed" : "fluxer bridge catch-up failed",
            error,
          );
        }),
    );
  }

  setLastBridge(platform: Platform, outcome: string): void {
    const value = { at: Date.now(), outcome };
    if (platform === "discord") this.lastBridge = value;
    else this.lastFluxerBridge = value;
  }

  bridgeCreate(message: DiscordBridgeMessage): void {
    this.trackBridge(
      "discord",
      relayDiscordCreate(message, this.bridgeEnv(), this.ctx.storage.sql),
    );
  }

  bridgeUpdate(message: DiscordBridgeMessage): void {
    this.trackBridge(
      "discord",
      relayDiscordUpdate(message, this.bridgeEnv(), this.ctx.storage.sql),
    );
  }

  bridgeDelete(message: { id: string }): void {
    if (!message.id) return;
    this.trackBridge(
      "discord",
      relayDiscordDelete(message, this.bridgeEnv(), this.ctx.storage.sql),
    );
  }

  bridgeThreadCreate(platform: Platform, thread: BridgeThreadCreate): void {
    if (typeof thread?.id !== "string" || typeof thread.parent_id !== "string") return;
    this.trackBridge(
      platform,
      mirrorThreadCreate(platform, thread, this.bridgeEnv(), this.ctx.storage.sql),
    );
  }

  bridgeThreadUpdate(platform: Platform, thread: BridgeThreadUpdate): void {
    if (typeof thread?.id !== "string") return;
    this.trackBridge(
      platform,
      mirrorThreadUpdate(platform, thread, this.bridgeEnv(), this.ctx.storage.sql),
    );
  }

  bridgeThreadDelete(platform: Platform, thread: BridgeThreadDelete): void {
    if (typeof thread?.id !== "string") return;
    this.trackBridge(
      platform,
      mirrorThreadDelete(platform, thread, this.bridgeEnv(), this.ctx.storage.sql),
    );
  }

  fluxerCreate(message: FluxerMessage): void {
    this.trackBridge("fluxer", relayFluxerCreate(message, this.bridgeEnv(), this.ctx.storage.sql));
  }

  fluxerUpdate(message: FluxerMessage): void {
    this.trackBridge("fluxer", relayFluxerUpdate(message, this.bridgeEnv(), this.ctx.storage.sql));
  }

  fluxerDelete(message: MessageDelete): void {
    if (!message.id) return;
    this.trackBridge("fluxer", relayFluxerDelete(message, this.bridgeEnv(), this.ctx.storage.sql));
  }

  fluxerDeleteBulk(message: MessageDeleteBulk): void {
    for (const id of message.ids ?? []) {
      if (typeof id === "string") {
        this.fluxerDelete({ id, channel_id: message.channel_id });
      }
    }
  }

  trackBridge(platform: Platform, work: Promise<string>): void {
    this.ctx.waitUntil(
      work
        .then((outcome) => {
          this.setLastBridge(platform, outcome);
        })
        .catch((error) => {
          this.setLastBridge(platform, "failed");
          console.error(platform === "discord" ? "bridge failed" : "fluxer bridge failed", error);
        }),
    );
  }

  bridgeEnv(): BridgeEnv {
    return this.env as Env & BridgeEnv;
  }

  retryDiscord(delay = this.backoffDiscord()): void {
    const socket = this.discordSocket;
    this.discordSocket = null;
    if (socket) {
      socket.onmessage = null;
      socket.onclose = null;
      socket.close();
    }

    clearInterval(this.discordBeatTimer);
    this.discordBeatTimer = null;
    this.discordRetryAt = Date.now() + delay;
    void this.scheduleAlarm(this.discordRetryAt);
  }

  retryFluxer(delay = this.backoffFluxer()): void {
    const socket = this.fluxerSocket;
    this.fluxerSocket = null;
    if (socket) {
      socket.onmessage = null;
      socket.onclose = null;
      socket.close();
    }

    clearInterval(this.fluxerBeatTimer);
    this.fluxerBeatTimer = null;
    this.fluxerRetryAt = Date.now() + delay;
    void this.scheduleAlarm(this.fluxerRetryAt);
  }

  backoffDiscord(): number {
    this.discordTries += 1;
    const base = Math.min(1000 * 2 ** (this.discordTries - 1), MAX_DELAY);
    return Math.round(base + Math.random() * 1000);
  }

  backoffFluxer(): number {
    this.fluxerTries += 1;
    const base = Math.min(1000 * 2 ** (this.fluxerTries - 1), MAX_DELAY);
    return Math.round(base + Math.random() * 1000);
  }

  failDiscord(message: string): void {
    this.discordError = message;
    this.discordTries = 0;
    this.discordRetryAt = null;
    console.error("gateway", message);
  }

  failFluxer(message: string): void {
    this.fluxerError = message;
    this.fluxerTries = 0;
    this.fluxerRetryAt = null;
    console.error("fluxer gateway", message);
  }

  closedDiscord(code: number): void {
    this.discordSocket = null;
    clearInterval(this.discordBeatTimer);
    this.discordBeatTimer = null;

    if (code === 4004) return this.failDiscord("discord rejected the bot token");
    if (code === 4013) return this.failDiscord("invalid gateway intents");
    if (code === 4014) {
      return this.failDiscord("enable the server members and message content intents");
    }

    if (code === 4003 || code === 4007 || code === 4009) {
      this.discordSessionId = null;
      this.discordSequence = null;
    }

    this.retryDiscord();
  }

  closedFluxer(code: number): void {
    this.fluxerSocket = null;
    clearInterval(this.fluxerBeatTimer);
    this.fluxerBeatTimer = null;

    if (code === 4004) return this.failFluxer("fluxer rejected the bot token");
    if (code === 4012) return this.failFluxer("invalid Fluxer gateway API version");
    if (code === 4000 || code === 4007 || code === 4009) {
      this.fluxerSessionId = null;
      this.fluxerSequence = null;
    }

    this.retryFluxer();
  }
}

function readBridgeMeta(sql: SqlStorage, key: string): string | null {
  ensureBridge(sql);
  const row = sql
    .exec<{ value: string }>("SELECT value FROM bridge_meta WHERE key = ?", key)
    .toArray()[0];
  return row?.value || null;
}
