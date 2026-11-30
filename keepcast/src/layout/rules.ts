// Evaluates `night`, `rules` and `visible_when` against Home Assistant state.
import type { HassState } from '../ha/client.ts';
import type { Condition, Rule, Screen } from './schema.ts';

export type Effects = {
  brightness: number;
  screensaver: 'none' | 'clock' | 'black';
  theme: 'dark' | 'light';
  /** Rules currently matching, by index, so the caller can see which started. */
  active: number[];
};

export type Clock = { minutes: number; weekday: 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun' };

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** Local wall clock in a time zone. */
export function clockIn(timeZone: string, at: Date = new Date()): Clock {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '0';
  const weekday = get('weekday').toLowerCase().slice(0, 3) as Clock['weekday'];
  return { minutes: Number(get('hour')) * 60 + Number(get('minute')), weekday: WEEKDAYS.includes(weekday) ? weekday : 'mon' };
}

function toMinutes(value: string): number {
  const [h, m] = value.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** True when `minutes` lies in [after, before); the window may cross midnight. */
export function inWindow(minutes: number, after?: string, before?: string): boolean {
  const start = after === undefined ? 0 : toMinutes(after);
  const end = before === undefined ? 24 * 60 : toMinutes(before);
  if (start === end) return true;
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

export function matches(
  condition: Condition,
  state: (entityId: string) => HassState | undefined,
  clock: Clock,
): boolean {
  if ('time' in condition) {
    const { after, before, weekdays } = condition.time;
    if (weekdays && !weekdays.includes(clock.weekday)) {
      // A window that crossed midnight belongs to the day it started.
      const crosses = after !== undefined && before !== undefined && toMinutes(after) > toMinutes(before);
      if (!(crosses && clock.minutes < toMinutes(before))) return false;
      const yesterday = WEEKDAYS[(WEEKDAYS.indexOf(clock.weekday) + 6) % 7]!;
      if (!weekdays.includes(yesterday)) return false;
    }
    return inWindow(clock.minutes, after, before);
  }
  if ('sun' in condition) {
    const sun = state('sun.sun')?.state;
    if (sun === undefined) return false;
    return condition.sun === 'up' ? sun === 'above_horizon' : sun === 'below_horizon';
  }
  const entity = state(condition.entity);
  if (!entity) return false;
  const raw = condition.attribute === undefined ? entity.state : entity.attributes[condition.attribute];
  const value = raw === undefined || raw === null ? '' : String(raw);
  const list = (v: string | string[] | undefined): string[] | undefined => (v === undefined ? undefined : Array.isArray(v) ? v : [v]);
  const wanted = list(condition.state);
  if (wanted && !wanted.includes(value)) return false;
  const unwanted = list(condition.not_state);
  if (unwanted?.includes(value)) return false;
  if (condition.above !== undefined || condition.below !== undefined) {
    const number = Number(value);
    if (!Number.isFinite(number)) return false;
    if (condition.above !== undefined && !(number > condition.above)) return false;
    if (condition.below !== undefined && !(number < condition.below)) return false;
  }
  return true;
}

export function allMatch(
  conditions: Condition[] | undefined,
  state: (entityId: string) => HassState | undefined,
  clock: Clock,
): boolean {
  return (conditions ?? []).every((condition) => matches(condition, state, clock));
}

/** `night` is sugar for a rule; it comes first so explicit rules can override it. */
export function effectiveRules(screen: Pick<Screen, 'night' | 'rules'>): Rule[] {
  const rules: Rule[] = [];
  if (screen.night) {
    rules.push({
      name: 'Night',
      when: [{ time: { after: screen.night.from, before: screen.night.to } }],
      then: { brightness: screen.night.brightness ?? 25, screensaver: screen.night.screensaver ?? 'clock' },
    });
  }
  return [...rules, ...(screen.rules ?? [])];
}

export function evaluate(
  screen: Pick<Screen, 'night' | 'rules' | 'brightness' | 'theme'>,
  state: (entityId: string) => HassState | undefined,
  clock: Clock,
): Effects {
  const rules = effectiveRules(screen);
  const sunDown = state('sun.sun')?.state === 'below_horizon';
  const effects: Effects = {
    brightness: screen.brightness ?? 100,
    screensaver: 'none',
    theme: screen.theme === 'light' ? 'light' : screen.theme === 'auto' && !sunDown && state('sun.sun') ? 'light' : 'dark',
    active: [],
  };
  rules.forEach((rule, index) => {
    if (!allMatch(rule.when, state, clock)) return;
    effects.active.push(index);
    if (rule.then.brightness !== undefined) effects.brightness = rule.then.brightness;
    if (rule.then.screensaver !== undefined) effects.screensaver = rule.then.screensaver;
    if (rule.then.theme !== undefined) effects.theme = rule.then.theme;
  });
  return effects;
}

/** Entities that rules and page conditions read. */
export function conditionEntities(conditions: Condition[] | undefined): string[] {
  const out: string[] = [];
  for (const condition of conditions ?? []) {
    if ('entity' in condition) out.push(condition.entity);
    if ('sun' in condition) out.push('sun.sun');
  }
  return out;
}
