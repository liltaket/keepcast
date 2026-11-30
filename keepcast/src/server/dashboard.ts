// Everything a screen talks to. Served on the LAN under a secret path per
// screen, and inside the Home Assistant panel for previews.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { Hass } from '../ha/client.ts';
import type { Screens } from '../screens.ts';
import { checkCall, pictureVersion } from './compact.ts';
import { HttpError, openEventStream, readJson, sendJson, serveStatic } from './http.ts';

export const HUB_ROOT = fileURLToPath(new URL('../../web/hub/', import.meta.url));

const PAGE_HEADERS = {
  'content-security-policy':
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'self'",
  'referrer-policy': 'no-referrer',
};

const STATIC = new Set(['index.html', 'hub.css', 'hub.js', 'icons.js', 'i18n.js']);

type CachedImage = { version: string; type: string; body: Buffer; at: number };

export class DashboardApi {
  private readonly screens: Screens;
  private readonly hass: Hass;
  private readonly log: (level: 'info' | 'warn' | 'debug', message: string) => void;
  private readonly images = new Map<string, CachedImage>();

  constructor(screens: Screens, hass: Hass, log: DashboardApi['log']) {
    this.screens = screens;
    this.hass = hass;
    this.log = log;
  }

  /** Handles `rest` (the path after the screen's base) for screen `id`. */
  async handle(req: IncomingMessage, res: ServerResponse, id: string, rest: string, viaPanel = false): Promise<void> {
    const method = req.method ?? 'GET';
    if (rest === '' || rest === 'index.html') {
      if (!this.screens.get(id)) throw new HttpError(404, 'Unknown screen');
      return serveStatic(res, HUB_ROOT, 'index.html', PAGE_HEADERS);
    }
    if (STATIC.has(rest)) return serveStatic(res, HUB_ROOT, rest);

    if (rest === 'api/bootstrap' && method === 'GET') {
      const body = this.screens.bootstrap(id);
      if (!body) throw new HttpError(404, 'Unknown screen');
      return sendJson(res, 200, body);
    }
    if (rest === 'api/events' && method === 'GET') {
      if (!this.screens.get(id)) throw new HttpError(404, 'Unknown screen');
      const stream = openEventStream(req, res);
      const detach = this.screens.attach(id, stream);
      stream.onClose(detach);
      stream.send('hello', { at: Date.now() });
      return;
    }
    if (rest === 'api/ping' && method === 'POST') {
      if (!viaPanel) checkOrigin(req);
      const body = (await readJson(req, 8 * 1024)) as Record<string, unknown>;
      this.screens.recordPing(id, {
        at: Date.now(),
        ...(typeof body.page === 'string' ? { page: body.page.slice(0, 40) } : {}),
        ...(typeof body.width === 'number' ? { width: body.width } : {}),
        ...(typeof body.height === 'number' ? { height: body.height } : {}),
        ...(typeof body.fps === 'number' ? { fps: body.fps } : {}),
        ...(typeof req.headers['user-agent'] === 'string' ? { agent: req.headers['user-agent'].slice(0, 200) } : {}),
      });
      return sendJson(res, 200, { ok: true, connected: this.hass.connected });
    }
    if (rest === 'api/call' && method === 'POST') {
      if (!viaPanel) checkOrigin(req);
      const body = (await readJson(req, 16 * 1024)) as { entity_id?: unknown; service?: unknown; data?: unknown };
      if (typeof body.entity_id !== 'string' || typeof body.service !== 'string') throw new HttpError(400, 'entity_id and service are required');
      const check = checkCall(body.entity_id, body.service, body.data, this.screens.allowedEntities(id));
      if (!check.ok) {
        this.log('warn', `${id}: refused ${body.service} on ${body.entity_id} (${check.reason})`);
        return sendJson(res, 403, { ok: false, reason: check.reason });
      }
      try {
        await this.hass.callService(check.domain, body.service, { entity_id: body.entity_id, ...check.data });
        return sendJson(res, 200, { ok: true });
      } catch (error) {
        return sendJson(res, 502, { ok: false, reason: (error as Error).message });
      }
    }
    if (rest.startsWith('api/image/') && method === 'GET') {
      let entityId: string;
      try {
        entityId = decodeURIComponent(rest.slice('api/image/'.length));
      } catch {
        throw new HttpError(400, 'Bad path');
      }
      return this.image(res, id, entityId);
    }
    throw new HttpError(404, 'Not found');
  }

  private async image(res: ServerResponse, id: string, entityId: string): Promise<void> {
    if (!this.screens.allowedEntities(id).has(entityId)) throw new HttpError(404, 'Not found');
    const state = this.hass.state(entityId);
    if (!state) throw new HttpError(404, 'Not found');
    const camera = entityId.startsWith('camera.');
    const version = camera ? String(Math.floor(Date.now() / 1000)) : pictureVersion(state);
    if (!version) throw new HttpError(404, 'No picture');
    const cached = this.images.get(entityId);
    if (cached && (cached.version === version || (camera && Date.now() - cached.at < 900))) {
      return this.sendImage(res, cached, camera);
    }
    const source = camera ? `/api/camera_proxy/${entityId}` : String(state.attributes.entity_picture);
    let image: { type: string; body: Buffer } | undefined;
    try {
      image = await this.hass.fetchImage(source);
    } catch (error) {
      this.log('debug', `Picture for ${entityId} failed: ${(error as Error).message}`);
    }
    if (camera) {
      if (image) this.screens.cameraWorked(entityId);
      else this.screens.cameraFailed(entityId);
    }
    if (!image) {
      if (cached) return this.sendImage(res, cached, camera);
      throw new HttpError(404, 'No picture');
    }
    const entry = { version, ...image, at: Date.now() };
    this.images.set(entityId, entry);
    if (this.images.size > 40) this.images.delete(this.images.keys().next().value!);
    return this.sendImage(res, entry, camera);
  }

  private sendImage(res: ServerResponse, image: CachedImage, camera: boolean): void {
    res.writeHead(200, {
      'content-type': image.type,
      'content-length': image.body.length,
      'cache-control': camera ? 'no-store' : 'private, max-age=86400, immutable',
      'x-content-type-options': 'nosniff',
    });
    res.end(image.body);
  }
}

/** Browsers send Origin on cross-site POSTs; refuse those. */
function checkOrigin(req: IncomingMessage): void {
  const origin = req.headers.origin;
  if (!origin || origin === 'null') return;
  try {
    if (new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Cross-origin request refused');
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(403, 'Bad origin');
  }
}
