// Builds a sensible layout from what Home Assistant knows about a room, so a
// screen shows something useful the moment it is found.
import type { HassState, Registries } from '../ha/client.ts';
import type { Layout, Page, Widget } from './schema.ts';

export type RoomFacts = {
  areaId?: string;
  areaName?: string;
  /** The media_player entity of the screen itself, if Home Assistant has one. */
  ownMediaPlayer?: string;
};

const CONTROL_DOMAINS = ['light', 'switch', 'fan', 'cover', 'lock', 'input_boolean'];
const ACTION_DOMAINS = ['scene', 'script'];
const READING_CLASSES = ['temperature', 'humidity', 'carbon_dioxide', 'pm25', 'illuminance', 'power'];

/** Finds the area and media player of a Cast device by its Cast UUID. */
export function roomForCastDevice(castId: string | undefined, name: string | undefined, registries: Registries): RoomFacts {
  const devices = registries.devices.filter((device) => !device.disabled_by);
  const device =
    (castId
      ? devices.find((d) => d.identifiers.some(([domain, id]) => domain === 'cast' && id.replace(/-/g, '').toLowerCase() === castId))
      : undefined) ??
    (name ? devices.find((d) => (d.name_by_user ?? d.name)?.toLowerCase() === name.toLowerCase()) : undefined);
  if (!device) return name ? areaByName(name, registries) : {};
  const ownMediaPlayer = registries.entities.find(
    (entity) => entity.device_id === device.id && entity.entity_id.startsWith('media_player.') && !entity.disabled_by,
  )?.entity_id;
  const guessed = device.area_id ? {} : areaByName(device.name_by_user ?? device.name ?? name ?? '', registries);
  const areaId = device.area_id ?? guessed.areaId;
  const areaName = registries.areas.find((area) => area.area_id === areaId)?.name;
  return {
    ...(areaId ? { areaId } : {}),
    ...(areaName ? { areaName } : {}),
    ...(ownMediaPlayer ? { ownMediaPlayer } : {}),
  };
}

function normalize(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * A screen without an area often carries the room in its name ("Kitchen
 * display", "Bedroom"). Picks the area whose name the screen's name starts
 * with, or that starts with the screen's name; only when exactly one fits.
 */
export function areaByName(name: string, registries: Registries): RoomFacts {
  const screen = normalize(name);
  if (screen.length < 4) return {};
  const fits = registries.areas.filter((area) => {
    const room = normalize(area.name);
    return room.length >= 3 && (screen === room || screen.startsWith(`${room} `) || room.startsWith(`${screen} `) || room === screen);
  });
  if (fits.length !== 1) return {};
  return { areaId: fits[0]!.area_id, areaName: fits[0]!.name };
}

/** Entities that belong to an area, directly or through their device. */
export function entitiesInArea(areaId: string, registries: Registries): string[] {
  const deviceArea = new Map(registries.devices.map((device) => [device.id, device.area_id]));
  return registries.entities
    .filter((entity) => {
      if (entity.disabled_by || entity.hidden_by || entity.entity_category) return false;
      const area = entity.area_id ?? (entity.device_id ? deviceArea.get(entity.device_id) : null);
      return area === areaId;
    })
    .map((entity) => entity.entity_id);
}

function domainOf(entityId: string): string {
  return entityId.slice(0, entityId.indexOf('.'));
}

function usable(states: Map<string, HassState>, entityId: string): boolean {
  const state = states.get(entityId);
  return state !== undefined && state.state !== 'unavailable';
}

export function autoLayout(
  room: RoomFacts,
  allStates: HassState[],
  registries: Registries,
  /** Entities known not to work right now (e.g. cameras without a picture). */
  skip: ReadonlySet<string> = new Set(),
): Layout {
  const states = new Map(allStates.map((state) => [state.entity_id, state]));
  const hidden = new Set(
    registries.entities.filter((e) => e.hidden_by || e.disabled_by || e.entity_category).map((e) => e.entity_id),
  );
  const inArea = room.areaId ? entitiesInArea(room.areaId, registries).filter((id) => usable(states, id)) : [];
  const everywhere = allStates.map((s) => s.entity_id).filter((id) => !hidden.has(id) && usable(states, id));
  const pool = inArea.length > 0 ? inArea : [];

  const weather = everywhere.find((id) => domainOf(id) === 'weather');
  // A speaker in the room is usually what people play music on; the screen's
  // own player is the fallback.
  const players = pool.filter((id) => domainOf(id) === 'media_player' && id !== room.ownMediaPlayer);
  const media =
    players.find((id) => states.get(id)?.state === 'playing') ?? players[0] ?? room.ownMediaPlayer ?? undefined;

  const controls = pool
    .filter((id) => CONTROL_DOMAINS.includes(domainOf(id)))
    .sort((a, b) => CONTROL_DOMAINS.indexOf(domainOf(a)) - CONTROL_DOMAINS.indexOf(domainOf(b)));
  const roomScenes = pool.filter((id) => ACTION_DOMAINS.includes(domainOf(id)));
  const scenes = roomScenes.length > 0 ? roomScenes : everywhere.filter((id) => domainOf(id) === 'scene').slice(0, 6);
  const readings = pool
    .filter((id) => domainOf(id) === 'sensor')
    .filter((id) => READING_CLASSES.includes(String(states.get(id)?.attributes.device_class ?? '')))
    .slice(0, 3);
  const cameras = (pool.some((id) => domainOf(id) === 'camera' && !skip.has(id)) ? pool : everywhere).filter(
    (id) => domainOf(id) === 'camera' && !skip.has(id),
  );
  const climates = pool.filter((id) => domainOf(id) === 'climate');
  const people = everywhere.filter((id) => domainOf(id) === 'person');

  const home: Widget[] = [{ type: 'clock', size: '2x1' }];
  home.push(weather ? { type: 'weather', entity: weather, size: '2x1' } : people.length ? { type: 'people', size: '2x1' } : { type: 'clock', size: '2x1', date: true, greeting: true });
  const calendars = everywhere.filter((id) => domainOf(id) === 'calendar').slice(0, 3);
  if (media) {
    home.push({ type: 'media', entity: media, size: '2x2' });
    const buttons = [...scenes, ...controls].slice(0, 6);
    if (buttons.length) home.push({ type: 'buttons', entities: buttons, size: '2x2', columns: 2 });
    else if (readings.length) home.push({ type: 'sensors', entities: readings, size: '2x2' });
    else if (calendars.length) home.push({ type: 'calendar', entities: calendars, size: '2x2' });
    else if (people.length && weather) home.push({ type: 'people', size: '2x2' });
  } else {
    if (readings.length) home.push({ type: 'sensors', entities: readings, size: '4x1' });
    const buttons = [...scenes, ...controls].slice(0, readings.length ? 4 : 8);
    if (buttons.length) home.push({ type: 'buttons', entities: buttons, size: readings.length ? '4x1' : '4x2', columns: 4 });
  }

  const pages: Page[] = [{ id: 'home', name: room.areaName ?? 'Home', widgets: home }];

  // A second page for the room itself: thermostats first, then a tile for
  // every light and switch, filling the 4x3 grid.
  const thermostats = climates.slice(0, 2);
  const tiles = controls.slice(0, 12 - thermostats.length * 2);
  if (tiles.length + thermostats.length > 0 && (tiles.length > 2 || thermostats.length > 0)) {
    pages.push({
      id: 'room',
      name: 'Lights',
      widgets: [
        ...thermostats.map((entity): Widget => ({ type: 'climate', entity, size: '1x2' })),
        ...tiles.map((entity): Widget => ({ type: 'entity', entity })),
      ],
    });
  }
  const shown = cameras.slice(0, 4);
  if (shown.length === 1) {
    pages.push({ id: 'cameras', name: 'Camera', widgets: [{ type: 'camera', entity: shown[0]!, size: '4x3' }] });
  } else {
    for (let index = 0; index < shown.length; index += 2) {
      const pair = shown.slice(index, index + 2);
      pages.push({
        id: index === 0 ? 'cameras' : `cameras-${index / 2 + 1}`,
        name: index === 0 ? 'Cameras' : `Cameras ${index / 2 + 1}`,
        widgets: pair.map((entity): Widget => ({ type: 'camera', entity, size: pair.length === 1 ? '4x3' : '2x3' })),
      });
    }
  }
  return { pages };
}
