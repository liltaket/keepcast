// Data that is not an entity state: weather forecasts, calendar events and
// rendered templates. Fetched once per key no matter how many screens show it.
import { createHash } from 'node:crypto';
import type { Hass } from './ha/client.ts';
import type { Widget } from './layout/schema.ts';

export type ExtraKey = string;

type Source = {
  key: ExtraKey;
  start(push: (value: unknown) => void): () => void;
};

const FORECAST_MS = 30 * 60_000;
const CALENDAR_MS = 5 * 60_000;

export function extraKeyFor(widget: Widget): ExtraKey | undefined {
  switch (widget.type) {
    case 'weather':
      return widget.entity ? `forecast:${widget.entity}` : undefined;
    case 'calendar':
      return `calendar:${widget.days ?? 3}:${[...widget.entities].sort().join(',')}`;
    case 'text':
      return `template:${createHash('sha1').update(widget.template).digest('base64url').slice(0, 16)}`;
    default:
      return undefined;
  }
}

function sourceFor(hass: Hass, widget: Widget, key: ExtraKey, log: (m: string) => void): Source | undefined {
  if (widget.type === 'weather' && widget.entity) {
    const entity = widget.entity;
    return {
      key,
      start(push) {
        const load = async (): Promise<void> => {
          try {
            const response = (await hass.callService('weather', 'get_forecasts', { entity_id: entity, type: 'daily' }, true)) as
              | Record<string, { forecast?: unknown[] }>
              | undefined;
            push(response?.[entity]?.forecast ?? []);
          } catch (error) {
            log(`Forecast for ${entity} failed: ${(error as Error).message}`);
          }
        };
        void load();
        const timer = setInterval(() => void load(), FORECAST_MS);
        const onConnect = (): void => void load();
        hass.on('connected', onConnect);
        return () => {
          clearInterval(timer);
          hass.off('connected', onConnect);
        };
      },
    };
  }
  if (widget.type === 'calendar') {
    const entities = [...widget.entities];
    const days = widget.days ?? 3;
    return {
      key,
      start(push) {
        const load = async (): Promise<void> => {
          try {
            const start = new Date();
            start.setHours(0, 0, 0, 0);
            const end = new Date(start.getTime() + days * 86_400_000);
            const response = (await hass.callService(
              'calendar',
              'get_events',
              { entity_id: entities, start_date_time: start.toISOString(), end_date_time: end.toISOString() },
              true,
            )) as Record<string, { events?: Record<string, unknown>[] }> | undefined;
            const events = Object.entries(response ?? {}).flatMap(([calendar, value]) =>
              (value.events ?? []).map((event) => ({ ...event, calendar })),
            );
            events.sort((a, b) => String((a as Record<string, unknown>).start).localeCompare(String((b as Record<string, unknown>).start)));
            push(events.slice(0, 40));
          } catch (error) {
            log(`Calendar ${entities.join(', ')} failed: ${(error as Error).message}`);
          }
        };
        void load();
        const timer = setInterval(() => void load(), CALENDAR_MS);
        const onConnect = (): void => void load();
        hass.on('connected', onConnect);
        return () => {
          clearInterval(timer);
          hass.off('connected', onConnect);
        };
      },
    };
  }
  if (widget.type === 'text') {
    const template = widget.template;
    return { key, start: (push) => hass.renderTemplate(template, push) };
  }
  return undefined;
}

export class Extras {
  private readonly hass: Hass;
  private readonly log: (message: string) => void;
  private readonly active = new Map<ExtraKey, () => void>();
  private readonly values = new Map<ExtraKey, unknown>();
  private readonly listeners = new Set<(key: ExtraKey, value: unknown) => void>();

  constructor(hass: Hass, log?: (message: string) => void) {
    this.hass = hass;
    this.log = log ?? (() => undefined);
  }

  onChange(listener: (key: ExtraKey, value: unknown) => void): void {
    this.listeners.add(listener);
  }

  value(key: ExtraKey): unknown {
    return this.values.get(key);
  }

  /** Starts sources for these widgets and stops the ones no longer used. */
  sync(widgets: Widget[]): void {
    const wanted = new Map<ExtraKey, Widget>();
    for (const widget of widgets) {
      const key = extraKeyFor(widget);
      if (key) wanted.set(key, widget);
    }
    for (const [key, stop] of this.active) {
      if (!wanted.has(key)) {
        stop();
        this.active.delete(key);
        this.values.delete(key);
      }
    }
    for (const [key, widget] of wanted) {
      if (this.active.has(key)) continue;
      const source = sourceFor(this.hass, widget, key, this.log);
      if (!source) continue;
      this.active.set(
        key,
        source.start((value) => {
          this.values.set(key, value);
          for (const listener of this.listeners) listener(key, value);
        }),
      );
    }
  }

  stop(): void {
    for (const stop of this.active.values()) stop();
    this.active.clear();
  }
}
