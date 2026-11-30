// What a screen receives about an entity: the state and its attributes minus
// secrets and bulk, with pictures rewritten to go through KeepCast.
import { createHash } from 'node:crypto';
import type { HassState } from '../ha/client.ts';

export type CompactState = {
  s: string;
  a: Record<string, unknown>;
  /** last_changed, ms since epoch. */
  c: number;
  /** last_updated, ms since epoch. */
  u: number;
  /** Picture URL relative to the dashboard, if the entity has one. */
  p?: string;
};

const DROP = new Set(['entity_picture', 'access_token', 'forecast', 'entity_id', 'context', 'attribution', 'options_dict']);

export function pictureVersion(state: HassState): string | undefined {
  const picture = state.attributes.entity_picture;
  if (typeof picture !== 'string' || !picture) return undefined;
  return createHash('sha1').update(picture).digest('base64url').slice(0, 12);
}

export function compact(state: HassState): CompactState {
  const attributes: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(state.attributes)) {
    if (DROP.has(key)) continue;
    if (typeof value === 'string' && value.length > 2_000) continue;
    attributes[key] = value;
  }
  const out: CompactState = {
    s: state.state,
    a: attributes,
    c: Date.parse(state.last_changed) || 0,
    u: Date.parse(state.last_updated) || 0,
  };
  const version = pictureVersion(state);
  if (version && !state.entity_id.startsWith('camera.')) {
    out.p = `api/image/${encodeURIComponent(state.entity_id)}?v=${version}`;
  }
  return out;
}

type ServiceRule = { services: Record<string, string[]> };

/** Services a screen may call per domain, and the data keys each accepts. */
const ALLOWED: Record<string, ServiceRule> = {
  light: {
    services: {
      turn_on: ['brightness_pct', 'color_temp_kelvin', 'rgb_color', 'hs_color', 'transition'],
      turn_off: ['transition'],
      toggle: [],
    },
  },
  switch: { services: { turn_on: [], turn_off: [], toggle: [] } },
  input_boolean: { services: { turn_on: [], turn_off: [], toggle: [] } },
  fan: { services: { turn_on: [], turn_off: [], toggle: [], set_percentage: ['percentage'] } },
  scene: { services: { turn_on: [] } },
  script: { services: { turn_on: [], toggle: [] } },
  button: { services: { press: [] } },
  input_button: { services: { press: [] } },
  automation: { services: { toggle: [], trigger: [] } },
  cover: {
    services: { open_cover: [], close_cover: [], stop_cover: [], toggle: [], set_cover_position: ['position'] },
  },
  lock: { services: { lock: [], unlock: [] } },
  media_player: {
    services: {
      media_play_pause: [],
      media_play: [],
      media_pause: [],
      media_next_track: [],
      media_previous_track: [],
      volume_set: ['volume_level'],
      volume_mute: ['is_volume_muted'],
      select_source: ['source'],
      turn_on: [],
      turn_off: [],
    },
  },
  climate: {
    services: {
      set_temperature: ['temperature', 'target_temp_low', 'target_temp_high'],
      set_hvac_mode: ['hvac_mode'],
      turn_on: [],
      turn_off: [],
    },
  },
  vacuum: { services: { start: [], pause: [], return_to_base: [] } },
  select: { services: { select_option: ['option'] } },
  input_select: { services: { select_option: ['option'] } },
  number: { services: { set_value: ['value'] } },
  input_number: { services: { set_value: ['value'] } },
};

/** Returns the cleaned service data, or a reason the call is refused. */
export function checkCall(
  entityId: string,
  service: string,
  data: unknown,
  allowedEntities: ReadonlySet<string>,
): { ok: true; domain: string; data: Record<string, unknown> } | { ok: false; reason: string } {
  if (!allowedEntities.has(entityId)) return { ok: false, reason: 'entity_not_on_this_screen' };
  const domain = entityId.slice(0, entityId.indexOf('.'));
  const keys = ALLOWED[domain]?.services[service];
  if (!keys) return { ok: false, reason: 'service_not_allowed' };
  const clean: Record<string, unknown> = {};
  if (data !== undefined && data !== null) {
    if (typeof data !== 'object' || Array.isArray(data)) return { ok: false, reason: 'bad_data' };
    for (const [key, value] of Object.entries(data)) {
      if (!keys.includes(key)) return { ok: false, reason: `field_not_allowed:${key}` };
      const fine =
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        (typeof value === 'string' && value.length <= 200) ||
        (Array.isArray(value) && value.length <= 4 && value.every((v) => typeof v === 'number'));
      if (!fine) return { ok: false, reason: `bad_value:${key}` };
      clean[key] = value;
    }
  }
  return { ok: true, domain, data: clean };
}
