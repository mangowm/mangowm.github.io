import { DurableObject } from "cloudflare:workers";
import {
  catchUpBridgeDetailed,
  ensureBridge,
  pendingBridgeCatchUp,
  relayFluxerCreate,
  relayFluxerDelete,
  relayFluxerUpdate,
  type BridgeEnv,
} from "./bridge.ts";
import { fluxerEndpoints, type FluxerMessage } from "./fluxer.ts";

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
};

type MessageDelete = {
  id: string;
  channel_id?: string | null;
};

type MessageDeleteBulk = {
  ids?: unknown[];
  channel_id?: string | null;
};

export class FluxerGateway extends DurableObject<Env> {
  socket: WebSocket | null = null;
  sessionId: string | null = null;
  sequence: number | null = null;
  beatMs = 0;
  beatTimer: number | null = null;
  acked = true;
  tries = 0;
  error: string | null = null;
  lastBridge: LastOutcome | null = null;
  seen = new Set<string>();
  alarmWrites: Promise<void> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);

    void ctx.blockConcurrencyWhile(async () => {
      ensureBridge(this.ctx.storage.sql);
      if (!env.FLUXER_BOT_TOKEN) return;
      await this.keepalive();
      await this.dial();
    });
  }

  async start() {
    this.error = null;
    this.tries = 0;
    this.hangup();
    void this.keepalive();
    await this.dial();
    return this.snapshot();
  }

  async state() {
    return this.snapshot();
  }

  alarm(): void {
    if (this.error) return;
    void this.keepalive();
    void this.dial();
    if (pendingBridgeCatchUp("fluxer", this.ctx.storage.sql).length > 0) {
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
      lastBridge: this.lastBridge,
    };
  }

  hangup(): void {
    const socket = this.socket;
    this.socket = null;
    this.sessionId = null;
    this.sequence = null;

    if (socket) {
      socket.onmessage = null;
      socket.onclose = null;
      socket.close();
    }

    clearInterval(this.beatTimer);
    this.beatTimer = null;
  }

  async dial(): Promise<void> {
    if (this.socket && this.socket.readyState <= WebSocket.OPEN) return;
    if (!this.env.FLUXER_BOT_TOKEN) return;

    let base: string;
    try {
      base = (await fluxerEndpoints(this.env)).gateway;
    } catch (error) {
      this.fail(String((error as { message?: unknown } | null)?.message ?? error));
      return;
    }

    const separator = base.includes("?") ? "&" : "?";
    let socket: WebSocket;
    try {
      socket = new WebSocket(`${base}${separator}v=1&encoding=json`);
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

    if (typeof payload.s === "number") this.sequence = payload.s;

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
      this.tries = 0;
      this.error = null;
      this.catchUp();
    }

    if (type === "RESUMED") {
      this.tries = 0;
      this.catchUp();
    }

    if (type === "MESSAGE_CREATE") {
      const message = data as FluxerMessage;
      if (this.isNew(message.id)) this.create(message);
    }

    if (type === "MESSAGE_UPDATE") this.update(data as FluxerMessage);
    if (type === "MESSAGE_DELETE") this.delete(data as MessageDelete);
    if (type === "MESSAGE_DELETE_BULK") this.deleteBulk(data as MessageDeleteBulk);
  }

  isNew(id: string): boolean {
    if (!id) return false;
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
      ? { token: this.env.FLUXER_BOT_TOKEN, session_id: this.sessionId, seq: this.sequence ?? 0 }
      : {
          token: this.env.FLUXER_BOT_TOKEN,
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

  catchUp(force = true): void {
    this.ctx.waitUntil(
      catchUpBridgeDetailed("fluxer", this.bridgeEnv(), this.ctx.storage.sql, { force })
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
          console.error("fluxer bridge catch-up failed", error);
        }),
    );
  }

  create(message: FluxerMessage): void {
    this.track(relayFluxerCreate(message, this.bridgeEnv(), this.ctx.storage.sql));
  }

  update(message: FluxerMessage): void {
    this.track(relayFluxerUpdate(message, this.bridgeEnv(), this.ctx.storage.sql));
  }

  delete(message: MessageDelete): void {
    if (!message.id) return;
    this.track(relayFluxerDelete(message, this.bridgeEnv(), this.ctx.storage.sql));
  }

  deleteBulk(message: MessageDeleteBulk): void {
    for (const id of message.ids ?? []) {
      if (typeof id === "string") this.delete({ id, channel_id: message.channel_id });
    }
  }

  track(work: Promise<string>): void {
    this.ctx.waitUntil(
      work
        .then((outcome) => {
          this.lastBridge = { at: Date.now(), outcome };
        })
        .catch((error) => {
          this.lastBridge = { at: Date.now(), outcome: "failed" };
          console.error("fluxer bridge failed", error);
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
    console.error("fluxer gateway", message);
  }

  closed(code: number): void {
    this.socket = null;
    clearInterval(this.beatTimer);
    this.beatTimer = null;

    if (code === 4004) return this.fail("fluxer rejected the bot token");
    if (code === 4012) return this.fail("invalid Fluxer gateway API version");
    if (code === 4000 || code === 4007 || code === 4009) {
      this.sessionId = null;
      this.sequence = null;
    }

    this.retry();
  }
}
