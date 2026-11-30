// Talks Cast V2 directly to a receiver (Nest Hub, Chromecast) and drives the
// public DashCast receiver app, which can open any web page full screen.
//
// A successful send only proves that DashCast accepted the URL. Whether the
// page actually rendered is decided elsewhere: the KeepCast dashboard pings
// the server while it is on screen.
import { createRequire } from 'node:module';
import { randomInt } from 'node:crypto';

export const DASHCAST_APP_ID = '84912283';
export const DASHCAST_NAMESPACE = 'urn:x-cast:com.madmod.dashcast';
export const CAST_PORT = 8009;

const CONNECTION_NAMESPACE = 'urn:x-cast:com.google.cast.tp.connection';
const BACKDROP_APP_ID = 'E8C28D3C';
const DASHCAST_READY_STATUS = 'Application ready';
const POLL_MS = 250;
const NAVIGATION_SETTLE_MS = 1_800;

export type CastApplication = {
  appId: string;
  displayName?: string;
  isIdleScreen?: boolean;
  sessionId?: string;
  statusText?: string;
  transportId?: string;
};

export type ReceiverState = 'idle' | 'dashcast' | 'other_app';

export type ReceiverSnapshot = {
  host: string;
  state: ReceiverState;
  applications: CastApplication[];
  /** The DashCast session currently running, if any. */
  dashcastSessionId?: string;
};

export type CastFailure =
  | 'invalid_host'
  | 'invalid_url'
  | 'timeout'
  | 'socket_error'
  | 'receiver_status_error'
  | 'launch_error'
  | 'missing_session'
  | 'stop_error'
  | 'other_app_active'
  | 'channel_error'
  | 'closed';

export class CastError extends Error {
  readonly code: CastFailure;
  constructor(code: CastFailure) {
    super(code);
    this.code = code;
    this.name = 'CastError';
  }
}

export type SendResult = {
  host: string;
  sessionId: string;
  receiver: ReceiverSnapshot;
};

type Channel = { send(data: unknown): void; close(): void };
type RawClient = {
  createChannel(source: string, destination: string, namespace: string, encoding: 'JSON'): Channel;
};
type Receiver = {
  getStatus(callback: (error: Error | null, status: unknown) => void): void;
  launch(appId: string, callback: (error: Error | null, applications: unknown[]) => void): void;
  stop?(sessionId: string, callback: (error: Error | null, applications: unknown[]) => void): void;
};

/** The small part of castv2-client that KeepCast uses; injectable for tests. */
export type CastClient = {
  client: RawClient;
  receiver?: Receiver | null;
  connect(options: { host: string; port: number }, callback: () => void): void;
  on(event: 'error', listener: (error: Error) => void): unknown;
  removeListener(event: 'error', listener: (error: Error) => void): unknown;
  close(): void;
};

export type CastClientFactory = () => CastClient;

const require = createRequire(import.meta.url);

function defaultFactory(): CastClient {
  const castv2 = require('castv2-client') as { Client: new () => CastClient };
  return new castv2.Client();
}

export type SendOptions = {
  /** Stop a running DashCast session first, so the page loads fresh. */
  restart?: boolean;
  /** Stop whatever else is on screen first. Only for explicit user requests. */
  interrupt?: boolean;
};

export class DashCast {
  private readonly factory: CastClientFactory;
  private readonly timeoutMs: number;
  private closed = false;
  private readonly active = new Set<CastClient>();

  constructor(options: { factory?: CastClientFactory; timeoutMs?: number } = {}) {
    this.factory = options.factory ?? defaultFactory;
    this.timeoutMs = options.timeoutMs ?? 8_000;
  }

  /** Reads what the receiver is doing without changing anything. */
  async status(host: string): Promise<ReceiverSnapshot> {
    const target = parseHost(host);
    return this.withConnection(target, (receiver) => readStatus(target, receiver, this.timeoutMs));
  }

  /**
   * Opens `url` in DashCast. Refuses when another app (a video, music, a
   * photo frame someone cast) is on screen: KeepCast never interrupts people.
   */
  async send(host: string, url: string, options: SendOptions = {}): Promise<SendResult> {
    const target = parseHost(host);
    if (!isHttpUrl(url)) throw new CastError('invalid_url');
    return this.withConnection(
      target,
      async (receiver, client) => {
        let before = await readStatus(target, receiver, this.timeoutMs);
        if (before.state === 'other_app' && options.interrupt) {
          for (const app of visibleApps(before)) {
            if (app.sessionId && app.appId !== DASHCAST_APP_ID) {
              await this.stopSession(target, receiver, app.sessionId, true);
            }
          }
          before = await readStatus(target, receiver, this.timeoutMs);
        }
        if (before.state === 'other_app') throw new CastError('other_app_active');

        let session = before.state === 'dashcast' ? findDashCast(before) : undefined;
        if (session && options.restart) {
          if (!session.sessionId || !receiver.stop) throw new CastError('stop_error');
          await this.stopSession(target, receiver, session.sessionId);
          session = undefined;
        }
        if (!session) {
          const launched = await timeout(
            new Promise<unknown[]>((resolve, reject) => {
              receiver.launch(DASHCAST_APP_ID, (error, applications) =>
                error ? reject(new CastError('launch_error')) : resolve(applications),
              );
            }),
            this.timeoutMs,
          );
          session = parseApplications(launched).find((app) => app.appId === DASHCAST_APP_ID);
        }
        if (!session?.transportId || !session.sessionId) throw new CastError('missing_session');

        const ready = await this.waitForReady(target, receiver, session.transportId);
        const sender = 'sender-0';
        let connection: Channel | undefined;
        let dashcast: Channel | undefined;
        try {
          connection = client.client.createChannel(sender, session.transportId, CONNECTION_NAMESPACE, 'JSON');
          // The same CONNECT that pychromecast sends; DashCast is known to
          // accept it on every Hub firmware seen so far.
          connection.send({
            type: 'CONNECT',
            origin: {},
            userAgent: 'PyChromecast',
            senderInfo: {
              sdkType: 2,
              version: '15.605.1.3',
              browserVersion: '44.0.2403.30',
              platform: 4,
              systemVersion: 'Macintosh; Intel Mac OS X10_10_3',
              connectionType: 1,
            },
          });
          dashcast = client.client.createChannel(sender, session.transportId, DASHCAST_NAMESPACE, 'JSON');
          // force: DashCast navigates the whole receiver to the page instead of
          // an iframe, so pages that forbid framing still load.
          dashcast.send({
            url,
            force: true,
            reload: false,
            reload_time: 0,
            requestId: randomInt(2, 1_000_000),
            sessionId: session.sessionId,
          });
          // DashCast navigates about a second later; closing the socket before
          // that can drop the command on slower receivers.
          await delay(NAVIGATION_SETTLE_MS);
        } catch (error) {
          if (error instanceof CastError) throw error;
          throw new CastError('channel_error');
        } finally {
          safeClose(dashcast);
          safeClose(connection);
        }
        return { host: target, sessionId: session.sessionId, receiver: ready };
      },
      this.timeoutMs * 6,
    );
  }

  /** Stops a DashCast session so the Hub returns to its ambient screen. */
  async stop(host: string, sessionId: string): Promise<void> {
    const target = parseHost(host);
    await this.withConnection(target, async (receiver) => {
      const current = await readStatus(target, receiver, this.timeoutMs);
      if (current.dashcastSessionId !== sessionId) return;
      await this.stopSession(target, receiver, sessionId);
    });
  }

  close(): void {
    this.closed = true;
    for (const client of this.active) safeClose(client);
    this.active.clear();
  }

  private async stopSession(host: string, receiver: Receiver, sessionId: string, anyApp = false): Promise<void> {
    const stop = receiver.stop;
    if (!stop) throw new CastError('stop_error');
    await timeout(
      new Promise<void>((resolve, reject) => {
        stop.call(receiver, sessionId, (error) => (error ? reject(new CastError('stop_error')) : resolve()));
      }),
      this.timeoutMs,
    );
    const deadline = Date.now() + this.timeoutMs;
    while (Date.now() < deadline) {
      const now = await readStatus(host, receiver, this.timeoutMs);
      const stillThere = now.applications.some((app) => app.sessionId === sessionId);
      if (!stillThere) return;
      if (!anyApp && now.state === 'other_app') throw new CastError('other_app_active');
      await delay(POLL_MS);
    }
    throw new CastError('timeout');
  }

  private async waitForReady(host: string, receiver: Receiver, transportId: string): Promise<ReceiverSnapshot> {
    const deadline = Date.now() + this.timeoutMs;
    while (Date.now() < deadline) {
      const now = await readStatus(host, receiver, this.timeoutMs);
      if (now.state === 'other_app') throw new CastError('other_app_active');
      const app = now.applications.find((a) => a.appId === DASHCAST_APP_ID && a.transportId === transportId);
      if (app?.statusText === DASHCAST_READY_STATUS) return now;
      await delay(POLL_MS);
    }
    throw new CastError('timeout');
  }

  private async withConnection<T>(
    host: string,
    operation: (receiver: Receiver, client: CastClient) => Promise<T>,
    operationTimeoutMs = this.timeoutMs * 2,
  ): Promise<T> {
    if (this.closed) throw new CastError('closed');
    let client: CastClient;
    try {
      client = this.factory();
    } catch {
      throw new CastError('socket_error');
    }
    this.active.add(client);
    let onError: (() => void) | undefined;
    const socketFailure = new Promise<never>((_resolve, reject) => {
      onError = () => reject(new CastError('socket_error'));
    });
    socketFailure.catch(() => undefined);
    const errorListener = (): void => onError?.();
    client.on('error', errorListener);
    try {
      await Promise.race([
        timeout(
          new Promise<void>((resolve, reject) => {
            try {
              client.connect({ host, port: CAST_PORT }, resolve);
            } catch {
              reject(new CastError('socket_error'));
            }
          }),
          this.timeoutMs,
        ),
        socketFailure,
      ]);
      const receiver = client.receiver;
      if (!receiver) throw new CastError('receiver_status_error');
      return await Promise.race([timeout(operation(receiver, client), operationTimeoutMs), socketFailure]);
    } catch (error) {
      if (error instanceof CastError) throw error;
      throw new CastError('receiver_status_error');
    } finally {
      client.removeListener('error', errorListener);
      // Late socket errors after close must not crash the process.
      client.on('error', () => undefined);
      this.active.delete(client);
      safeClose(client);
    }
  }
}

async function readStatus(host: string, receiver: Receiver, timeoutMs: number): Promise<ReceiverSnapshot> {
  const raw = await timeout(
    new Promise<unknown>((resolve, reject) => {
      receiver.getStatus((error, status) => (error ? reject(new CastError('receiver_status_error')) : resolve(status)));
    }),
    timeoutMs,
  );
  return summarize(host, raw);
}

/** Turns a raw RECEIVER_STATUS into what KeepCast cares about. */
export function summarize(host: string, raw: unknown): ReceiverSnapshot {
  if (!raw || typeof raw !== 'object') throw new CastError('receiver_status_error');
  const list = (raw as { applications?: unknown }).applications;
  const applications = list === undefined ? [] : parseApplications(list);
  const visible = visibleApps({ applications });
  const dashcast = visible.find((app) => app.appId === DASHCAST_APP_ID);
  const state: ReceiverState = dashcast ? 'dashcast' : visible.length > 0 ? 'other_app' : 'idle';
  return {
    host,
    state,
    applications,
    ...(dashcast?.sessionId ? { dashcastSessionId: dashcast.sessionId } : {}),
  };
}

/** Apps that occupy the screen; the ambient backdrop does not count. */
export function visibleApps(snapshot: { applications: CastApplication[] }): CastApplication[] {
  return snapshot.applications.filter((app) => !app.isIdleScreen && app.appId !== BACKDROP_APP_ID);
}

function parseApplications(value: unknown): CastApplication[] {
  if (!Array.isArray(value)) throw new CastError('receiver_status_error');
  return value.flatMap((item): CastApplication[] => {
    if (!item || typeof item !== 'object') return [];
    const app = item as Record<string, unknown>;
    if (typeof app.appId !== 'string') return [];
    const out: CastApplication = { appId: app.appId };
    if (typeof app.displayName === 'string') out.displayName = app.displayName;
    if (typeof app.isIdleScreen === 'boolean') out.isIdleScreen = app.isIdleScreen;
    if (typeof app.sessionId === 'string') out.sessionId = app.sessionId;
    if (typeof app.statusText === 'string') out.statusText = app.statusText;
    if (typeof app.transportId === 'string') out.transportId = app.transportId;
    return [out];
  });
}

function findDashCast(snapshot: ReceiverSnapshot): CastApplication | undefined {
  return snapshot.applications.find((app) => app.appId === DASHCAST_APP_ID && app.transportId);
}

function parseHost(value: string): string {
  const host = value.trim();
  if (!host || host.length > 253 || /[\s/\\]/.test(host)) throw new CastError('invalid_host');
  return host;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
  } catch {
    return false;
  }
}

function safeClose(target: { close(): void } | undefined): void {
  try {
    target?.close();
  } catch {
    // castv2-client throws when closing a socket that never connected.
  }
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function timeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new CastError('timeout')), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
