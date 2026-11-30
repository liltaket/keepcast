import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseLayoutAnswer } from '../src/ai.ts';
import { summarize } from '../src/cast/dashcast.ts';
import { devicesFromPacket, isHubModel } from '../src/cast/discovery.ts';
import type { HassState, Registries } from '../src/ha/client.ts';
import { autoLayout, roomForCastDevice } from '../src/layout/auto.ts';
import { evaluate, inWindow, matches } from '../src/layout/rules.ts';
import { ConfigSchema, LayoutSchema, configJsonSchema } from '../src/layout/schema.ts';
import { ConfigStore } from '../src/layout/store.ts';
import { checkCall, compact } from '../src/server/compact.ts';
import { normalizeLayout, slugify } from '../src/screens.ts';

const state = (entity_id: string, value: string, attributes: Record<string, unknown> = {}): HassState => ({
  entity_id,
  state: value,
  attributes,
  last_changed: '2026-01-01T00:00:00Z',
  last_updated: '2026-01-01T00:00:00Z',
});

test('receiver status: backdrop is idle, DashCast and other apps are told apart', () => {
  assert.equal(summarize('h', { applications: [{ appId: 'E8C28D3C', isIdleScreen: true }] }).state, 'idle');
  const dash = summarize('h', { applications: [{ appId: '84912283', sessionId: 'abc', transportId: 't' }] });
  assert.equal(dash.state, 'dashcast');
  assert.equal(dash.dashcastSessionId, 'abc');
  assert.equal(summarize('h', { applications: [{ appId: 'CC1AD845', displayName: 'Default Media Receiver' }] }).state, 'other_app');
  assert.equal(summarize('h', {}).state, 'idle');
});

test('mDNS packets become devices; groups are skipped', () => {
  const pending = new Map();
  const addresses = new Map();
  const name = 'Google-Nest-Hub-abc._googlecast._tcp.local';
  const devices = devicesFromPacket(
    [
      { name: '_googlecast._tcp.local', type: 'PTR', data: name },
      { name, type: 'SRV', data: { port: 8009, target: 'abc.local' } },
      { name, type: 'TXT', data: [Buffer.from('id=4a1b2c3d-0000-4e5f-8a9b-0c1d2e3f4a5b'), Buffer.from('md=Google Nest Hub'), Buffer.from('fn=Bedroom'), Buffer.from('ca=199173')] },
      { name: 'abc.local', type: 'A', data: '192.168.1.20' },
    ],
    pending,
    addresses,
    1,
  );
  assert.equal(devices.length, 1);
  assert.deepEqual(
    { id: devices[0]!.castId, name: devices[0]!.name, host: devices[0]!.host, hub: devices[0]!.isHub },
    { id: '4a1b2c3d00004e5f8a9b0c1d2e3f4a5b', name: 'Bedroom', host: '192.168.1.20', hub: true },
  );
  assert.ok(isHubModel('Google Nest Hub Max'));
  assert.ok(!isHubModel('Nest Audio'));
  const group = 'Group-x._googlecast._tcp.local';
  const none = devicesFromPacket(
    [
      { name: group, type: 'SRV', data: { port: 32187, target: 'g.local' } },
      { name: group, type: 'TXT', data: [Buffer.from('id=1234'), Buffer.from('md=Google Cast Group')] },
      { name: 'g.local', type: 'A', data: '192.168.1.21' },
    ],
    new Map(),
    new Map(),
    1,
  );
  assert.equal(none.length, 0);
});

test('time windows cross midnight', () => {
  assert.ok(inWindow(23 * 60, '22:30', '06:30'));
  assert.ok(inWindow(3 * 60, '22:30', '06:30'));
  assert.ok(!inWindow(12 * 60, '22:30', '06:30'));
  assert.ok(inWindow(12 * 60, '08:00', '17:00'));
});

test('conditions and rules', () => {
  const states = new Map([
    ['media_player.tv', state('media_player.tv', 'playing')],
    ['sensor.lux', state('sensor.lux', '12')],
    ['sun.sun', state('sun.sun', 'below_horizon')],
  ]);
  const get = (id: string) => states.get(id);
  const clock = { minutes: 23 * 60, weekday: 'fri' as const };
  assert.ok(matches({ entity: 'media_player.tv', state: ['playing', 'paused'] }, get, clock));
  assert.ok(matches({ entity: 'sensor.lux', below: 20 }, get, clock));
  assert.ok(!matches({ entity: 'sensor.lux', above: 20 }, get, clock));
  assert.ok(matches({ sun: 'down' }, get, clock));
  assert.ok(!matches({ entity: 'light.missing', state: 'on' }, get, clock));
  // A Friday-night window still matches at 01:00 on Saturday.
  assert.ok(matches({ time: { after: '22:00', before: '06:00', weekdays: ['fri'] } }, get, { minutes: 60, weekday: 'sat' }));
  assert.ok(!matches({ time: { after: '22:00', before: '06:00', weekdays: ['fri'] } }, get, { minutes: 60, weekday: 'sun' }));

  const effects = evaluate(
    {
      brightness: 90,
      night: { from: '22:30', to: '06:30' },
      rules: [{ when: [{ entity: 'media_player.tv', state: 'playing' }], then: { screensaver: 'none', brightness: 10 } }],
    },
    get,
    clock,
  );
  assert.deepEqual({ b: effects.brightness, s: effects.screensaver }, { b: 10, s: 'none' }, 'later rules win');
  assert.deepEqual(effects.active, [0, 1]);
});

test('screens may only call allowed services on entities they show', () => {
  const allowed = new Set(['light.bed', 'lock.door']);
  assert.ok(checkCall('light.bed', 'turn_on', { brightness_pct: 40 }, allowed).ok);
  assert.equal(checkCall('light.other', 'turn_on', {}, allowed).ok, false);
  assert.equal(checkCall('light.bed', 'turn_on', { flash: 'long', effect: 'x' }, allowed).ok, false);
  assert.equal(checkCall('lock.door', 'open', {}, allowed).ok, false);
  assert.equal(checkCall('light.bed', 'turn_on', { brightness_pct: { nested: 1 } }, allowed).ok, false);
});

test('compact state hides secrets and proxies pictures', () => {
  const c = compact(state('media_player.x', 'playing', { entity_picture: '/api/media_player_proxy/x?token=SECRET', access_token: 'SECRET', media_title: 'Song' }));
  assert.ok(!JSON.stringify(c).includes('SECRET'));
  assert.match(c.p ?? '', /^api\/image\/media_player\.x\?v=/);
  const camera = compact(state('camera.door', 'idle', { entity_picture: '/api/camera_proxy/camera.door?token=SECRET', access_token: 'SECRET' }));
  assert.ok(!JSON.stringify(camera).includes('SECRET'));
});

const registries: Registries = {
  areas: [{ area_id: 'bedroom', name: 'Bedroom' }],
  devices: [
    { id: 'hub', name: 'Bedroom display', name_by_user: null, area_id: 'bedroom', identifiers: [['cast', '4a1b2c3d-0000-4e5f-8a9b-0c1d2e3f4a5b']], model: null, manufacturer: null, disabled_by: null },
    { id: 'lamp', name: 'Lamp', name_by_user: null, area_id: 'bedroom', identifiers: [], model: null, manufacturer: null, disabled_by: null },
  ],
  entities: [
    { entity_id: 'media_player.bedroom_display', device_id: 'hub', area_id: null, platform: 'cast', hidden_by: null, disabled_by: null, entity_category: null, name: null },
    { entity_id: 'light.bed_left', device_id: 'lamp', area_id: null, platform: 'hue', hidden_by: null, disabled_by: null, entity_category: null, name: null },
    { entity_id: 'light.bed_right', device_id: null, area_id: 'bedroom', platform: 'hue', hidden_by: null, disabled_by: null, entity_category: null, name: null },
    { entity_id: 'switch.lamp_identify', device_id: 'lamp', area_id: null, platform: 'hue', hidden_by: null, disabled_by: null, entity_category: 'config', name: null },
    { entity_id: 'sensor.bedroom_temperature', device_id: null, area_id: 'bedroom', platform: 'x', hidden_by: null, disabled_by: null, entity_category: null, name: null },
  ],
};

test('a Hub finds its room, and the automatic layout uses it', () => {
  const room = roomForCastDevice('4a1b2c3d00004e5f8a9b0c1d2e3f4a5b', undefined, registries);
  assert.deepEqual(room, { areaId: 'bedroom', areaName: 'Bedroom', ownMediaPlayer: 'media_player.bedroom_display' });
  const states = [
    state('media_player.bedroom_display', 'off'),
    state('light.bed_left', 'on'),
    state('light.bed_right', 'off'),
    state('switch.lamp_identify', 'off'),
    state('sensor.bedroom_temperature', '20', { device_class: 'temperature' }),
    state('weather.home', 'sunny'),
  ];
  const layout = autoLayout(room, states, registries);
  assert.ok(LayoutSchema.safeParse(layout).success);
  const json = JSON.stringify(layout);
  assert.match(json, /light\.bed_left/);
  assert.match(json, /weather\.home/);
  assert.doesNotMatch(json, /lamp_identify/, 'config entities stay off the screen');
  const normalized = normalizeLayout(layout, states);
  for (const page of normalized.pages) for (const widget of page.widgets) assert.ok('size' in widget && widget.size);
});

test('config schema accepts the documented example and rejects typos', () => {
  const ok = ConfigSchema.safeParse({
    defaults: { idle_return: 60, night: { from: '22:00', to: '07:00' } },
    screens: { bedroom: { cast_id: '4a1b2c3d00004e5f8a9b0c1d2e3f4a5b', layout: 'bed' } },
    layouts: { bed: { pages: [{ id: 'home', widgets: [{ type: 'clock' }, { type: 'buttons', entities: ['light.a', { entity: 'scene.b', icon: '🌙' }] }] }] } },
  });
  assert.ok(ok.success, JSON.stringify(ok.error?.issues));
  assert.equal(ConfigSchema.safeParse({ screens: { x: { enabeld: true } } }).success, false);
  assert.equal(ConfigSchema.safeParse({ layouts: { x: { pages: [{ id: 'a', widgets: [{ type: 'clok' }] }] } } }).success, false);
  const schema = configJsonSchema() as { properties?: Record<string, unknown> };
  assert.ok(schema.properties?.layouts);
});

test('the store keeps comments when KeepCast edits the file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'keepcast-'));
  writeFileSync(join(dir, 'keepcast.yaml'), '# my notes\nscreens:\n  bed:\n    name: Bed # the one by the bed\nlayouts:\n');
  const store = new ConfigStore(dir);
  store.updateScreen('bed', { enabled: false });
  store.updateScreen('desk', { name: 'Desk', cast_id: '9f8e7d6c5b4a49388271605f4e3d2c1b' });
  const text = readFileSync(join(dir, 'keepcast.yaml'), 'utf8');
  assert.match(text, /# my notes/);
  assert.match(text, /# the one by the bed/);
  assert.equal(store.config.screens?.bed?.enabled, false);
  assert.equal(store.config.screens?.desk?.name, 'Desk');
  const bad = store.save('screens:\n  bed:\n    colour: red\n');
  assert.ok(bad.errors.length > 0);
  assert.equal(store.config.screens?.desk?.name, 'Desk', 'a bad save keeps the last good config');
  store.close();
});

test('layouts are pulled out of model answers', () => {
  const answer = 'Here you go!\n```yaml\npages:\n  - id: home\n    widgets:\n      - type: clock\n```\nEnjoy.';
  const parsed = parseLayoutAnswer(answer);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.layout?.pages[0]?.widgets[0]?.type, 'clock');
  assert.ok(parseLayoutAnswer('pages:\n  - id: home\n    widgets:\n      - type: toaster\n').errors.length > 0);
});

test('slugs', () => {
  assert.equal(slugify('Guest room - desk'), 'guest_room_desk');
  assert.equal(slugify('Kök'), 'kok');
  assert.equal(slugify('3rd floor'), '3rd_floor');
});

test('a screen without an area is matched to a room by name', async () => {
  const { areaByName } = await import('../src/layout/auto.ts');
  const reg: Registries = { ...registries, areas: [{ area_id: 'guest_room', name: 'Guest room' }, { area_id: 'kok', name: 'Kök' }] };
  assert.equal(areaByName('Guest', reg).areaId, 'guest_room');
  assert.equal(areaByName('Guest room - desk', reg).areaId, 'guest_room');
  assert.equal(areaByName('Kök display', reg).areaId, 'kok');
  assert.equal(areaByName('Hall', reg).areaId, undefined);
});
