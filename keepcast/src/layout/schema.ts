// The keepcast.yaml format. Every field has a description: the JSON Schema
// generated from this file powers editor autocompletion and the AI prompt.
import { z } from 'zod';

const entityId = z
  .string()
  .regex(/^[a-z_]+\.[a-z0-9_]+$/, 'Expected an entity id such as light.kitchen')
  .describe('A Home Assistant entity id, e.g. light.kitchen');

const clockTime = z
  .string()
  .regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'Expected a time such as 22:30')
  .describe('Local time as HH:MM (24-hour)');

const size = z
  .string()
  .regex(/^[1-6]x[1-4]$/, 'Expected COLUMNSxROWS such as 2x1')
  .describe('Grid cells the widget covers, as COLUMNSxROWS. The default page grid is 4x3.');

const entityRef = z.union([
  entityId,
  z
    .object({
      entity: entityId,
      name: z.string().max(40).optional().describe('Label shown instead of the friendly name'),
      icon: z.string().max(40).optional().describe('An emoji or a short symbol shown on the button'),
    })
    .strict(),
]);

export const ConditionSchema = z
  .union([
    z
      .object({
        entity: entityId,
        state: z.union([z.string(), z.array(z.string())]).optional().describe('Matches when the state equals this value (or any listed value)'),
        not_state: z.union([z.string(), z.array(z.string())]).optional().describe('Matches when the state is not this value'),
        above: z.number().optional().describe('Matches when the numeric state is above this'),
        below: z.number().optional().describe('Matches when the numeric state is below this'),
        attribute: z.string().optional().describe('Compare this attribute instead of the state'),
      })
      .strict(),
    z
      .object({
        time: z
          .object({
            after: clockTime.optional(),
            before: clockTime.optional(),
            weekdays: z.array(z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])).optional(),
          })
          .strict(),
      })
      .strict()
      .describe('Matches inside a daily time window; the window may cross midnight'),
    z.object({ sun: z.enum(['up', 'down']) }).strict().describe('Matches when sun.sun is above or below the horizon'),
  ])
  .describe('One condition. A list of conditions matches when all of them match.');

const conditions = z.array(ConditionSchema).min(1);

export const RuleSchema = z
  .object({
    name: z.string().max(60).optional().describe('Shown in the panel and in logs'),
    when: conditions,
    then: z
      .object({
        page: z.string().optional().describe('Go to this page id when the rule starts matching'),
        brightness: z.number().int().min(0).max(100).optional().describe('Dim the dashboard to this percent while matching'),
        screensaver: z.enum(['none', 'clock', 'black']).optional().describe('Cover the dashboard while matching; a tap lifts it for a minute'),
        theme: z.enum(['dark', 'light']).optional(),
      })
      .strict(),
  })
  .strict()
  .describe('While every condition in `when` holds, `then` applies. Later rules win when they set the same thing.');

const common = {
  size: size.optional(),
  title: z.string().max(40).optional().describe('Optional heading shown on the widget'),
};

export const WidgetSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('clock'),
      ...common,
      seconds: z.boolean().optional(),
      date: z.boolean().optional().describe('Show the date under the time (default true)'),
      greeting: z.boolean().optional().describe('Show "Good morning" etc.'),
    })
    .strict()
    .describe('Large clock and date. Default size 2x1.'),
  z
    .object({
      type: z.literal('weather'),
      ...common,
      entity: entityId.optional().describe('A weather.* entity; the first one found when omitted'),
      forecast: z.number().int().min(0).max(7).optional().describe('Days of forecast to show (default 4)'),
    })
    .strict()
    .describe('Current conditions and a daily forecast. Default size 2x1.'),
  z
    .object({
      type: z.literal('media'),
      ...common,
      entity: entityId.describe('A media_player.* entity'),
      volume: z.boolean().optional().describe('Show the volume control (default true)'),
      sources: z.array(z.string()).optional().describe('Source buttons to offer, by source name'),
    })
    .strict()
    .describe('Now playing with artwork, controls and volume. The card takes its colours from the cover. Default size 2x2.'),
  z
    .object({
      type: z.literal('entity'),
      ...common,
      entity: entityId,
      name: z.string().max(40).optional(),
      icon: z.string().max(40).optional(),
      tap: z.enum(['auto', 'toggle', 'details', 'none']).optional().describe('auto: toggle lights/switches, run scenes/scripts, open details for the rest'),
    })
    .strict()
    .describe('One tile for any entity. Hold a light for brightness and colour. Default size 1x1.'),
  z
    .object({
      type: z.literal('buttons'),
      ...common,
      entities: z.array(entityRef).min(1).max(24),
      columns: z.number().int().min(1).max(6).optional(),
    })
    .strict()
    .describe('A block of buttons: scenes, scripts, lights, switches, covers, locks. Default size 2x1.'),
  z
    .object({
      type: z.literal('sensors'),
      ...common,
      entities: z.array(entityRef).min(1).max(8),
    })
    .strict()
    .describe('Big readings side by side, e.g. temperature, humidity, CO2. Default size 2x1.'),
  z
    .object({
      type: z.literal('camera'),
      ...common,
      entity: entityId.describe('A camera.* entity'),
      refresh: z.number().int().min(1).max(600).optional().describe('Seconds between snapshots (default 5)'),
      fit: z.enum(['cover', 'contain']).optional(),
    })
    .strict()
    .describe('A camera snapshot that refreshes. Tap for full screen. Default size 2x2.'),
  z
    .object({ type: z.literal('climate'), ...common, entity: entityId.describe('A climate.* entity') })
    .strict()
    .describe('Thermostat with current and target temperature. Default size 1x2.'),
  z
    .object({
      type: z.literal('calendar'),
      ...common,
      entities: z.array(entityId).min(1).max(8).describe('calendar.* entities'),
      days: z.number().int().min(1).max(14).optional().describe('Days ahead to list (default 3)'),
    })
    .strict()
    .describe('Upcoming events. Default size 2x2.'),
  z
    .object({
      type: z.literal('people'),
      ...common,
      entities: z.array(entityId).optional().describe('person.* entities; all people when omitted'),
    })
    .strict()
    .describe('Who is home. Default size 2x1.'),
  z
    .object({
      type: z.literal('text'),
      ...common,
      template: z.string().max(4000).describe('A Home Assistant template; **bold** and line breaks are kept'),
      align: z.enum(['start', 'center']).optional(),
      font: z.enum(['small', 'medium', 'large']).optional(),
    })
    .strict()
    .describe('Any text from a Home Assistant template. Default size 2x1.'),
  z.object({ type: z.literal('spacer'), size: size.optional() }).strict().describe('Empty space.'),
]);

export const PageSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/).describe('Short id used by rules and automations'),
    name: z.string().max(30).optional(),
    grid: z.string().regex(/^[2-6]x[2-4]$/).optional().describe('COLUMNSxROWS (default 4x3)'),
    visible_when: conditions.optional().describe('Only show this page while all conditions hold'),
    widgets: z.array(WidgetSchema).max(24),
  })
  .strict();

export const LayoutSchema = z
  .object({
    pages: z.array(PageSchema).min(1).max(12),
  })
  .strict();

const behaviour = {
  layout: z.string().optional().describe('Name of a layout under `layouts`, or "auto" to build one from the screen\'s area'),
  idle_return: z.number().int().min(0).max(3600).optional().describe('Seconds without a touch before returning to the first page; 0 = never (default 60)'),
  theme: z.enum(['dark', 'light', 'auto']).optional().describe('auto follows the sun (default dark)'),
  brightness: z.number().int().min(5).max(100).optional().describe('Base brightness of the dashboard in percent (default 100)'),
  night: z
    .object({
      from: clockTime,
      to: clockTime,
      brightness: z.number().int().min(0).max(100).optional().describe('Default 25'),
      screensaver: z.enum(['none', 'clock', 'black']).optional().describe('Default clock'),
    })
    .strict()
    .optional()
    .describe('Shortcut for a time rule: dim and show a calm clock at night'),
  rules: z.array(RuleSchema).max(30).optional(),
  clock: z.enum(['24h', '12h']).optional(),
  language: z.string().max(10).optional().describe('e.g. en, sv, de; defaults to the Home Assistant language'),
};

export const ScreenSchema = z
  .object({
    name: z.string().max(60).optional(),
    cast_id: z.string().regex(/^[0-9a-f]{32}$/).optional().describe('Cast UUID; filled in automatically from discovery'),
    host: z.string().max(253).optional().describe('Fixed IP address or hostname; normally found automatically'),
    enabled: z.boolean().optional().describe('false: KeepCast leaves this screen alone (default true)'),
    mode: z.enum(['dashboard', 'url']).optional().describe('dashboard: the KeepCast dashboard; url: any web page (default dashboard)'),
    url: z.string().url().optional().describe('The page to keep on screen in url mode'),
    reload_minutes: z.number().int().min(0).max(1440).optional().describe('url mode: reload the page this often; 0 = never'),
    area: z.string().optional().describe('Home Assistant area id used by the auto layout; detected from the Cast device'),
    ...behaviour,
  })
  .strict();

export const ConfigSchema = z
  .object({
    defaults: z.object(behaviour).strict().nullish().describe('Behaviour for every screen unless the screen sets its own'),
    screens: z.record(z.string().regex(/^[a-z0-9][a-z0-9_]{0,40}$/), ScreenSchema).nullish().describe('Your screens, by an id you choose. Found screens are added automatically.'),
    layouts: z.record(z.string().regex(/^[a-z0-9][a-z0-9_-]{0,40}$/), LayoutSchema).nullish().describe('Named layouts that screens can use'),
  })
  .strict();

export type Condition = z.infer<typeof ConditionSchema>;
export type Rule = z.infer<typeof RuleSchema>;
export type Widget = z.infer<typeof WidgetSchema>;
export type WidgetType = Widget['type'];
export type Page = z.infer<typeof PageSchema>;
export type Layout = z.infer<typeof LayoutSchema>;
export type Screen = z.infer<typeof ScreenSchema>;
export type Config = z.infer<typeof ConfigSchema>;

export const DEFAULT_SIZES: Record<WidgetType, string> = {
  clock: '2x1',
  weather: '2x1',
  media: '2x2',
  entity: '1x1',
  buttons: '2x1',
  sensors: '2x1',
  camera: '2x2',
  climate: '1x2',
  calendar: '2x2',
  people: '2x1',
  text: '2x1',
  spacer: '1x1',
};

/** Entity ids a widget reads or controls; also the allowlist for its actions. */
export function widgetEntities(widget: Widget): string[] {
  const refs: string[] = [];
  const add = (ref: unknown): void => {
    if (typeof ref === 'string') refs.push(ref);
    else if (ref && typeof ref === 'object' && 'entity' in ref) refs.push(String((ref as { entity: string }).entity));
  };
  if ('entity' in widget && widget.entity) add(widget.entity);
  if ('entities' in widget && widget.entities) for (const ref of widget.entities) add(ref);
  return refs;
}

export function configJsonSchema(): unknown {
  return z.toJSONSchema(ConfigSchema, { target: 'draft-2020-12', unrepresentable: 'any' });
}

/** Formats zod issues as `path: message` lines for people. */
export function formatIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => `${issue.path.length ? issue.path.join('.') : '(root)'}: ${issue.message}`);
}
