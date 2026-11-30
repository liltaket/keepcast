// Finds Cast receivers on the local network over mDNS (_googlecast._tcp).
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';

const SERVICE = '_googlecast._tcp.local';
const require = createRequire(import.meta.url);

export type CastDevice = {
  /** The receiver's Cast UUID without dashes; stable across IP changes. */
  castId: string;
  name: string;
  model: string;
  host: string;
  port: number;
  /** True for models with a touch screen that KeepCast targets by default. */
  isHub: boolean;
  /** True for anything with a screen (Hubs, Chromecasts, TVs). */
  hasDisplay: boolean;
  lastSeenAt: number;
};

type Answer = { name: string; type: string; data: unknown };
type Mdns = {
  query(query: { questions: { name: string; type: string }[] }): void;
  on(event: 'response', listener: (packet: { answers?: Answer[]; additionals?: Answer[] }) => void): void;
  on(event: 'error' | 'warning', listener: (error: Error) => void): void;
  destroy(): void;
};

const HUB_MODELS = /nest hub|google home hub|home hub max/i;

export function isHubModel(model: string): boolean {
  return HUB_MODELS.test(model);
}

/** Parses TXT records (Buffers or strings) into a map. */
export function parseTxt(data: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const list = Array.isArray(data) ? data : [data];
  for (const entry of list) {
    const text = Buffer.isBuffer(entry) ? entry.toString('utf8') : typeof entry === 'string' ? entry : '';
    const eq = text.indexOf('=');
    if (eq > 0) out[text.slice(0, eq)] = text.slice(eq + 1);
  }
  return out;
}

/**
 * Assembles devices from one mDNS response. Responses normally carry PTR,
 * SRV, TXT and A records together; partial responses are merged in `pending`.
 */
export function devicesFromPacket(
  answers: Answer[],
  pending: Map<string, Partial<CastDevice> & { target?: string }>,
  addresses: Map<string, string>,
  now: number,
): CastDevice[] {
  for (const record of answers) {
    if (record.type === 'A' && typeof record.data === 'string') addresses.set(record.name.toLowerCase(), record.data);
  }
  const touched = new Set<string>();
  for (const record of answers) {
    if (record.type === 'PTR' && record.name === SERVICE && typeof record.data === 'string') {
      if (!pending.has(record.data)) pending.set(record.data, {});
      touched.add(record.data);
    }
    if (!record.name.endsWith(SERVICE) || record.name === SERVICE) continue;
    const entry = pending.get(record.name) ?? {};
    pending.set(record.name, entry);
    touched.add(record.name);
    if (record.type === 'SRV' && record.data && typeof record.data === 'object') {
      const srv = record.data as { port?: number; target?: string };
      if (typeof srv.port === 'number') entry.port = srv.port;
      if (typeof srv.target === 'string') entry.target = srv.target.toLowerCase();
    }
    if (record.type === 'TXT') {
      const txt = parseTxt(record.data);
      if (txt.id) entry.castId = txt.id.replace(/-/g, '').toLowerCase();
      if (txt.fn) entry.name = txt.fn;
      if (txt.md) entry.model = txt.md;
      if (txt.ca) {
        const capabilities = Number.parseInt(txt.ca, 10);
        // Bit 0 = video out.
        if (Number.isFinite(capabilities)) entry.hasDisplay = (capabilities & 1) === 1;
      }
    }
  }
  const complete: CastDevice[] = [];
  for (const key of touched) {
    const entry = pending.get(key);
    if (!entry?.castId || !entry.target || !entry.port) continue;
    const host = addresses.get(entry.target);
    if (!host) continue;
    const model = entry.model ?? 'Cast device';
    if (/cast group/i.test(model)) continue;
    complete.push({
      castId: entry.castId,
      name: entry.name ?? model,
      model,
      host,
      port: entry.port,
      isHub: isHubModel(model),
      hasDisplay: entry.hasDisplay ?? isHubModel(model),
      lastSeenAt: now,
    });
  }
  return complete;
}

export class Discovery extends EventEmitter<{ device: [CastDevice] }> {
  private mdns: Mdns | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly devices = new Map<string, CastDevice>();
  private readonly pending = new Map<string, Partial<CastDevice> & { target?: string }>();
  private readonly addresses = new Map<string, string>();
  private readonly intervalMs: number;
  private readonly log: (message: string) => void;

  constructor(options: { intervalMs?: number; log?: (message: string) => void } = {}) {
    super();
    this.intervalMs = options.intervalMs ?? 60_000;
    this.log = options.log ?? (() => undefined);
  }

  start(): void {
    if (this.mdns) return;
    const factory = require('multicast-dns') as (options?: object) => Mdns;
    try {
      this.mdns = factory();
    } catch (error) {
      this.log(`mDNS unavailable (${(error as Error).message}); add screens by IP address instead.`);
      return;
    }
    this.mdns.on('warning', () => undefined);
    this.mdns.on('error', (error) => this.log(`mDNS error: ${error.message}`));
    this.mdns.on('response', (packet) => {
      const answers = [...(packet.answers ?? []), ...(packet.additionals ?? [])];
      for (const device of devicesFromPacket(answers, this.pending, this.addresses, Date.now())) {
        const known = this.devices.get(device.castId);
        this.devices.set(device.castId, device);
        if (!known || known.host !== device.host || known.name !== device.name) this.emit('device', device);
      }
    });
    const query = (): void => this.mdns?.query({ questions: [{ name: SERVICE, type: 'PTR' }] });
    query();
    // A few quick retries at start: mDNS answers are easily lost.
    for (const ms of [1_500, 5_000, 15_000]) setTimeout(query, ms).unref?.();
    this.timer = setInterval(query, this.intervalMs);
    this.timer.unref?.();
  }

  list(): CastDevice[] {
    return [...this.devices.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  get(castId: string): CastDevice | undefined {
    return this.devices.get(castId);
  }

  refresh(): void {
    this.mdns?.query({ questions: [{ name: SERVICE, type: 'PTR' }] });
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    try {
      this.mdns?.destroy();
    } catch {
      // Already closed.
    }
    this.mdns = undefined;
  }
}
