// Optional Home Assistant entities over MQTT discovery, one device per screen:
//   switch  "Keep dashboard on"   (enabled in keepcast.yaml)
//   select  "Page"                (jump to a page)
//   number  "Brightness"          (manual dashboard brightness)
//   sensor  "Status"              (what the keeper is doing)
//   button  "Show dashboard now", "Reload dashboard"
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export type MqttSettings = { url: string; username?: string; password?: string };

export type MqttScreen = {
  id: string;
  name: string;
  model?: string;
  enabled: boolean;
  pages: { id: string; name: string }[];
  page?: string;
  brightness: number;
  status: string;
  statusMessage: string;
};

export type MqttHandlers = {
  setEnabled(id: string, enabled: boolean): void;
  setPage(id: string, page: string): void;
  setBrightness(id: string, value: number): void;
  recast(id: string): void;
  reload(id: string): void;
};

type MqttClient = {
  on(event: 'connect' | 'close', listener: () => void): void;
  on(event: 'message', listener: (topic: string, payload: Buffer) => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
  publish(topic: string, payload: string, options?: { retain?: boolean; qos?: 0 | 1 }): void;
  subscribe(topic: string | string[]): void;
  end(force?: boolean): void;
};

const BASE = 'keepcast';
const AVAILABILITY = `${BASE}/status`;

export class MqttBridge {
  private client: MqttClient | undefined;
  private readonly settings: MqttSettings;
  private readonly handlers: MqttHandlers;
  private readonly log: (level: 'info' | 'warn', message: string) => void;
  private readonly announced = new Map<string, string>();
  private readonly announcedFull = new Map<string, string>();
  private readonly lastState = new Map<string, string>();
  private connected = false;

  constructor(settings: MqttSettings, handlers: MqttHandlers, log: MqttBridge['log']) {
    this.settings = settings;
    this.handlers = handlers;
    this.log = log;
  }

  get isConnected(): boolean {
    return this.connected;
  }

  start(): void {
    const mqtt = require('mqtt') as { connect(url: string, options: object): MqttClient };
    this.client = mqtt.connect(this.settings.url, {
      ...(this.settings.username ? { username: this.settings.username } : {}),
      ...(this.settings.password ? { password: this.settings.password } : {}),
      clientId: `keepcast_${Math.random().toString(16).slice(2, 10)}`,
      will: { topic: AVAILABILITY, payload: 'offline', retain: true, qos: 1 },
      reconnectPeriod: 5_000,
    });
    this.client.on('connect', () => {
      this.connected = true;
      this.announcedFull.clear();
      this.lastState.clear();
      this.client?.publish(AVAILABILITY, 'online', { retain: true, qos: 1 });
      // Also read back our own retained discovery, so screens removed while
      // KeepCast was stopped are cleaned up too.
      this.client?.subscribe([`${BASE}/+/+/set`, 'homeassistant/status', 'homeassistant/+/+/+/config']);
      this.log('info', 'MQTT connected; screens appear as devices in Home Assistant.');
    });
    this.client.on('close', () => {
      this.connected = false;
    });
    this.client.on('error', (error) => this.log('warn', `MQTT: ${error.message}`));
    this.client.on('message', (topic, payload) => this.onMessage(topic, payload.toString('utf8')));
  }

  stop(): void {
    if (!this.client) return;
    this.client.publish(AVAILABILITY, 'offline', { retain: true, qos: 1 });
    this.client.end();
  }

  /** Publishes discovery (when it changed) and current state for screens. */
  update(screens: MqttScreen[]): void {
    if (!this.client || !this.connected) return;
    const present = new Set(screens.map((s) => s.id));
    for (const [id, config] of this.announced) {
      if (present.has(id)) continue;
      // The screen left keepcast.yaml: remove its entities from Home Assistant.
      for (const [component, object] of JSON.parse(config) as [string, string][]) {
        this.client.publish(`homeassistant/${component}/keepcast_${id}/${object}/config`, '', { retain: true });
      }
      for (const key of ['enabled', 'page', 'brightness', 'status']) this.client.publish(`${BASE}/${id}/${key}`, '', { retain: true });
      this.announced.delete(id);
    }
    for (const screen of screens) {
      const entries = this.discovery(screen);
      const config = JSON.stringify(entries.map(([component, object]) => [component, object]));
      const full = JSON.stringify(entries);
      if (this.announcedFull.get(screen.id) !== full) {
        this.announced.set(screen.id, config);
        this.announcedFull.set(screen.id, full);
        for (const [component, object, payload] of entries) {
          this.client.publish(`homeassistant/${component}/keepcast_${screen.id}/${object}/config`, JSON.stringify(payload), {
            retain: true,
          });
        }
      }
      const pageName = MqttBridge.pageOptions(screen.pages).find((p) => p.id === screen.page)?.label ?? '';
      this.publishState(screen.id, 'enabled', screen.enabled ? 'ON' : 'OFF');
      this.publishState(screen.id, 'page', pageName);
      this.publishState(screen.id, 'brightness', String(screen.brightness));
      this.publishState(screen.id, 'status', JSON.stringify({ state: screen.status, message: screen.statusMessage }));
    }
  }

  private publishState(id: string, key: string, value: string): void {
    const topic = `${BASE}/${id}/${key}`;
    if (this.lastState.get(topic) === value) return;
    this.lastState.set(topic, value);
    this.client?.publish(topic, value, { retain: true });
  }

  /** Page names as select options; duplicates get a number so each is unique. */
  static pageOptions(pages: { id: string; name: string }[]): { id: string; label: string }[] {
    const seen = new Map<string, number>();
    return pages.map((page) => {
      const count = (seen.get(page.name) ?? 0) + 1;
      seen.set(page.name, count);
      return { id: page.id, label: count === 1 ? page.name : `${page.name} ${count}` };
    });
  }

  private discovery(screen: MqttScreen): [string, string, Record<string, unknown>][] {
    const device = {
      identifiers: [`keepcast_${screen.id}`],
      name: screen.name,
      manufacturer: 'KeepCast',
      model: screen.model ?? 'Cast screen',
    };
    const common = (component: string, object: string, name: string): Record<string, unknown> => ({
      name,
      unique_id: `keepcast_${screen.id}_${object}`,
      default_entity_id: `${component}.keepcast_${screen.id}_${object}`,
      availability_topic: AVAILABILITY,
      device,
    });
    const root = `${BASE}/${screen.id}`;
    return [
      ['switch', 'enabled', { ...common('switch', 'enabled', 'Keep dashboard on'), state_topic: `${root}/enabled`, command_topic: `${root}/enabled/set`, icon: 'mdi:cast-connected' }],
      [
        'select',
        'page',
        {
          ...common('select', 'page', 'Page'),
          state_topic: `${root}/page`,
          command_topic: `${root}/page/set`,
          options: MqttBridge.pageOptions(screen.pages).map((p) => p.label),
          icon: 'mdi:book-open-page-variant',
        },
      ],
      [
        'number',
        'brightness',
        {
          ...common('number', 'brightness', 'Dashboard brightness'),
          state_topic: `${root}/brightness`,
          command_topic: `${root}/brightness/set`,
          min: 0,
          max: 100,
          step: 5,
          unit_of_measurement: '%',
          icon: 'mdi:brightness-6',
        },
      ],
      [
        'sensor',
        'status',
        {
          ...common('sensor', 'status', 'Status'),
          state_topic: `${root}/status`,
          value_template: '{{ value_json.state }}',
          json_attributes_topic: `${root}/status`,
          icon: 'mdi:monitor-dashboard',
        },
      ],
      ['button', 'recast', { ...common('button', 'recast', 'Show dashboard now'), command_topic: `${root}/recast/set`, icon: 'mdi:cast' }],
      ['button', 'reload', { ...common('button', 'reload', 'Reload dashboard'), command_topic: `${root}/reload/set`, icon: 'mdi:refresh' }],
    ];
  }

  private onMessage(topic: string, payload: string): void {
    const retained = /^homeassistant\/([a-z_]+)\/keepcast_([a-z0-9_]+)\/([a-z]+)\/config$/.exec(topic);
    if (retained) {
      const [, component, id, object] = retained as unknown as [string, string, string, string];
      if (payload && !this.announced.has(id)) this.announced.set(id, JSON.stringify([[component, object]]));
      else if (payload && !this.announcedFull.has(id)) {
        const list = JSON.parse(this.announced.get(id) ?? '[]') as [string, string][];
        if (!list.some(([c, o]) => c === component && o === object)) list.push([component, object]);
        this.announced.set(id, JSON.stringify(list));
      }
      return;
    }
    if (topic === 'homeassistant/status') {
      if (payload === 'online') {
        // Home Assistant restarted: announce everything again.
        this.announcedFull.clear();
        this.lastState.clear();
      }
      return;
    }
    const match = /^keepcast\/([a-z0-9_]+)\/([a-z]+)\/set$/.exec(topic);
    if (!match) return;
    const [, id, key] = match as unknown as [string, string, string];
    switch (key) {
      case 'enabled':
        this.handlers.setEnabled(id, payload === 'ON');
        break;
      case 'page':
        this.handlers.setPage(id, payload);
        break;
      case 'brightness': {
        const value = Number(payload);
        if (Number.isFinite(value)) this.handlers.setBrightness(id, value);
        break;
      }
      case 'recast':
        this.handlers.recast(id);
        break;
      case 'reload':
        this.handlers.reload(id);
        break;
      default:
        break;
    }
  }
}

/** Broker settings from the Supervisor's MQTT service, if one is installed. */
export async function supervisorMqtt(token: string): Promise<MqttSettings | undefined> {
  try {
    const response = await fetch('http://supervisor/services/mqtt', {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return undefined;
    const body = (await response.json()) as {
      data?: { host?: string; port?: number; username?: string; password?: string; ssl?: boolean };
    };
    const data = body.data;
    if (!data?.host) return undefined;
    return {
      url: `${data.ssl ? 'mqtts' : 'mqtt'}://${data.host}:${data.port ?? 1883}`,
      ...(data.username ? { username: data.username } : {}),
      ...(data.password ? { password: data.password } : {}),
    };
  } catch {
    return undefined;
  }
}
