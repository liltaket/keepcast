// Startup options: the app's Configuration tab when running under the Home
// Assistant Supervisor, environment variables otherwise.
import { readFileSync } from 'node:fs';
import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';

export type LogLevel = 'debug' | 'info' | 'warn';

export type Options = {
  supervised: boolean;
  demo: boolean;
  logLevel: LogLevel;
  dataDir: string;
  configDir: string;
  port: number;
  panelPort: number;
  panelHost: string;
  publicUrl?: string;
  autoAdopt: boolean;
  graceSeconds: number;
  mqtt: 'auto' | 'off';
  mqttUrl?: string;
  mqttUser?: string;
  mqttPassword?: string;
  ha?: { wsUrl: string; httpUrl: string; token: string };
};

type AppOptions = {
  log_level?: LogLevel;
  dashboard_port?: number;
  public_url?: string;
  auto_add_hubs?: boolean;
  return_after_cast_seconds?: number;
  mqtt?: 'auto' | 'off';
};

export function loadOptions(env: NodeJS.ProcessEnv = process.env): Options {
  const supervisorToken = env.SUPERVISOR_TOKEN;
  if (supervisorToken) {
    let app: AppOptions = {};
    try {
      app = JSON.parse(readFileSync('/data/options.json', 'utf8')) as AppOptions;
    } catch {
      // Defaults below.
    }
    return {
      supervised: true,
      demo: false,
      logLevel: app.log_level ?? 'info',
      dataDir: '/data',
      configDir: '/config',
      port: app.dashboard_port ?? 8128,
      panelPort: Number(env.KEEPCAST_PANEL_PORT ?? 8129),
      panelHost: '0.0.0.0',
      ...(app.public_url ? { publicUrl: app.public_url.replace(/\/+$/, '') } : {}),
      autoAdopt: app.auto_add_hubs ?? true,
      graceSeconds: app.return_after_cast_seconds ?? 90,
      mqtt: app.mqtt ?? 'auto',
      ha: { wsUrl: 'ws://supervisor/core/websocket', httpUrl: 'http://supervisor/core', token: supervisorToken },
    };
  }
  const haUrl = env.KEEPCAST_HA_URL?.replace(/\/+$/, '');
  const token = env.KEEPCAST_HA_TOKEN;
  const demo = env.KEEPCAST_DEMO === '1';
  if (!demo && (!haUrl || !token)) {
    throw new Error(
      'Set KEEPCAST_HA_URL (e.g. http://homeassistant.local:8123) and KEEPCAST_HA_TOKEN (a long-lived access token), or KEEPCAST_DEMO=1.',
    );
  }
  const dataDir = env.KEEPCAST_DATA_DIR ?? './data';
  return {
    supervised: false,
    demo,
    logLevel: (env.KEEPCAST_LOG_LEVEL as LogLevel | undefined) ?? 'info',
    dataDir,
    configDir: env.KEEPCAST_CONFIG_DIR ?? dataDir,
    port: Number(env.KEEPCAST_PORT ?? 8128),
    panelPort: Number(env.KEEPCAST_PANEL_PORT ?? 8129),
    panelHost: env.KEEPCAST_PANEL_HOST ?? '127.0.0.1',
    ...(env.KEEPCAST_PUBLIC_URL ? { publicUrl: env.KEEPCAST_PUBLIC_URL.replace(/\/+$/, '') } : {}),
    autoAdopt: env.KEEPCAST_AUTO_ADD_HUBS !== 'false',
    graceSeconds: Number(env.KEEPCAST_RETURN_AFTER_CAST_SECONDS ?? 90),
    mqtt: env.KEEPCAST_MQTT_URL ? 'auto' : 'off',
    ...(env.KEEPCAST_MQTT_URL ? { mqttUrl: env.KEEPCAST_MQTT_URL } : {}),
    ...(env.KEEPCAST_MQTT_USER ? { mqttUser: env.KEEPCAST_MQTT_USER } : {}),
    ...(env.KEEPCAST_MQTT_PASSWORD ? { mqttPassword: env.KEEPCAST_MQTT_PASSWORD } : {}),
    ...(haUrl && token
      ? { ha: { wsUrl: `${haUrl.replace(/^http/, 'ws')}/api/websocket`, httpUrl: haUrl, token } }
      : {}),
  };
}

/** The local IP address this machine uses to reach `host` (no packet is sent). */
export function localAddressToward(host: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = createSocket(host.includes(':') ? 'udp6' : 'udp4');
    socket.on('error', (error) => {
      socket.close();
      reject(error);
    });
    socket.connect(8009, host, () => {
      try {
        const { address } = socket.address();
        socket.close();
        resolve(address);
      } catch (error) {
        socket.close();
        reject(error as Error);
      }
    });
  });
}

/** A LAN address to show in logs when no screen is known yet. */
export function firstLanAddress(): string | undefined {
  for (const list of Object.values(networkInterfaces())) {
    for (const entry of list ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) return entry.address;
    }
  }
  return undefined;
}
