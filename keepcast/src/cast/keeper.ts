// Keeps each enabled screen showing its page.
//
// Every few seconds the keeper asks the receiver what it is doing:
// - something else is on screen (a video, music, someone's cast): step aside
//   and wait until the screen has been idle for a grace period;
// - DashCast is showing a session somebody else started: also step aside;
// - our own session is up but the page stopped pinging: reload it;
// - the screen is idle: cast the page.
import { CastError, type ReceiverSnapshot, type SendOptions, type SendResult } from './dashcast.ts';

export type CastPort = {
  status(host: string): Promise<ReceiverSnapshot>;
  send(host: string, url: string, options?: SendOptions): Promise<SendResult>;
  stop(host: string, sessionId: string): Promise<void>;
};

export type KeeperTarget = {
  id: string;
  host: string;
  enabled: boolean;
  /** `dashboard` pages ping back; `url` pages cannot, so only presence is checked. */
  mode: 'dashboard' | 'url';
  url: string;
  /** For `url` mode: reload the page this often (0 = never). */
  reloadMinutes?: number;
  /** The DashCast session KeepCast started before a restart, if known. */
  knownSession?: string;
};

export type KeeperState =
  | 'starting'
  | 'loading'
  | 'showing'
  | 'yielding'
  | 'waiting'
  | 'offline'
  | 'error'
  | 'paused';

export type KeeperStatus = {
  state: KeeperState;
  message: string;
  since: number;
  /** Name of the app that has the screen while yielding. */
  otherApp?: string;
  sessionId?: string;
};

export type KeeperOptions = {
  cast: CastPort;
  /** True while the page on this screen is alive (it pinged recently). */
  isAlive(id: string): boolean;
  intervalMs?: number;
  /** How long the screen must stay idle after someone else's cast. */
  graceMs?: number;
  /** How long to wait for a freshly cast page before casting again. */
  retryMs?: number;
  /** At boot, how long a running DashCast session gets to prove it is ours. */
  adoptMs?: number;
  /** How long the screen must stay idle between two looks before casting. */
  confirmIdleMs?: number;
  now?: () => number;
  log?: (level: 'debug' | 'info' | 'warn', message: string) => void;
};

type Runtime = {
  target: KeeperTarget;
  status: KeeperStatus;
  inFlight: boolean;
  nextCheckAt: number;
  failures: number;
  ownSession?: string;
  externalAt?: number;
  lastSendAt?: number;
  /** When the screen was first seen idle; a cast waits for a second look. */
  idleSince?: number;
  forced?: { interrupt: boolean };
};

export class Keeper {
  private readonly cast: CastPort;
  private readonly isAlive: (id: string) => boolean;
  private readonly intervalMs: number;
  private readonly graceMs: number;
  private readonly retryMs: number;
  private readonly adoptMs: number;
  private readonly confirmMs: number;
  private readonly now: () => number;
  private readonly log: NonNullable<KeeperOptions['log']>;
  private readonly hubs = new Map<string, Runtime>();
  private readonly listeners = new Set<(id: string, status: KeeperStatus) => void>();
  private readonly startedAt: number;
  private timer: ReturnType<typeof setInterval> | undefined;
  private stopped = false;

  constructor(options: KeeperOptions) {
    this.cast = options.cast;
    this.isAlive = options.isAlive;
    this.intervalMs = options.intervalMs ?? 10_000;
    this.graceMs = options.graceMs ?? 90_000;
    this.retryMs = options.retryMs ?? 30_000;
    this.adoptMs = options.adoptMs ?? 45_000;
    this.confirmMs = options.confirmIdleMs ?? 3_000;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => undefined);
    this.startedAt = this.now();
  }

  start(): void {
    if (this.timer || this.stopped) return;
    this.timer = setInterval(() => void this.tickAll(), 1_000);
    this.timer.unref?.();
    void this.tickAll();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  onChange(listener: (id: string, status: KeeperStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Adds or updates a screen. Changing its URL or host makes it cast again. */
  upsert(target: KeeperTarget): void {
    const existing = this.hubs.get(target.id);
    if (!existing) {
      this.hubs.set(target.id, {
        target,
        ...(target.knownSession ? { ownSession: target.knownSession } : {}),
        inFlight: false,
        nextCheckAt: 0,
        failures: 0,
        status: { state: target.enabled ? 'starting' : 'paused', message: 'Waiting for the first check.', since: this.now() },
      });
      return;
    }
    const changed =
      existing.target.url !== target.url || existing.target.host !== target.host || existing.target.mode !== target.mode;
    existing.target = target;
    if (changed && target.enabled && existing.ownSession) existing.forced = { interrupt: false };
    existing.nextCheckAt = 0;
  }

  remove(id: string): void {
    const runtime = this.hubs.get(id);
    if (!runtime) return;
    this.hubs.delete(id);
    if (runtime.ownSession) void this.cast.stop(runtime.target.host, runtime.ownSession).catch(() => undefined);
  }

  /** Casts now. With `interrupt`, whatever else is on screen is stopped first. */
  recast(id: string, options: { interrupt?: boolean } = {}): boolean {
    const runtime = this.hubs.get(id);
    if (!runtime) return false;
    runtime.forced = { interrupt: options.interrupt === true };
    delete runtime.externalAt;
    runtime.nextCheckAt = 0;
    void this.tick(runtime);
    return true;
  }

  status(id: string): KeeperStatus | undefined {
    return this.hubs.get(id)?.status;
  }

  ids(): string[] {
    return [...this.hubs.keys()];
  }

  private async tickAll(): Promise<void> {
    const now = this.now();
    for (const runtime of this.hubs.values()) {
      if (now >= runtime.nextCheckAt) void this.tick(runtime);
    }
  }

  /** One observation and at most one action for one screen. Public for tests. */
  async tick(runtime: Runtime): Promise<void> {
    if (this.stopped || runtime.inFlight) return;
    runtime.inFlight = true;
    const { target } = runtime;
    runtime.nextCheckAt = this.now() + this.intervalMs;
    try {
      if (!target.enabled) {
        if (runtime.ownSession) {
          const session = runtime.ownSession;
          delete runtime.ownSession;
          await this.cast.stop(target.host, session).catch(() => undefined);
          this.log('info', `${target.id}: released the screen`);
        }
        this.set(runtime, 'paused', 'Paused. The screen is left alone.');
        return;
      }

      const forced = runtime.forced;
      delete runtime.forced;
      if (forced) {
        await this.castNow(runtime, { restart: true, interrupt: forced.interrupt });
        return;
      }

      const snap = await this.cast.status(target.host);
      runtime.failures = 0;
      const now = this.now();
      if (snap.state !== 'idle') delete runtime.idleSince;

      if (snap.state === 'other_app') {
        runtime.externalAt = now;
        delete runtime.ownSession;
        const app = snap.applications.find((a) => !a.isIdleScreen && a.displayName)?.displayName;
        this.set(runtime, 'yielding', `${app ?? 'Another app'} is on screen; KeepCast waits.`, app);
        return;
      }

      if (snap.state === 'dashcast' && snap.dashcastSessionId !== runtime.ownSession) {
        if (this.isAlive(target.id) && snap.dashcastSessionId) {
          // Our page is up in a session we lost track of.
          runtime.ownSession = snap.dashcastSessionId;
          delete runtime.externalAt;
          this.set(runtime, 'showing', 'Showing the dashboard.');
          return;
        }
        if (runtime.externalAt === undefined && now - this.startedAt < this.adoptMs) {
          // Just started: a page of ours may still be reconnecting.
          this.set(runtime, 'waiting', 'A DashCast page is up; checking whether it is ours.');
          return;
        }
        // Somebody else's DashCast page. Never fight over the screen; an
        // explicit "show dashboard" request (recast) takes it over.
        runtime.externalAt = now;
        this.set(runtime, 'yielding', 'Another DashCast page is on screen; KeepCast waits.', 'DashCast');
        return;
      }

      if (runtime.externalAt !== undefined) {
        const idleFor = now - runtime.externalAt;
        if (idleFor < this.graceMs) {
          const left = Math.ceil((this.graceMs - idleFor) / 1000);
          this.set(runtime, 'waiting', `The screen is free again; KeepCast returns in ${left} s.`);
          return;
        }
        delete runtime.externalAt;
      }

      if (snap.state === 'dashcast') {
        // Our own session.
        if (target.mode === 'url') {
          const reloadMs = (target.reloadMinutes ?? 0) * 60_000;
          if (reloadMs > 0 && runtime.lastSendAt !== undefined && now - runtime.lastSendAt >= reloadMs) {
            await this.castNow(runtime, { restart: false });
            return;
          }
          this.set(runtime, 'showing', 'Showing the page.');
          return;
        }
        if (this.isAlive(target.id)) {
          this.set(runtime, 'showing', 'Showing the dashboard.');
          return;
        }
        if (runtime.lastSendAt !== undefined && now - runtime.lastSendAt < this.retryMs) {
          this.set(runtime, 'loading', 'The dashboard was sent; waiting for it to check in.');
          return;
        }
        this.log('info', `${target.id}: the dashboard stopped checking in; reloading it`);
        await this.castNow(runtime, { restart: true });
        return;
      }

      // Idle screen. Receivers are briefly idle while one app replaces
      // another, so only cast when a second look a moment later agrees.
      if (runtime.idleSince === undefined || now - runtime.idleSince < this.confirmMs) {
        runtime.idleSince ??= now;
        runtime.nextCheckAt = now + this.confirmMs;
        this.set(runtime, 'waiting', 'The screen is free; casting in a moment.');
        return;
      }
      delete runtime.idleSince;
      await this.castNow(runtime, { restart: false });
    } catch (error) {
      this.fail(runtime, error);
    } finally {
      runtime.inFlight = false;
    }
  }

  private async castNow(runtime: Runtime, options: SendOptions): Promise<void> {
    const { target } = runtime;
    this.set(runtime, 'loading', 'Casting the dashboard.');
    runtime.lastSendAt = this.now();
    try {
      const result = await this.cast.send(target.host, target.url, options);
      if (this.hubs.get(target.id) !== runtime) {
        // The screen was removed while casting: do not leave our page behind.
        void this.cast.stop(target.host, result.sessionId).catch(() => undefined);
        return;
      }
      runtime.ownSession = result.sessionId;
      runtime.lastSendAt = this.now();
      delete runtime.externalAt;
      this.log('info', `${target.id}: cast ${target.mode === 'url' ? target.url : 'the dashboard'}`);
      this.set(
        runtime,
        target.mode === 'url' ? 'showing' : 'loading',
        target.mode === 'url' ? 'Showing the page.' : 'The dashboard was sent; waiting for it to check in.',
      );
    } catch (error) {
      if (error instanceof CastError && error.code === 'other_app_active') {
        runtime.externalAt = this.now();
        delete runtime.ownSession;
        this.set(runtime, 'yielding', 'Another app took the screen; KeepCast waits.');
        return;
      }
      throw error;
    }
  }

  private fail(runtime: Runtime, error: unknown): void {
    const code = error instanceof CastError ? error.code : 'unknown';
    runtime.failures += 1;
    const backoff = Math.min(120_000, this.intervalMs * 2 ** Math.min(runtime.failures - 1, 4));
    runtime.nextCheckAt = this.now() + backoff;
    const offline = code === 'timeout' || code === 'socket_error';
    if (offline) {
      this.set(runtime, 'offline', `The screen does not answer; trying again in ${Math.round(backoff / 1000)} s.`);
    } else {
      this.set(runtime, 'error', `Cast failed (${code}); trying again in ${Math.round(backoff / 1000)} s.`);
    }
    this.log(runtime.failures === 1 ? 'warn' : 'debug', `${runtime.target.id}: ${code}`);
  }

  private set(runtime: Runtime, state: KeeperState, message: string, otherApp?: string): void {
    const previous = runtime.status;
    const next: KeeperStatus = {
      state,
      message,
      since: previous.state === state ? previous.since : this.now(),
      ...(otherApp ? { otherApp } : {}),
      ...(runtime.ownSession ? { sessionId: runtime.ownSession } : {}),
    };
    runtime.status = next;
    if (previous.state !== state || previous.message !== message || previous.sessionId !== next.sessionId) {
      for (const listener of this.listeners) {
        try {
          listener(runtime.target.id, next);
        } catch {
          // A listener must never stop the keeper.
        }
      }
    }
  }

  /** For tests: the runtime record of a screen. */
  runtimeFor(id: string): Runtime | undefined {
    return this.hubs.get(id);
  }
}
