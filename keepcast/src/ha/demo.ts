// A made-up home for trying KeepCast without Home Assistant, for screenshots
// and for development: `npm run demo`.
import { EventEmitter } from 'node:events';
import type { Hass, HassConfig, HassEvents, HassState, Registries } from './client.ts';

const DEMO_CAST_ID = 'de30de30de30de30de30de30de30de30';

function s(entity_id: string, state: string, attributes: Record<string, unknown> = {}): HassState {
  const now = new Date().toISOString();
  return { entity_id, state, attributes, last_changed: now, last_updated: now };
}

function cover(hueA: number, hueB: number, label: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hueA},70%,62%)"/><stop offset="1" stop-color="hsl(${hueB},65%,28%)"/></linearGradient></defs>
<rect width="600" height="600" fill="url(#g)"/>
<circle cx="420" cy="190" r="86" fill="hsl(${hueA + 20},90%,82%)" opacity=".85"/>
<path d="M0 430 C150 360 260 470 600 380 L600 600 L0 600Z" fill="hsl(${hueB},55%,18%)" opacity=".9"/>
<text x="40" y="560" font-family="Georgia,serif" font-size="44" fill="#fff" opacity=".9">${label}</text></svg>`;
}

function doorbell(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
<rect width="1280" height="720" fill="#28302f"/><rect x="0" y="470" width="1280" height="250" fill="#3c4542"/>
<rect x="460" y="120" width="360" height="460" rx="8" fill="#5a4636"/><circle cx="780" cy="360" r="14" fill="#c9a66b"/>
<rect x="140" y="200" width="200" height="240" fill="#8fb3c4" opacity=".5"/><rect x="940" y="200" width="200" height="240" fill="#8fb3c4" opacity=".5"/>
<text x="30" y="50" font-family="monospace" font-size="28" fill="#fff" opacity=".8">FRONT DOOR  ${new Date().toISOString().slice(0, 19).replace('T', ' ')}</text></svg>`;
}

const TRACKS = [
  { title: 'Slow Tide', artist: 'Harbour Lights', album: 'Low Water', hues: [28, 340], duration: 247 },
  { title: 'Paper Planes at Dusk', artist: 'The Quiet Hours', album: 'Kites', hues: [190, 230], duration: 213 },
  { title: 'Kettle Song', artist: 'Mira Holm', album: 'Sunday', hues: [95, 150], duration: 189 },
];

export class DemoHass extends EventEmitter<HassEvents> implements Hass {
  readonly connected = true;
  readonly config: HassConfig = {
    location_name: 'Demo Home',
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    language: 'en',
    unit_system: { temperature: '°C', length: 'km' },
    version: 'demo',
  };
  readonly registries: Registries;
  private readonly cache = new Map<string, HassState>();
  private track = 0;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor() {
    super();
    const area = 'living_room';
    const entities = [
      'media_player.living_room_speaker', 'light.ceiling', 'light.floor_lamp', 'light.reading_lamp', 'switch.coffee_maker',
      'scene.relax', 'scene.movie_night', 'scene.bright', 'script.good_night', 'sensor.living_room_temperature',
      'sensor.living_room_humidity', 'sensor.living_room_co2', 'climate.living_room', 'cover.living_room_blinds', 'camera.front_door',
    ];
    this.registries = {
      areas: [{ area_id: area, name: 'Living Room' }],
      devices: [
        {
          id: 'demo_hub', name: 'Living Room display', name_by_user: null, area_id: area, identifiers: [['cast', DEMO_CAST_ID]],
          model: 'Google Nest Hub', manufacturer: 'Google Inc.', disabled_by: null,
        },
      ],
      entities: [
        ...entities.map((entity_id) => ({
          entity_id, device_id: null, area_id: area, platform: 'demo', hidden_by: null, disabled_by: null, entity_category: null, name: null,
        })),
        {
          entity_id: 'media_player.living_room_display', device_id: 'demo_hub', area_id: null, platform: 'cast', hidden_by: null,
          disabled_by: null, entity_category: null, name: null,
        },
      ],
    };
    const states = [
      s('sun.sun', 'above_horizon'),
      s('weather.home', 'partlycloudy', { friendly_name: 'Home', temperature: 7.4, temperature_unit: '°C', humidity: 81, wind_speed: 14, wind_speed_unit: 'km/h' }),
      s('person.alex', 'home', { friendly_name: 'Alex' }),
      s('person.sam', 'not_home', { friendly_name: 'Sam' }),
      s('person.robin', 'home', { friendly_name: 'Robin' }),
      s('light.ceiling', 'on', { friendly_name: 'Ceiling', brightness: 190, color_mode: 'color_temp', supported_color_modes: ['color_temp'], color_temp_kelvin: 2900, min_color_temp_kelvin: 2200, max_color_temp_kelvin: 6500 }),
      s('light.floor_lamp', 'on', { friendly_name: 'Floor lamp', brightness: 90, color_mode: 'rgb', supported_color_modes: ['rgb'], rgb_color: [255, 170, 90] }),
      s('light.reading_lamp', 'off', { friendly_name: 'Reading lamp', supported_color_modes: ['brightness'] }),
      s('switch.coffee_maker', 'off', { friendly_name: 'Coffee maker' }),
      s('scene.relax', 'scening', { friendly_name: 'Relax' }),
      s('scene.movie_night', 'scening', { friendly_name: 'Movie night' }),
      s('scene.bright', 'scening', { friendly_name: 'Bright' }),
      s('script.good_night', 'off', { friendly_name: 'Good night' }),
      s('sensor.living_room_temperature', '21.4', { friendly_name: 'Temperature', unit_of_measurement: '°C', device_class: 'temperature' }),
      s('sensor.living_room_humidity', '43', { friendly_name: 'Humidity', unit_of_measurement: '%', device_class: 'humidity' }),
      s('sensor.living_room_co2', '612', { friendly_name: 'CO₂', unit_of_measurement: 'ppm', device_class: 'carbon_dioxide' }),
      s('climate.living_room', 'heat', { friendly_name: 'Radiator', current_temperature: 21.4, temperature: 21.5, min_temp: 7, max_temp: 30, target_temp_step: 0.5, hvac_modes: ['off', 'heat'], hvac_action: 'heating' }),
      s('cover.living_room_blinds', 'open', { friendly_name: 'Blinds', current_position: 100 }),
      s('lock.front_door', 'locked', { friendly_name: 'Front door' }),
      s('camera.front_door', 'idle', { friendly_name: 'Front door', entity_picture: '/api/camera_proxy/camera.front_door?token=demo' }),
      s('calendar.family', 'off', { friendly_name: 'Family' }),
      s('media_player.living_room_display', 'off', { friendly_name: 'Living Room display' }),
    ];
    for (const state of states) this.cache.set(state.entity_id, state);
    this.setTrack(0);
  }

  private setTrack(index: number): void {
    this.track = index % TRACKS.length;
    const track = TRACKS[this.track]!;
    this.put(
      s('media_player.living_room_speaker', 'playing', {
        friendly_name: 'Living Room speaker',
        media_title: track.title,
        media_artist: track.artist,
        media_album_name: track.album,
        media_duration: track.duration,
        media_position: 42,
        media_position_updated_at: new Date().toISOString(),
        volume_level: 0.32,
        is_volume_muted: false,
        source: 'Spotify',
        source_list: ['Spotify', 'TV', 'Bluetooth'],
        entity_picture: `/demo/cover/${this.track}.svg`,
        supported_features: 0xfffff,
      }),
    );
  }

  private put(state: HassState): void {
    const previous = this.cache.get(state.entity_id);
    this.cache.set(state.entity_id, state);
    this.emit('state', state, previous);
  }

  states(): HassState[] {
    return [...this.cache.values()];
  }

  state(entityId: string): HassState | undefined {
    return this.cache.get(entityId);
  }

  start(): void {
    this.timer = setInterval(() => {
      const temperature = this.cache.get('sensor.living_room_temperature')!;
      const value = (21.2 + Math.random() * 0.4).toFixed(1);
      this.put({ ...temperature, state: value, last_updated: new Date().toISOString() });
    }, 20_000);
    this.timer.unref?.();
    setTimeout(() => this.emit('connected'), 10);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async callService(domain: string, service: string, data: Record<string, unknown>, returnResponse = false): Promise<unknown> {
    const ids = ([] as unknown[]).concat(data.entity_id ?? []).map(String);
    if (returnResponse && domain === 'weather') {
      const conditions = ['rainy', 'cloudy', 'sunny', 'partlycloudy', 'snowy', 'sunny', 'cloudy'];
      const forecast = conditions.map((condition, day) => ({
        datetime: new Date(Date.now() + (day + 1) * 86_400_000).toISOString(),
        condition,
        temperature: 9 - day + (day % 3),
        templow: 2 - (day % 2),
        precipitation: condition === 'rainy' ? 4.2 : 0,
      }));
      return Object.fromEntries(ids.map((id) => [id, { forecast }]));
    }
    if (returnResponse && domain === 'calendar') {
      const at = (days: number, hour: number, minute = 0): string => {
        const date = new Date();
        date.setDate(date.getDate() + days);
        date.setHours(hour, minute, 0, 0);
        return date.toISOString();
      };
      return {
        'calendar.family': {
          events: [
            { summary: 'Recycling day', start: at(0, 7), end: at(0, 8) },
            { summary: 'Piano lesson', start: at(0, 17, 30), end: at(0, 18, 15) },
            { summary: 'Dinner with Jo', start: at(1, 19), end: at(1, 22) },
            { summary: 'Dentist', start: at(2, 9, 40), end: at(2, 10, 20) },
          ],
        },
      };
    }
    if (domain === 'ai_task') throw new Error('No AI task in the demo');
    for (const id of ids) {
      const current = this.cache.get(id);
      if (!current) continue;
      const next = { ...current, attributes: { ...current.attributes }, last_updated: new Date().toISOString() };
      if (service === 'toggle') next.state = current.state === 'on' ? 'off' : 'on';
      if (service === 'turn_on' && domain !== 'scene' && domain !== 'script') next.state = 'on';
      if (service === 'turn_off') next.state = 'off';
      if (domain === 'light' && typeof data.brightness_pct === 'number') next.attributes.brightness = Math.round(data.brightness_pct * 2.55);
      if (domain === 'light' && typeof data.color_temp_kelvin === 'number') next.attributes.color_temp_kelvin = data.color_temp_kelvin;
      if (domain === 'light' && next.state === 'on' && next.attributes.brightness === undefined) next.attributes.brightness = 200;
      if (domain === 'media_player') {
        if (service === 'media_play_pause') next.state = current.state === 'playing' ? 'paused' : 'playing';
        if (service === 'media_next_track') {
          this.setTrack(this.track + 1);
          continue;
        }
        if (service === 'media_previous_track') {
          this.setTrack(this.track + TRACKS.length - 1);
          continue;
        }
        if (service === 'volume_set' && typeof data.volume_level === 'number') next.attributes.volume_level = data.volume_level;
        if (service === 'select_source') next.attributes.source = data.source;
      }
      if (domain === 'climate' && typeof data.temperature === 'number') next.attributes.temperature = data.temperature;
      if (domain === 'cover') {
        if (service === 'open_cover') next.state = 'open';
        if (service === 'close_cover') next.state = 'closed';
        next.attributes.current_position = next.state === 'open' ? 100 : 0;
      }
      if (domain === 'lock') next.state = service === 'lock' ? 'locked' : 'unlocked';
      this.put(next);
    }
    return undefined;
  }

  subscribeEvents(): void {
    // Nothing happens in the demo home.
  }

  renderTemplate(template: string, handler: (result: string) => void): () => void {
    const render = (): void =>
      handler(
        template.replace(/{{([^}]*)}}/g, (_all, expression: string) => {
          const match = /states\(['"]([^'"]+)['"]\)/.exec(expression);
          return match ? (this.cache.get(match[1]!)?.state ?? 'unknown') : '';
        }),
      );
    render();
    const timer = setInterval(render, 30_000);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  async fetchImage(path: string): Promise<{ type: string; body: Buffer } | undefined> {
    const coverMatch = /\/demo\/cover\/(\d)\.svg/.exec(path);
    if (coverMatch) {
      const track = TRACKS[Number(coverMatch[1])] ?? TRACKS[0]!;
      return { type: 'image/svg+xml', body: Buffer.from(cover(track.hues[0]!, track.hues[1]!, track.album)) };
    }
    if (path.includes('camera.front_door')) return { type: 'image/svg+xml', body: Buffer.from(doorbell()) };
    return undefined;
  }
}

export const DEMO_CONFIG = `# Demo home: KeepCast runs without Home Assistant.
defaults:
  layout: auto
  idle_return: 0
screens:
  living_room:
    name: Living Room display
    cast_id: ${DEMO_CAST_ID}
layouts: {}
`;
