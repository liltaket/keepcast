// A small Home Assistant WebSocket client: auth, reconnect, a live state
// cache, service calls and registry reads. Runs on Node's built-in WebSocket.
import { EventEmitter } from 'node:events';

export type HassState = {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
  last_changed: string;
  last_updated: string;
};

export type HassConfig = {
  location_name: string;
  time_zone: string;
  language: string;
  unit_system: Record<string, string>;
  country?: string | null;
  version: string;
};

export type AreaEntry = { area_id: string; name: string; floor_id?: string | null };
export type DeviceEntry = {
  id: string;
  name: string | null;
  name_by_user: string | null;
  area_id: string | null;
  identifiers: [string, string][];
  model: string | null;
  manufacturer: string | null;
  disabled_by: string | null;
};
export type EntityEntry = {
  entity_id: string;
  device_id: string | null;
  area_id: string | null;
  platform: string;
  hidden_by: string | null;
  disabled_by: string | null;
  entity_category: string | null;
  name: string | null;
  original_name?: string | null;
};

export type Registries = { areas: AreaEntry[]; devices: DeviceEntry[]; entities: EntityEntry[] };

export type HassConnection = {
  /** WebSocket URL, e.g. ws://supervisor/core/websocket. */
  wsUrl: string;
  /** REST base, e.g. http://supervisor/core (no trailing /api). */
  httpUrl: string;
  token: string;
};

type Pending = { resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> };
type Subscription = { message: Record<string, unknown>; handler(event: unknown): void; id?: number };

export class HassError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'HassError';
  }
}

export type HassEvents = {
  connected: [];
  disconnected: [];
  state: [HassState, HassState | undefined];
  registries: [];
};

/** What the rest of KeepCast needs from Home Assistant; a demo fake implements it too. */
export type Hass = EventEmitter<HassEvents> & {
  readonly connected: boolean;
  readonly config: HassConfig | undefined;
  readonly registries: Registries;
  states(): HassState[];
  state(entityId: string): HassState | undefined;
  callService(domain: string, service: string, data: Record<string, unknown>, returnResponse?: boolean): Promise<unknown>;
  subscribeEvents(eventType: string, handler: (data: Record<string, unknown>) => void): void;
  renderTemplate(template: string, handler: (result: string) => void): () => void;
  fetchImage(pathOrUrl: string): Promise<{ type: string; body: Buffer } | undefined>;
  start(): void;
  stop(): void;
};

export class HassClient extends EventEmitter<HassEvents> implements Hass {
  private readonly conn: HassConnection;
  private readonly log: (level: 'info' | 'warn' | 'debug', message: string) => void;
  private socket: WebSocket | undefined;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly subscriptions: Subscription[] = [];
  private readonly cache = new Map<string, HassState>();
  private retryMs = 1_000;
  private stopped = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private registryTimer: ReturnType<typeof setTimeout> | undefined;
  private _connected = false;
  private _config: HassConfig | undefined;
  private _registries: Registries = { areas: [], devices: [], entities: [] };

  constructor(conn: HassConnection, log?: HassClient['log']) {
    super();
    this.conn = conn;
    this.log = log ?? (() => undefined);
  }

  get connected(): boolean {
    return this._connected;
  }

  get config(): HassConfig | undefined {
    return this._config;
  }

  get registries(): Registries {
    return this._registries;
  }

  states(): HassState[] {
    return [...this.cache.values()];
  }

  state(entityId: string): HassState | undefined {
    return this.cache.get(entityId);
  }

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.registryTimer) clearTimeout(this.registryTimer);
    this.socket?.close();
  }

  async callService(
    domain: string,
    service: string,
    data: Record<string, unknown>,
    returnResponse = false,
  ): Promise<unknown> {
    const { entity_id: entityId, ...serviceData } = data;
    const result = (await this.command({
      type: 'call_service',
      domain,
      service,
      service_data: serviceData,
      ...(entityId === undefined ? {} : { target: { entity_id: entityId } }),
      ...(returnResponse ? { return_response: true } : {}),
    })) as { response?: unknown } | null;
    return result?.response;
  }

  subscribeEvents(eventType: string, handler: (data: Record<string, unknown>) => void): void {
    this.addSubscription({ type: 'subscribe_events', event_type: eventType }, (event) => {
      const data = (event as { data?: Record<string, unknown> }).data ?? {};
      handler(data);
    });
  }

  renderTemplate(template: string, handler: (result: string) => void): () => void {
    const subscription = this.addSubscription({ type: 'render_template', template, report_errors: true }, (event) => {
      const value = event as { result?: unknown; error?: string };
      if (value.error) handler(`⚠ ${value.error}`);
      else handler(typeof value.result === 'string' ? value.result : JSON.stringify(value.result));
    });
    return () => {
      const index = this.subscriptions.indexOf(subscription);
      if (index >= 0) this.subscriptions.splice(index, 1);
      if (subscription.id !== undefined && this._connected) {
        void this.command({ type: 'unsubscribe_events', subscription: subscription.id }).catch(() => undefined);
      }
    };
  }

  async fetchImage(pathOrUrl: string): Promise<{ type: string; body: Buffer } | undefined> {
    const absolute = /^https?:\/\//i.test(pathOrUrl);
    const url = absolute ? pathOrUrl : `${this.conn.httpUrl}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
    const response = await fetch(url, {
      headers: absolute ? {} : { authorization: `Bearer ${this.conn.token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return undefined;
    const type = response.headers.get('content-type') ?? 'application/octet-stream';
    if (!type.startsWith('image/')) return undefined;
    const body = Buffer.from(await response.arrayBuffer());
    if (body.length > 8 * 1024 * 1024) return undefined;
    return { type, body };
  }

  /** Sends one command and resolves with its result. */
  command(message: Record<string, unknown>, timeoutMs = 15_000): Promise<unknown> {
    const socket = this.socket;
    if (!socket || !this._connected) return Promise.reject(new HassError('not_connected', 'Not connected'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new HassError('timeout', `${String(message.type)} timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ ...message, id }));
    });
  }

  private addSubscription(message: Record<string, unknown>, handler: (event: unknown) => void): Subscription {
    const subscription: Subscription = { message, handler };
    this.subscriptions.push(subscription);
    if (this._connected) void this.activate(subscription);
    return subscription;
  }

  private async activate(subscription: Subscription): Promise<void> {
    const socket = this.socket;
    if (!socket) return;
    const id = this.nextId++;
    subscription.id = id;
    socket.send(JSON.stringify({ ...subscription.message, id }));
  }

  private connect(): void {
    if (this.stopped) return;
    let socket: WebSocket;
    try {
      socket = new WebSocket(this.conn.wsUrl);
    } catch (error) {
      this.log('warn', `Home Assistant connection failed: ${(error as Error).message}`);
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    socket.addEventListener('message', (event) => this.onMessage(socket, String(event.data)));
    socket.addEventListener('close', () => {
      if (this.socket !== socket) return;
      const wasConnected = this._connected;
      this._connected = false;
      for (const [, pending] of this.pending) {
        clearTimeout(pending.timer);
        pending.reject(new HassError('disconnected', 'Connection closed'));
      }
      this.pending.clear();
      for (const subscription of this.subscriptions) delete subscription.id;
      if (wasConnected) {
        this.log('warn', 'Lost the connection to Home Assistant; reconnecting.');
        this.emit('disconnected');
      }
      this.scheduleReconnect();
    });
    socket.addEventListener('error', () => undefined);
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), this.retryMs);
    this.retryMs = Math.min(30_000, this.retryMs * 2);
  }

  private onMessage(socket: WebSocket, raw: string): void {
    let messages: unknown;
    try {
      messages = JSON.parse(raw);
    } catch {
      return;
    }
    for (const message of Array.isArray(messages) ? messages : [messages]) {
      this.handle(socket, message as Record<string, unknown>);
    }
  }

  private handle(socket: WebSocket, message: Record<string, unknown>): void {
    switch (message.type) {
      case 'auth_required':
        socket.send(JSON.stringify({ type: 'auth', access_token: this.conn.token }));
        return;
      case 'auth_invalid':
        this.log('warn', `Home Assistant rejected the token: ${String(message.message ?? '')}`);
        socket.close();
        return;
      case 'auth_ok':
        void this.onAuthenticated();
        return;
      case 'result': {
        const id = Number(message.id);
        const pending = this.pending.get(id);
        if (!pending) {
          if (message.success === false) {
            const failed = this.subscriptions.find((s) => s.id === id);
            if (failed) this.log('warn', `Subscription ${String(failed.message.type)} failed`);
          }
          return;
        }
        this.pending.delete(id);
        clearTimeout(pending.timer);
        if (message.success) pending.resolve(message.result);
        else {
          const error = (message.error ?? {}) as { code?: string; message?: string };
          pending.reject(new HassError(error.code ?? 'error', error.message ?? 'Home Assistant error'));
        }
        return;
      }
      case 'event': {
        const id = Number(message.id);
        const subscription = this.subscriptions.find((s) => s.id === id);
        subscription?.handler(message.event);
        return;
      }
      default:
        return;
    }
  }

  private async onAuthenticated(): Promise<void> {
    this._connected = true;
    this.retryMs = 1_000;
    try {
      // Subscribe before the snapshot so no change falls between the two.
      const stateSub = this.ensureStateSubscription();
      await this.activate(stateSub);
      for (const subscription of this.subscriptions) {
        if (subscription !== stateSub) await this.activate(subscription);
      }
      const [config, states] = await Promise.all([this.command({ type: 'get_config' }), this.command({ type: 'get_states' })]);
      this._config = config as HassConfig;
      const fresh = new Map<string, HassState>();
      for (const state of states as HassState[]) fresh.set(state.entity_id, state);
      this.cache.clear();
      for (const [id, state] of fresh) this.cache.set(id, state);
      await this.loadRegistries();
      this.log('info', `Connected to Home Assistant ${this._config.version} (${this.cache.size} entities).`);
      this.emit('connected');
    } catch (error) {
      this.log('warn', `Home Assistant setup failed: ${(error as Error).message}`);
      this.socket?.close();
    }
  }

  private stateSubscription: Subscription | undefined;
  private ensureStateSubscription(): Subscription {
    if (this.stateSubscription) return this.stateSubscription;
    const subscription: Subscription = {
      message: { type: 'subscribe_events', event_type: 'state_changed' },
      handler: (event) => {
        const data = (event as { data?: { entity_id: string; new_state: HassState | null; old_state: HassState | null } })
          .data;
        if (!data) return;
        const previous = this.cache.get(data.entity_id);
        if (data.new_state) this.cache.set(data.entity_id, data.new_state);
        else this.cache.delete(data.entity_id);
        if (data.new_state) this.emit('state', data.new_state, previous);
      },
    };
    this.subscriptions.unshift(subscription);
    this.stateSubscription = subscription;
    const refresh = (): void => {
      if (this.registryTimer) clearTimeout(this.registryTimer);
      this.registryTimer = setTimeout(() => void this.loadRegistries().catch(() => undefined), 2_000);
    };
    for (const type of ['area_registry_updated', 'device_registry_updated', 'entity_registry_updated']) {
      this.subscriptions.push({ message: { type: 'subscribe_events', event_type: type }, handler: refresh });
    }
    return subscription;
  }

  private async loadRegistries(): Promise<void> {
    const [areas, devices, entities] = await Promise.all([
      this.command({ type: 'config/area_registry/list' }).catch(() => []),
      this.command({ type: 'config/device_registry/list' }).catch(() => []),
      this.command({ type: 'config/entity_registry/list' }).catch(() => []),
    ]);
    this._registries = {
      areas: areas as AreaEntry[],
      devices: devices as DeviceEntry[],
      entities: entities as EntityEntry[],
    };
    this.emit('registries');
  }
}
