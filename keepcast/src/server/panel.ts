// The KeepCast panel inside Home Assistant (served through ingress, so Home
// Assistant handles sign-in). Standalone, it listens on localhost only.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { parseDocument, stringify } from 'yaml';
import { WIDGET_GUIDE, aiAgents, buildPrompt, entityCatalog, generateWithHass, parseLayoutAnswer } from '../ai.ts';
import type { Keeper } from '../cast/keeper.ts';
import type { Discovery } from '../cast/discovery.ts';
import type { Hass } from '../ha/client.ts';
import { autoLayout } from '../layout/auto.ts';
import { LayoutSchema, formatIssues, type Layout, type Screen } from '../layout/schema.ts';
import type { ConfigStore } from '../layout/store.ts';
import type { Screens } from '../screens.ts';
import type { DashboardApi } from './dashboard.ts';
import { HttpError, readJson, sendJson, serveStatic } from './http.ts';

export const PANEL_ROOT = fileURLToPath(new URL('../../web/panel/', import.meta.url));
const PANEL_FILES = new Set(['index.html', 'panel.css', 'panel.js']);

const EDITABLE: (keyof Screen)[] = [
  'name', 'enabled', 'layout', 'mode', 'url', 'reload_minutes', 'idle_return', 'theme', 'brightness', 'night', 'clock', 'area', 'host',
];

export type PanelDeps = {
  store: ConfigStore;
  screens: Screens;
  hass: Hass;
  keeper?: Keeper;
  discovery?: Discovery;
  dashboard: DashboardApi;
  version: string;
  mqttConnected(): boolean;
  dashboardUrl(id: string): Promise<string | undefined>;
};

export class PanelApi {
  private readonly deps: PanelDeps;

  constructor(deps: PanelDeps) {
    this.deps = deps;
  }

  async handle(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    const method = req.method ?? 'GET';
    const { store, screens, hass, keeper, discovery } = this.deps;

    if (path === '' || PANEL_FILES.has(path)) {
      return serveStatic(res, PANEL_ROOT, path || 'index.html', {
        'content-security-policy':
          "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-src 'self'",
      });
    }
    if (path.startsWith('preview/')) {
      const [, id = '', ...rest] = path.split('/');
      if (!id.startsWith('preview')) throw new HttpError(404, 'Not found');
      return this.deps.dashboard.handle(req, res, id, rest.join('/'), true);
    }

    if (path === 'api/overview' && method === 'GET') {
      const list = await Promise.all(
        screens.list().map(async (screen) => ({
          id: screen.id,
          name: screen.name,
          model: screen.device?.model,
          host: screen.host,
          castId: screen.screen.cast_id,
          enabled: screen.screen.enabled !== false,
          mode: screen.screen.mode ?? 'dashboard',
          layout: screen.layoutName,
          layoutWarning: screen.layoutWarning,
          area: screen.room.areaName ?? screen.room.areaId,
          areaId: screen.screen.area ?? null,
          pages: screen.layout.pages.map((p) => ({ id: p.id, name: p.name ?? p.id })),
          status: screens.keeperStatus(screen.id) ?? (keeper ? undefined : { state: 'paused', message: 'Demo mode: nothing is cast.', since: 0 }),
          alive: screens.isAlive(screen.id),
          ping: screens.ping(screen.id),
          effects: screens.effects(screen.id),
          settings: {
            idle_return: screen.screen.idle_return,
            theme: screen.screen.theme,
            brightness: screen.screen.brightness,
            night: screen.screen.night,
            url: screen.screen.url,
          },
          url: await this.deps.dashboardUrl(screen.id),
        })),
      );
      return sendJson(res, 200, {
        version: this.deps.version,
        connected: hass.connected,
        mqtt: this.deps.mqttConnected(),
        configPath: store.path,
        configErrors: store.errors,
        screens: list,
        found: screens.unadopted(),
        layouts: Object.keys(store.config.layouts ?? {}),
        aiAgents: aiAgents(hass),
        widgetGuide: WIDGET_GUIDE,
        areas: hass.registries.areas.map((a) => ({ id: a.area_id, name: a.name })),
        haVersion: hass.config?.version,
      });
    }

    if (path === 'api/config' && method === 'GET') {
      return sendJson(res, 200, { text: store.text(), errors: store.errors, path: store.path });
    }
    if (path === 'api/config' && method === 'PUT') {
      const body = (await readJson(req, 1024 * 1024)) as { text?: unknown };
      if (typeof body.text !== 'string') throw new HttpError(400, 'text is required');
      const result = store.save(body.text);
      return sendJson(res, result.errors.length ? 422 : 200, result);
    }
    if (path === 'api/validate' && method === 'POST') {
      const body = (await readJson(req, 1024 * 1024)) as { text?: unknown };
      if (typeof body.text !== 'string') throw new HttpError(400, 'text is required');
      return sendJson(res, 200, { errors: store.validate(body.text).errors });
    }
    if (path === 'api/discover' && method === 'POST') {
      discovery?.refresh();
      return sendJson(res, 200, { ok: true });
    }
    if (path === 'api/adopt' && method === 'POST') {
      const body = (await readJson(req)) as { castId?: unknown };
      const device = typeof body.castId === 'string' ? discovery?.get(body.castId) : undefined;
      if (!device) throw new HttpError(404, 'Device not found');
      return sendJson(res, 200, { id: screens.adopt(device) });
    }
    if (path === 'api/entities' && method === 'GET') {
      return sendJson(
        res,
        200,
        hass.states().map((s) => ({ id: s.entity_id, name: s.attributes.friendly_name ?? s.entity_id, state: s.state })),
      );
    }
    if (path === 'api/preview' && method === 'POST') {
      const body = (await readJson(req, 512 * 1024)) as { screen?: unknown; yaml?: unknown };
      const base = typeof body.screen === 'string' ? body.screen : '';
      let draft: Layout | undefined;
      if (typeof body.yaml === 'string' && body.yaml.trim()) {
        const parsed = parseLayoutText(body.yaml);
        if (!parsed.layout) return sendJson(res, 422, { errors: parsed.errors });
        draft = parsed.layout;
      }
      screens.setVirtual('preview', base, draft);
      return sendJson(res, 200, { path: 'preview/preview/' });
    }

    const screenMatch = /^api\/screens\/([a-z0-9_]+)(\/[a-z]+)?$/.exec(path);
    if (screenMatch && method === 'POST') {
      const id = screenMatch[1]!;
      const action = screenMatch[2]?.slice(1);
      const resolved = screens.get(id);
      if (!resolved) throw new HttpError(404, 'Unknown screen');
      const body = (await readJson(req, 64 * 1024)) as Record<string, unknown>;
      if (!action) {
        const patch: Partial<Screen> = {};
        for (const key of EDITABLE) {
          if (key in body) (patch as Record<string, unknown>)[key] = body[key] === null ? undefined : body[key];
        }
        const result = store.updateScreen(id, patch);
        return sendJson(res, result.errors.length ? 422 : 200, result);
      }
      switch (action) {
        case 'recast':
          keeper?.recast(id, { interrupt: body.interrupt === true });
          return sendJson(res, 200, { ok: true });
        case 'reload':
          screens.command(id, { action: 'reload' });
          return sendJson(res, 200, { ok: true });
        case 'identify':
          screens.command(id, { action: 'message', text: `👋 ${resolved.name}`, seconds: 8 });
          return sendJson(res, 200, { ok: true });
        case 'customize': {
          // Copies the layout on screen into keepcast.yaml so it can be edited.
          const name = resolved.layoutName === 'auto' ? id.replace(/_/g, '-') : resolved.layoutName;
          const source =
            resolved.layoutName === 'auto'
              ? autoLayout(resolved.room, hass.states(), hass.registries, screens.skippedCameras())
              : (store.config.layouts?.[resolved.layoutName] ?? resolved.layout);
          if (!store.config.layouts?.[name]) {
            const added = store.setIn(['layouts', name], JSON.parse(JSON.stringify(source)));
            if (added.errors.length) return sendJson(res, 422, added);
          }
          const result = store.updateScreen(id, { layout: name });
          return sendJson(res, result.errors.length ? 422 : 200, { ...result, layout: name });
        }
        case 'layout': {
          const yaml = typeof body.yaml === 'string' ? body.yaml : '';
          const name = typeof body.name === 'string' && /^[a-z0-9][a-z0-9_-]{0,40}$/.test(body.name) ? body.name : undefined;
          if (!name) throw new HttpError(400, 'A layout name is required');
          const parsed = parseLayoutText(yaml);
          if (!parsed.layout) return sendJson(res, 422, { errors: parsed.errors });
          const saved = store.setIn(['layouts', name], parsed.layout);
          if (saved.errors.length) return sendJson(res, 422, saved);
          const result = store.updateScreen(id, { layout: name });
          return sendJson(res, result.errors.length ? 422 : 200, result);
        }
        default:
          throw new HttpError(404, 'Unknown action');
      }
    }

    const layoutMatch = /^api\/layout\/([a-z0-9_]+)$/.exec(path);
    if (layoutMatch && method === 'GET') {
      const resolved = screens.get(layoutMatch[1]!);
      if (!resolved) throw new HttpError(404, 'Unknown screen');
      const source =
        resolved.layoutName === 'auto'
          ? autoLayout(resolved.room, hass.states(), hass.registries, screens.skippedCameras())
          : (store.config.layouts?.[resolved.layoutName] ?? resolved.layout);
      return sendJson(res, 200, { name: resolved.layoutName, yaml: stringify(source) });
    }

    if ((path === 'api/ai/prompt' || path === 'api/ai/generate') && method === 'POST') {
      const body = (await readJson(req, 512 * 1024)) as { screen?: unknown; request?: unknown; agent?: unknown; yaml?: unknown };
      const resolved = typeof body.screen === 'string' ? screens.get(body.screen) : undefined;
      const areaById = new Map(hass.registries.areas.map((a) => [a.area_id, a.name]));
      const deviceArea = new Map(hass.registries.devices.map((d) => [d.id, d.area_id]));
      const entityArea = new Map(
        hass.registries.entities.map((e) => [e.entity_id, e.area_id ?? (e.device_id ? deviceArea.get(e.device_id) : null)]),
      );
      let current: Layout | undefined = resolved?.layout;
      if (typeof body.yaml === 'string' && body.yaml.trim()) current = parseLayoutText(body.yaml).layout ?? current;
      const prompt = buildPrompt({
        request: typeof body.request === 'string' ? body.request.slice(0, 2_000) : '',
        screenName: resolved?.name ?? 'Nest Hub',
        ...(resolved?.room.areaName ? { area: resolved.room.areaName } : {}),
        ...(current ? { current: stripDefaults(current) } : {}),
        catalog: entityCatalog(hass.states(), (id) => {
          const area = entityArea.get(id);
          return area ? areaById.get(area) : undefined;
        }),
      });
      if (path === 'api/ai/prompt') return sendJson(res, 200, { prompt });
      try {
        const answer = await generateWithHass(hass, typeof body.agent === 'string' ? body.agent : undefined, prompt);
        return sendJson(res, 200, parseLayoutAnswer(answer));
      } catch (error) {
        return sendJson(res, 502, { errors: [(error as Error).message] });
      }
    }

    throw new HttpError(404, 'Not found');
  }
}

function parseLayoutText(text: string): { layout?: Layout; errors: string[] } {
  const doc = parseDocument(text);
  if (doc.errors.length) return { errors: doc.errors.map((e) => e.message) };
  const parsed = LayoutSchema.safeParse(doc.toJS());
  if (!parsed.success) return { errors: formatIssues(parsed.error) };
  return { layout: parsed.data, errors: [] };
}

/** Drops the sizes and grids that normalization filled in, for a tidier prompt. */
function stripDefaults(layout: Layout): Layout {
  return {
    pages: layout.pages.map((page) => {
      const { grid, ...rest } = page;
      return { ...rest, ...(grid && grid !== '4x3' ? { grid } : {}) };
    }),
  };
}
