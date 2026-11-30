// KeepCast: keeps a Home Assistant dashboard on every Nest Hub.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DashCast } from './cast/dashcast.ts';
import { Discovery } from './cast/discovery.ts';
import { Keeper } from './cast/keeper.ts';
import { HassClient, type Hass } from './ha/client.ts';
import { DEMO_CONFIG, DemoHass } from './ha/demo.ts';
import { MqttBridge, supervisorMqtt, type MqttSettings } from './ha/mqtt.ts';
import { ConfigStore, StateStore } from './layout/store.ts';
import { firstLanAddress, loadOptions, localAddressToward, type LogLevel } from './options.ts';
import { Screens, type Command } from './screens.ts';
import { DashboardApi } from './server/dashboard.ts';
import { HttpError, remoteAddress, sendJson, sendText } from './server/http.ts';
import { PanelApi } from './server/panel.ts';

const VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
const options = loadOptions();
const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30 };
function log(level: LogLevel, message: string): void {
  if (LEVELS[level] < LEVELS[options.logLevel]) return;
  const line = `${new Date().toISOString().slice(11, 19)} ${level.toUpperCase().padEnd(5)} ${message}`;
  if (level === 'warn') console.warn(line);
  else console.log(line);
}

log('info', `KeepCast ${VERSION} starting${options.demo ? ' in demo mode' : ''}.`);

mkdirSync(options.dataDir, { recursive: true });
if (options.demo && !existsSync(join(options.configDir, 'keepcast.yaml'))) {
  mkdirSync(options.configDir, { recursive: true });
  writeFileSync(join(options.configDir, 'keepcast.yaml'), DEMO_CONFIG);
}
const state = new StateStore(options.dataDir);
const store = new ConfigStore(options.configDir, log);
store.watch();

const hass: Hass = options.demo || !options.ha ? new DemoHass() : new HassClient(options.ha, log);

const discovery = options.demo ? undefined : new Discovery({ log: (m) => log('warn', m) });
const cast = new DashCast();
let screens: Screens;
const keeper = options.demo
  ? undefined
  : new Keeper({
      cast,
      isAlive: (id) => screens.isAlive(id),
      graceMs: options.graceSeconds * 1000,
      log,
    });

async function urlFor(host: string, path: string): Promise<string> {
  if (options.publicUrl) return `${options.publicUrl}${path}`;
  const address = await localAddressToward(host);
  return `http://${address.includes(':') ? `[${address}]` : address}:${options.port}${path}`;
}

screens = new Screens({ store, state, hass, ...(discovery ? { discovery } : {}), ...(keeper ? { keeper } : {}), autoAdopt: options.autoAdopt, urlFor, log });
const dashboard = new DashboardApi(screens, hass, log);

let mqtt: MqttBridge | undefined;
const panel = new PanelApi({
  store,
  screens,
  hass,
  ...(keeper ? { keeper } : {}),
  ...(discovery ? { discovery } : {}),
  dashboard,
  version: VERSION,
  mqttConnected: () => mqtt?.isConnected ?? false,
  dashboardUrl: async (id) => {
    const resolved = screens.get(id);
    const path = `/s/${state.tokenFor(id)}/`;
    if (options.publicUrl) return `${options.publicUrl}${path}`;
    const host = resolved?.host;
    if (host) return urlFor(host, path).catch(() => undefined);
    const lan = firstLanAddress();
    return lan ? `http://${lan}:${options.port}${path}` : undefined;
  },
});

function fail(res: ServerResponse, error: unknown): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (error instanceof HttpError) sendJson(res, error.status, { error: error.message });
  else {
    log('warn', `Request failed: ${(error as Error).stack ?? String(error)}`);
    sendJson(res, 500, { error: 'Internal error' });
  }
}

// The screens' server, on the LAN.
const dashboardServer = createServer((req: IncomingMessage, res: ServerResponse) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const match = /^\/s\/([A-Za-z0-9_-]{16,64})\/(.*)$/.exec(url.pathname);
  if (url.pathname === '/health') return sendJson(res, 200, { ok: true, version: VERSION, connected: hass.connected });
  if (url.pathname === '/') return sendText(res, 200, 'KeepCast is running. Open the KeepCast panel in Home Assistant.\n');
  if (!match) return sendText(res, 404, 'Not found\n');
  const id = state.screenForToken(match[1]!);
  if (!id || !screens.get(id)) return sendText(res, 404, 'Not found\n');
  dashboard.handle(req, res, id, match[2] ?? '').catch((error: unknown) => fail(res, error));
});
dashboardServer.listen(options.port, '0.0.0.0', () => log('info', `Dashboards are served on port ${options.port}.`));
dashboardServer.on('error', (error) => {
  log('warn', `Cannot listen on port ${options.port}: ${error.message}. Change "dashboard_port" in the app configuration.`);
  process.exit(1);
});

// The panel: Home Assistant ingress (or localhost when standalone).
const INGRESS = new Set(['172.30.32.2', '127.0.0.1', '::1']);
const panelServer = createServer((req: IncomingMessage, res: ServerResponse) => {
  if (options.supervised && !INGRESS.has(remoteAddress(req))) return sendText(res, 403, 'Forbidden\n');
  const url = new URL(req.url ?? '/', 'http://x');
  let path: string;
  try {
    path = decodeURI(url.pathname).replace(/^\/+/, '');
  } catch {
    return sendText(res, 400, 'Bad request\n');
  }
  panel.handle(req, res, path).catch((error: unknown) => fail(res, error));
});
panelServer.on('error', (error) => {
  log('warn', `Cannot start the panel on port ${options.panelPort}: ${error.message}`);
  process.exit(1);
});
panelServer.listen(options.panelPort, options.panelHost, () => {
  if (!options.supervised) log('info', `Panel: http://${options.panelHost}:${options.panelPort}/`);
});

// Commands from automations: fire the event `keepcast_command`.
function runCommand(data: Record<string, unknown>): void {
  const targets = ([] as unknown[]).concat(data.screen ?? data.screens ?? 'all').map(String);
  const action = String(data.action ?? '');
  for (const target of targets) {
    const ids = target === 'all' ? screens.list().map((s) => s.id) : [target];
    for (const id of ids) {
      if (!screens.get(id)) {
        log('warn', `keepcast_command: unknown screen "${id}"`);
        continue;
      }
      let command: Command | undefined;
      switch (action) {
        case 'page':
        case 'show_page':
          command = { action: 'page', page: String(data.page ?? '') };
          break;
        case 'reload':
          command = { action: 'reload' };
          break;
        case 'message':
          command = { action: 'message', text: String(data.text ?? data.message ?? '').slice(0, 300), ...(typeof data.seconds === 'number' ? { seconds: data.seconds } : {}) };
          break;
        case 'camera':
          command = { action: 'camera', entity: String(data.entity ?? data.entity_id ?? ''), ...(typeof data.seconds === 'number' ? { seconds: data.seconds } : {}) };
          break;
        case 'brightness':
          command = { action: 'brightness', value: data.value === null || data.value === undefined ? null : Number(data.value) };
          break;
        case 'show':
        case 'recast':
          keeper?.recast(id, { interrupt: data.interrupt === true });
          break;
        case 'pause':
          store.updateScreen(id, { enabled: false });
          break;
        case 'resume':
          store.updateScreen(id, { enabled: true });
          break;
        default:
          log('warn', `keepcast_command: unknown action "${action}"`);
      }
      if (command) screens.command(id, command);
    }
  }
}
hass.subscribeEvents('keepcast_command', runCommand);

async function startMqtt(): Promise<void> {
  if (options.mqtt === 'off' || options.demo) return;
  let settings: MqttSettings | undefined;
  if (options.mqttUrl) {
    settings = {
      url: options.mqttUrl,
      ...(options.mqttUser ? { username: options.mqttUser } : {}),
      ...(options.mqttPassword ? { password: options.mqttPassword } : {}),
    };
  } else if (options.supervised && options.ha) {
    settings = await supervisorMqtt(options.ha.token);
  }
  if (!settings) {
    log('info', 'No MQTT broker found; screen entities are off. Automations can still use the keepcast_command event.');
    return;
  }
  mqtt = new MqttBridge(
    settings,
    {
      setEnabled: (id, enabled) => store.updateScreen(id, { enabled }),
      setPage: (id, page) => {
        const pages = screens.get(id)?.layout.pages.map((p) => ({ id: p.id, name: p.name ?? p.id })) ?? [];
        const target = MqttBridge.pageOptions(pages).find((p) => p.label === page || p.id === page);
        if (target) screens.command(id, { action: 'page', page: target.id });
      },
      setBrightness: (id, value) => screens.command(id, { action: 'brightness', value }),
      recast: (id) => keeper?.recast(id, { interrupt: true }),
      reload: (id) => screens.command(id, { action: 'reload' }),
    },
    log,
  );
  mqtt.start();
  const publish = (): void =>
    mqtt?.update(
      screens.list().map((screen) => {
        const status = screens.keeperStatus(screen.id);
        return {
          id: screen.id,
          name: screen.name,
          ...(screen.device?.model ? { model: screen.device.model } : {}),
          enabled: screen.screen.enabled !== false,
          pages: screen.layout.pages.map((p) => ({ id: p.id, name: p.name ?? p.id })),
          ...(screens.ping(screen.id)?.page ? { page: screens.ping(screen.id)!.page! } : {}),
          brightness: screens.manualBrightness(screen.id) ?? screens.effects(screen.id)?.brightness ?? 100,
          status: status?.state ?? 'unknown',
          statusMessage: status?.message ?? '',
        };
      }),
    );
  screens.on('changed', publish);
  setInterval(publish, 5_000).unref?.();
}

hass.start();
screens.start();
discovery?.start();
keeper?.start();
void startMqtt();

if (options.demo) {
  hass.once('connected', () => {
    const id = screens.list()[0]?.id;
    if (!id) return;
    const lan = firstLanAddress() ?? '127.0.0.1';
    log('info', `Demo dashboard: http://${lan}:${options.port}/s/${state.tokenFor(id)}/`);
  });
}

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) return;
  stopping = true;
  log('info', 'Stopping.');
  await keeper?.stop();
  discovery?.stop();
  mqtt?.stop();
  screens.stop();
  hass.stop();
  store.close();
  cast.close();
  dashboardServer.close();
  panelServer.close();
  setTimeout(() => process.exit(0), 500).unref();
}
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
