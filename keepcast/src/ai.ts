// Layout help from a language model. Two ways in:
// 1. "Copy prompt": a self-contained prompt with the format, the widgets and
//    this home's entities, for any chat assistant.
// 2. "Generate": the same prompt sent to Home Assistant's own AI Task
//    (ai_task.generate_data), using whichever model the user set up there.
import { parseDocument, stringify } from 'yaml';
import type { Hass, HassState } from './ha/client.ts';
import { LayoutSchema, formatIssues, type Layout } from './layout/schema.ts';

const USEFUL_DOMAINS = new Set([
  'light', 'switch', 'fan', 'cover', 'lock', 'climate', 'media_player', 'camera', 'scene', 'script',
  'sensor', 'binary_sensor', 'weather', 'person', 'calendar', 'input_boolean', 'vacuum', 'button',
  'input_button', 'select', 'input_select', 'number', 'input_number', 'automation',
]);

export const WIDGET_GUIDE = `Widgets (type: default size, purpose):
- clock: 2x1. Time and date. Options: seconds, date, greeting.
- weather: 2x1. Current weather and forecast. Options: entity (weather.*), forecast (days 0-7).
- media: 2x2. Now playing with artwork, controls, volume. entity: media_player.*. Options: volume, sources (list of source names).
- entity: 1x1. One tile for any entity. Tap toggles lights/switches, runs scenes/scripts. Options: name, icon (emoji), tap (auto|toggle|details|none).
- buttons: 2x1. Several buttons in one block. entities: list of ids or {entity, name, icon}. Options: columns.
- sensors: 2x1. Big readings side by side. entities: list (max 8).
- camera: 2x2. Snapshot that refreshes. entity: camera.*. Options: refresh (seconds), fit (cover|contain).
- climate: 1x2. Thermostat. entity: climate.*.
- calendar: 2x2. Upcoming events. entities: calendar.* list. Options: days.
- people: 2x1. Who is home. Options: entities (person.*).
- text: 2x1. A Home Assistant template. template: "...". Options: align (start|center), font (small|medium|large).
- spacer: 1x1. Empty space.
Every widget accepts size ("COLUMNSxROWS") and title.`;

export const FORMAT_GUIDE = `A layout is YAML:
pages:            # 1-12 pages; people swipe between them
  - id: home      # lowercase id
    name: Home
    grid: 4x3     # optional, default 4 columns x 3 rows; the screen is 1024x600
    visible_when: # optional: only show the page while all conditions hold
      - entity: media_player.kitchen
        state: playing
    widgets:      # placed left to right, top to bottom; sizes must fit the grid
      - type: clock
        size: 2x1
Conditions: {entity, state | not_state | above | below, attribute?}, {time: {after: "HH:MM", before: "HH:MM", weekdays: [mon..sun]}}, {sun: up|down}.
Design guidance: the screen is small and seen from across a room. Prefer few, large widgets. Put what people touch most on the first page. Do not exceed the grid: the cells used by all widgets on a page must fit in COLUMNS*ROWS.`;

export function entityCatalog(states: HassState[], areaOf: (entityId: string) => string | undefined, limit = 400): string {
  const rows = states
    .filter((state) => USEFUL_DOMAINS.has(state.entity_id.split('.')[0] ?? ''))
    .filter((state) => state.state !== 'unavailable')
    .map((state) => {
      const name = String(state.attributes.friendly_name ?? '');
      const cls = state.attributes.device_class ? ` [${String(state.attributes.device_class)}]` : '';
      const area = areaOf(state.entity_id);
      return `${state.entity_id} | ${name}${cls}${area ? ` | area: ${area}` : ''}`;
    })
    .sort();
  const shown = rows.slice(0, limit);
  return shown.join('\n') + (rows.length > limit ? `\n(… ${rows.length - limit} more not listed)` : '');
}

export function buildPrompt(input: {
  request: string;
  screenName: string;
  area?: string;
  current?: Layout;
  catalog: string;
}): string {
  return [
    'You design dashboards for KeepCast, which shows Home Assistant on a Google Nest Hub (1024x600 touch screen).',
    `Screen: "${input.screenName}"${input.area ? ` in the area "${input.area}"` : ''}.`,
    '',
    FORMAT_GUIDE,
    '',
    WIDGET_GUIDE,
    '',
    'Entities available in this home (entity_id | name | area). Use only these ids:',
    input.catalog,
    '',
    input.current ? `The current layout:\n${stringify(input.current)}` : 'There is no layout yet.',
    '',
    `Request: ${input.request || 'Make a good everyday layout for this screen.'}`,
    '',
    'Answer with only the YAML of the new layout (starting with "pages:"), inside one ```yaml code block.',
  ].join('\n');
}

/** Pulls a layout out of a model's answer and validates it. */
export function parseLayoutAnswer(answer: string): { layout?: Layout; yaml: string; errors: string[] } {
  const fenced = /```(?:ya?ml)?\s*\n([\s\S]*?)```/i.exec(answer);
  let text = (fenced?.[1] ?? answer).trim();
  const start = text.indexOf('pages:');
  if (start > 0) text = text.slice(start);
  const doc = parseDocument(text);
  if (doc.errors.length) return { yaml: text, errors: doc.errors.map((e) => e.message) };
  const parsed = LayoutSchema.safeParse(doc.toJS());
  if (!parsed.success) return { yaml: text, errors: formatIssues(parsed.error) };
  return { layout: parsed.data, yaml: stringify(parsed.data), errors: [] };
}

/** AI Task entities set up in Home Assistant (ai_task.*). */
export function aiAgents(hass: Hass): { entity_id: string; name: string }[] {
  return hass
    .states()
    .filter((state) => state.entity_id.startsWith('ai_task.'))
    .map((state) => ({ entity_id: state.entity_id, name: String(state.attributes.friendly_name ?? state.entity_id) }));
}

export async function generateWithHass(hass: Hass, agent: string | undefined, prompt: string): Promise<string> {
  const response = (await hass.callService(
    'ai_task',
    'generate_data',
    { task_name: 'KeepCast layout', instructions: prompt, ...(agent ? { entity_id: agent } : {}) },
    true,
  )) as { data?: unknown } | undefined;
  const data = response?.data;
  if (typeof data === 'string') return data;
  if (data && typeof data === 'object') return stringify(data);
  throw new Error('The AI task returned no text');
}
