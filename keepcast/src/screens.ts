// The heart of KeepCast: joins keepcast.yaml, discovered devices, Home
// Assistant and the keeper into one live picture of every screen, and feeds
// each connected dashboard exactly the data it shows.
import { EventEmitter } from 'node:events';
import type { CastDevice, Discovery } from './cast/discovery.ts';
import type { Keeper, KeeperStatus } from './cast/keeper.ts';
import type { Hass, HassState } from './ha/client.ts';
import { autoLayout, roomForCastDevice, type RoomFacts } from './layout/auto.ts';
import { allMatch, clockIn, conditionEntities, effectiveRules, evaluate, type Effects } from './layout/rules.ts';
import { DEFAULT_SIZES, widgetEntities, type Config, type Layout, type Screen, type Widget } from './layout/schema.ts';
import type { ConfigStore, StateStore } from './layout/store.ts';
import { compact, type CompactState } from './server/compact.ts';
import { Extras, extraKeyFor } from './extras.ts';

export type Settings = Required<Pick<Screen, 'idle_return' | 'clock'>> & {
  language: string;
  timeZone: string;
  theme: 'dark' | 'light' | 'auto';
};

export type Resolved = {
  id: string;
  name: string;
  screen: Screen;
  settings: Settings;
  layout: Layout;
  layoutName: string;
  layoutWarning?: string;
  room: RoomFacts;
  /** Entities the dashboard shows; also what it may control. */
  entities: Set<string>;
  /** Entities that rules and page conditions read. */
  watched: Set<string>;
  host?: string;
  device?: CastDevice;
  virtual?: boolean;
};

export type ScreenClient = {
  send(event: string, data: unknown): void;
  close(): void;
};

export type Ping = { page?: string; width?: number; height?: number; fps?: number; agent?: string; at: number };

export type Command =
  | { action: 'page'; page: string }
  | { action: 'reload' }
  | { action: 'message'; text: string; seconds?: number }
  | { action: 'camera'; entity: string; seconds?: number }
  | { action: 'brightness'; value: number | null };

type Live = {
  clients: Set<ScreenClient>;
  ping?: Ping;
  effects?: Effects;
  visible?: string[];
  manualBrightness?: number;
  /** Entities a command (camera pop-up) temporarily allowed. */
  extra: Set<string>;
};

export type ScreensOptions = {
  store: ConfigStore;
  state: StateStore;
  hass: Hass;
  discovery?: Discovery;
  keeper?: Keeper;
  autoAdopt: boolean;
  /** The URL a screen at `host` should load for `path`. */
  urlFor(host: string, path: string): Promise<string>;
  log(level: 'info' | 'warn' | 'debug', message: string): void;
};

const ALIVE_MS = 35_000;

export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return /^[a-z0-9]/.test(slug) ? slug : `screen_${slug}`.slice(0, 40);
}

/** Fills in sizes and defaults so the browser can render without guessing. */
export function normalizeLayout(layout: Layout, states: HassState[]): Layout {
  const firstWeather = states.find((s) => s.entity_id.startsWith('weather.'))?.entity_id;
  return {
    pages: layout.pages.map((page) => ({
      ...page,
      grid: page.grid ?? '4x3',
      widgets: page.widgets.map((widget): Widget => {
        const sized = { ...widget, size: widget.size ?? DEFAULT_SIZES[widget.type] } as Widget;
        if (sized.type === 'weather' && !sized.entity && firstWeather) return { ...sized, entity: firstWeather };
        if (sized.type === 'people' && !sized.entities) {
          return { ...sized, entities: states.filter((s) => s.entity_id.startsWith('person.')).map((s) => s.entity_id) };
        }
        return sized;
      }),
    })),
  };
}

export class Screens extends EventEmitter<{ changed: [] }> {
  private readonly options: ScreensOptions;
  private readonly resolvedById = new Map<string, Resolved>();
  private readonly live = new Map<string, Live>();
  private readonly extras: Extras;
  private ruleTimer: ReturnType<typeof setInterval> | undefined;
  private syncTimer: ReturnType<typeof setTimeout> | undefined;
  private virtualScreens = new Map<string, { layout?: Layout; base: string }>();
  /** Cameras whose snapshot failed recently; automatic layouts leave them out. */
  private readonly brokenCameras = new Map<string, number>();

  constructor(options: ScreensOptions) {
    super();
    this.options = options;
    this.extras = new Extras(options.hass, (message) => options.log('warn', message));
    this.extras.onChange((key, value) => {
      for (const [id, resolved] of this.resolvedById) {
        if (this.extraKeys(resolved).has(key)) this.broadcast(id, 'extra', { key, value });
      }
    });
  }

  start(): void {
    const { store, hass, discovery } = this.options;
    store.on('change', () => this.scheduleSync());
    hass.on('connected', () => this.scheduleSync());
    hass.on('registries', () => this.scheduleSync());
    hass.on('state', (state) => this.onState(state));
    discovery?.on('device', (device) => this.onDevice(device));
    this.options.keeper?.onChange((id, status) => {
      this.options.state.setSession(id, status.sessionId);
      this.emit('changed');
    });
    this.ruleTimer = setInterval(() => this.evaluateAll(), 15_000);
    this.ruleTimer.unref?.();
    this.sync();
  }

  stop(): void {
    if (this.ruleTimer) clearInterval(this.ruleTimer);
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.extras.stop();
    for (const live of this.live.values()) for (const client of live.clients) client.close();
  }

  list(): Resolved[] {
    return [...this.resolvedById.values()].filter((r) => !r.virtual);
  }

  get(id: string): Resolved | undefined {
    return this.resolvedById.get(id);
  }

  keeperStatus(id: string): KeeperStatus | undefined {
    return this.options.keeper?.status(id);
  }

  ping(id: string): Ping | undefined {
    return this.live.get(id)?.ping;
  }

  effects(id: string): Effects | undefined {
    return this.live.get(id)?.effects;
  }

  manualBrightness(id: string): number | undefined {
    return this.live.get(id)?.manualBrightness;
  }

  isAlive(id: string): boolean {
    const ping = this.live.get(id)?.ping;
    return ping !== undefined && Date.now() - ping.at < ALIVE_MS;
  }

  /** Devices found on the network that are not configured yet. */
  unadopted(): CastDevice[] {
    const known = new Set(Object.values(this.options.store.config.screens ?? {}).map((s) => s.cast_id));
    return (this.options.discovery?.list() ?? []).filter((d) => !known.has(d.castId) && d.hasDisplay);
  }

  /** Adds a discovered device to keepcast.yaml. */
  adopt(device: CastDevice, enabled = true): string {
    const screens = this.options.store.config.screens ?? {};
    let id = slugify(device.name);
    for (let n = 2; screens[id] && screens[id]?.cast_id !== device.castId; n += 1) id = `${slugify(device.name)}_${n}`;
    this.options.store.updateScreen(id, { name: device.name, cast_id: device.castId, enabled });
    this.options.log('info', `Added screen "${device.name}" (${device.model}) as ${id}.`);
    return id;
  }

  /** A preview screen for the panel; `layout` previews an unsaved draft. */
  setVirtual(id: string, base: string, layout?: Layout): void {
    this.virtualScreens.set(id, { base, ...(layout ? { layout } : {}) });
    this.sync();
    this.broadcast(id, 'layout', {});
  }

  /** Called when a camera gives no picture; rebuilds automatic layouts once. */
  cameraFailed(entityId: string): void {
    const known = this.brokenCameras.has(entityId);
    this.brokenCameras.set(entityId, Date.now());
    if (known) return;
    this.options.log('info', `${entityId} gives no picture; automatic layouts leave it out for now.`);
    if ([...this.resolvedById.values()].some((r) => r.layoutName === 'auto' && r.entities.has(entityId))) this.scheduleSync();
  }

  cameraWorked(entityId: string): void {
    if (this.brokenCameras.delete(entityId)) this.scheduleSync();
  }

  skippedCameras(): Set<string> {
    return this.skipped();
  }

  private skipped(): Set<string> {
    const now = Date.now();
    for (const [id, at] of this.brokenCameras) if (now - at > 30 * 60_000) this.brokenCameras.delete(id);
    return new Set(this.brokenCameras.keys());
  }

  attach(id: string, client: ScreenClient): () => void {
    const live = this.liveFor(id);
    live.clients.add(client);
    return () => live.clients.delete(client);
  }

  recordPing(id: string, ping: Ping): void {
    const live = this.liveFor(id);
    const wasAlive = this.isAlive(id);
    live.ping = ping;
    if (!wasAlive) this.emit('changed');
  }

  bootstrap(id: string): Record<string, unknown> | undefined {
    const resolved = this.resolvedById.get(id);
    if (!resolved) return undefined;
    const live = this.liveFor(id);
    const states: Record<string, CompactState> = {};
    for (const entityId of [...resolved.entities, ...live.extra, 'sun.sun']) {
      const state = this.options.hass.state(entityId);
      if (state) states[entityId] = compact(state);
    }
    const extras: Record<string, unknown> = {};
    for (const key of this.extraKeys(resolved)) {
      const value = this.extras.value(key);
      if (value !== undefined) extras[key] = value;
    }
    const templateKeys: Record<string, string> = {};
    for (const page of resolved.layout.pages) {
      for (const widget of page.widgets) {
        if (widget.type === 'text') templateKeys[widget.template] = extraKeyFor(widget) ?? '';
      }
    }
    return {
      screen: { id, name: resolved.name },
      templateKeys,
      settings: resolved.settings,
      layout: resolved.layout,
      states,
      extras,
      effects: this.currentEffects(id),
      visible: live.visible ?? resolved.layout.pages.map((p) => p.id),
      connected: this.options.hass.connected,
    };
  }

  allowedEntities(id: string): Set<string> {
    const resolved = this.resolvedById.get(id);
    const live = this.live.get(id);
    return new Set([...(resolved?.entities ?? []), ...(live?.extra ?? [])]);
  }

  command(target: string, command: Command): string[] {
    const ids = target === 'all' ? this.list().map((r) => r.id) : [target];
    const done: string[] = [];
    for (const id of ids) {
      if (!this.resolvedById.has(id)) continue;
      const live = this.liveFor(id);
      if (command.action === 'brightness') {
        if (command.value === null) delete live.manualBrightness;
        else live.manualBrightness = Math.max(0, Math.min(100, Math.round(command.value)));
        this.evaluate(id, true);
        this.emit('changed');
      } else {
        if (command.action === 'camera') {
          // Only cameras may be let onto a screen temporarily.
          if (!command.entity.startsWith('camera.')) continue;
          live.extra.add(command.entity);
          const state = this.options.hass.state(command.entity);
          if (state) this.broadcast(id, 'state', { id: command.entity, state: compact(state) });
          const seconds = command.seconds ?? 30;
          setTimeout(() => live.extra.delete(command.entity), (seconds + 60) * 1000).unref?.();
        }
        this.broadcast(id, 'command', command);
      }
      done.push(id);
    }
    return done;
  }

  private liveFor(id: string): Live {
    let live = this.live.get(id);
    if (!live) {
      live = { clients: new Set(), extra: new Set() };
      this.live.set(id, live);
    }
    return live;
  }

  private broadcast(id: string, event: string, data: unknown): void {
    const live = this.live.get(id);
    if (!live) return;
    for (const client of live.clients) client.send(event, data);
  }

  private scheduleSync(): void {
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => this.sync(), 150);
  }

  private onDevice(device: CastDevice): void {
    const screens = this.options.store.config.screens ?? {};
    const known = Object.values(screens).some((screen) => screen.cast_id === device.castId);
    if (!known && device.isHub && this.options.autoAdopt) this.adopt(device);
    else this.scheduleSync();
  }

  private onState(state: HassState): void {
    const compacted = compact(state);
    let rulesTouched = false;
    for (const [id, resolved] of this.resolvedById) {
      const live = this.live.get(id);
      if (resolved.entities.has(state.entity_id) || live?.extra.has(state.entity_id) || state.entity_id === 'sun.sun') {
        this.broadcast(id, 'state', { id: state.entity_id, state: compacted });
      }
      if (resolved.watched.has(state.entity_id)) rulesTouched = true;
    }
    if (rulesTouched) this.evaluateAll();
  }

  /** Rebuilds every screen from config, discovery and Home Assistant. */
  sync(): void {
    const { store, hass, discovery, keeper, state } = this.options;
    const config: Config = store.config;
    const states = hass.states();
    const registries = hass.registries;
    const before = new Map(this.resolvedById);
    this.resolvedById.clear();

    const entries: [string, Screen, boolean, string | undefined][] = Object.entries(config.screens ?? {}).map(
      ([id, screen]) => [id, screen, false, undefined],
    );
    for (const [id, virtual] of this.virtualScreens) {
      const base = config.screens?.[virtual.base];
      entries.push([id, { ...(base ?? {}), enabled: false }, true, virtual.base]);
    }

    for (const [id, screen, isVirtual, baseId] of entries) {
      const merged: Screen = { ...(config.defaults ?? {}), ...screen };
      const device = screen.cast_id ? discovery?.get(screen.cast_id) : undefined;
      const room = roomForCastDevice(screen.cast_id, device?.name ?? screen.name, registries);
      if (screen.area) {
        room.areaId = screen.area;
        const areaName = registries.areas.find((a) => a.area_id === screen.area)?.name;
        if (areaName) room.areaName = areaName;
      }
      let layoutName = merged.layout ?? 'auto';
      let layout: Layout | undefined;
      let layoutWarning: string | undefined;
      const virtualLayout = isVirtual ? this.virtualScreens.get(id)?.layout : undefined;
      if (virtualLayout) {
        layout = virtualLayout;
        layoutName = 'draft';
      } else if (layoutName !== 'auto') {
        layout = config.layouts?.[layoutName];
        if (!layout) layoutWarning = `Layout "${layoutName}" does not exist; using the automatic layout.`;
      }
      layout ??= autoLayout(room, states, registries, this.skipped());
      const normalized = normalizeLayout(layout, states);

      const entities = new Set<string>();
      for (const page of normalized.pages) for (const widget of page.widgets) for (const e of widgetEntities(widget)) entities.add(e);
      const watched = new Set<string>(['sun.sun']);
      for (const rule of effectiveRules(merged)) for (const e of conditionEntities(rule.when)) watched.add(e);
      for (const page of normalized.pages) for (const e of conditionEntities(page.visible_when)) watched.add(e);

      const host = screen.host ?? device?.host;
      const resolved: Resolved = {
        id,
        name: screen.name ?? device?.name ?? id,
        screen: merged,
        settings: {
          idle_return: merged.idle_return ?? 60,
          clock: merged.clock ?? (hass.config?.unit_system?.temperature === '°F' ? '12h' : '24h'),
          language: merged.language ?? hass.config?.language ?? 'en',
          timeZone: hass.config?.time_zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
          theme: merged.theme ?? 'dark',
        },
        layout: normalized,
        layoutName,
        ...(layoutWarning ? { layoutWarning } : {}),
        room,
        entities,
        watched,
        ...(host ? { host } : {}),
        ...(device ? { device } : {}),
        ...(isVirtual ? { virtual: true } : {}),
      };
      this.resolvedById.set(id, resolved);
      void baseId;

      if (!isVirtual && keeper) {
        if (host) {
          const enabled = merged.enabled !== false;
          const mode = merged.mode ?? 'dashboard';
          void this.options
            .urlFor(host, `/s/${state.tokenFor(id)}/`)
            .then((url) => {
              const known = state.session(id);
              keeper.upsert({
                id,
                host,
                enabled,
                mode,
                url: mode === 'url' && merged.url ? merged.url : url,
                ...(merged.reload_minutes ? { reloadMinutes: merged.reload_minutes } : {}),
                ...(known ? { knownSession: known } : {}),
              });
            })
            .catch((error: Error) => this.options.log('warn', `${id}: ${error.message}`));
        }
      }

      const previous = before.get(id);
      if (previous && JSON.stringify(previous.layout) !== JSON.stringify(normalized)) {
        this.broadcast(id, 'layout', {});
      } else if (previous && JSON.stringify(previous.settings) !== JSON.stringify(resolved.settings)) {
        this.broadcast(id, 'layout', {});
      }
    }
    if (store.errors.length === 0) state.prune(new Set(Object.keys(config.screens ?? {})));
    if (keeper) for (const id of keeper.ids()) if (!this.resolvedById.has(id) || this.resolvedById.get(id)?.virtual) keeper.remove(id);

    this.extras.sync([...this.resolvedById.values()].flatMap((r) => r.layout.pages.flatMap((p) => p.widgets)));
    this.evaluateAll();
    this.emit('changed');
  }

  private extraKeys(resolved: Resolved): Set<string> {
    const keys = new Set<string>();
    for (const page of resolved.layout.pages) {
      for (const widget of page.widgets) {
        const key = extraKeyFor(widget);
        if (key) keys.add(key);
      }
    }
    return keys;
  }

  private currentEffects(id: string): Effects {
    const effects = this.live.get(id)?.effects ?? this.compute(id);
    const manual = this.live.get(id)?.manualBrightness;
    return manual === undefined ? effects : { ...effects, brightness: manual };
  }

  private compute(id: string): Effects {
    const resolved = this.resolvedById.get(id);
    const { hass } = this.options;
    const clock = clockIn(resolved?.settings.timeZone ?? 'UTC');
    return evaluate(resolved?.screen ?? {}, (e) => hass.state(e), clock);
  }

  private evaluateAll(): void {
    for (const id of this.resolvedById.keys()) this.evaluate(id);
  }

  private evaluate(id: string, force = false): void {
    const resolved = this.resolvedById.get(id);
    if (!resolved) return;
    const live = this.liveFor(id);
    const { hass } = this.options;
    const clock = clockIn(resolved.settings.timeZone);
    const next = this.compute(id);
    const previous = live.effects;
    live.effects = next;
    const rules = effectiveRules(resolved.screen);
    if (previous) {
      for (const index of next.active) {
        if (previous.active.includes(index)) continue;
        const page = rules[index]?.then.page;
        if (page) this.broadcast(id, 'command', { action: 'page', page });
      }
    }
    const shown = this.currentEffects(id);
    const changed =
      !previous ||
      previous.brightness !== next.brightness ||
      previous.screensaver !== next.screensaver ||
      previous.theme !== next.theme;
    if (changed || force) this.broadcast(id, 'effects', shown);

    const visible = resolved.layout.pages
      .filter((page) => allMatch(page.visible_when, (e) => hass.state(e), clock))
      .map((page) => page.id);
    if (JSON.stringify(visible) !== JSON.stringify(live.visible)) {
      live.visible = visible;
      this.broadcast(id, 'pages', visible);
    }
  }
}
