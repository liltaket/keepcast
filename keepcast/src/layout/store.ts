// keepcast.yaml on disk: loaded, validated, watched for hand edits, and
// edited in place (comments survive) when KeepCast itself changes something.
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { parseDocument, isMap, type Document } from 'yaml';
import { ConfigSchema, formatIssues, type Config, type Screen } from './schema.ts';

export const SCHEMA_URL = 'https://raw.githubusercontent.com/liltaket/keepcast/main/schema/keepcast.schema.json';

const STARTER = `# yaml-language-server: $schema=${SCHEMA_URL}
#
# KeepCast configuration. Edit it here, in the KeepCast panel, or with any
# editor: changes apply to the screens within a second, no restart needed.
# Reference: https://github.com/liltaket/keepcast/blob/main/docs/configuration.md

defaults:
  layout: auto        # build a layout from each screen's room; or name one under "layouts"
  idle_return: 60     # seconds without a touch before going back to the first page
  theme: dark
  night:
    from: "22:30"
    to: "06:30"
    brightness: 25
    screensaver: clock

# Screens are added here automatically when KeepCast finds them.
screens:

# Your own layouts. In the panel, "Customize" copies a screen's automatic
# layout here so you can change it.
layouts:
`;

export type StoreEvents = { change: [Config] };

export class ConfigStore extends EventEmitter<StoreEvents> {
  readonly path: string;
  private current: Config = {};
  private lastText = '';
  private _errors: string[] = [];
  private watcher: FSWatcher | undefined;
  private debounce: ReturnType<typeof setTimeout> | undefined;
  private readonly log: (level: 'info' | 'warn', message: string) => void;

  constructor(dir: string, log?: ConfigStore['log']) {
    super();
    this.path = join(dir, 'keepcast.yaml');
    this.log = log ?? (() => undefined);
    mkdirSync(dir, { recursive: true });
    if (!existsSync(this.path)) writeAtomic(this.path, STARTER);
    this.reload();
  }

  get config(): Config {
    return this.current;
  }

  /** Problems with the file as it is on disk; the last good config stays in use. */
  get errors(): string[] {
    return this._errors;
  }

  text(): string {
    return this.lastText;
  }

  watch(): void {
    if (this.watcher) return;
    try {
      this.watcher = watch(dirname(this.path), (_event, file) => {
        if (file && file !== 'keepcast.yaml') return;
        if (this.debounce) clearTimeout(this.debounce);
        this.debounce = setTimeout(() => this.reload(), 300);
      });
    } catch {
      // Watching is a convenience; the panel saves through the store anyway.
    }
  }

  close(): void {
    this.watcher?.close();
    if (this.debounce) clearTimeout(this.debounce);
  }

  /** Validates text without saving. Returns problems, empty when fine. */
  validate(text: string): { config?: Config; errors: string[] } {
    const doc = parseDocument(text, { prettyErrors: true });
    if (doc.errors.length) return { errors: doc.errors.map((e) => e.message) };
    const js = (doc.toJS() ?? {}) as Record<string, unknown>;
    // "screens:" with nothing under it is fine.
    for (const key of ['defaults', 'screens', 'layouts']) if (js[key] === null) delete js[key];
    const parsed = ConfigSchema.safeParse(js);
    if (!parsed.success) return { errors: formatIssues(parsed.error) };
    return { config: parsed.data, errors: [] };
  }

  /** Replaces the whole file (the panel's editor). */
  save(text: string): { errors: string[] } {
    const result = this.validate(text);
    if (!result.config) return { errors: result.errors };
    writeAtomic(this.path, text);
    this.apply(text);
    return { errors: [] };
  }

  /** Changes one screen's fields, keeping the rest of the file as written. */
  updateScreen(id: string, patch: Partial<Screen>): { errors: string[] } {
    return this.edit((doc) => {
      if (!isMap(doc.get('screens'))) doc.set('screens', doc.createNode({}));
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) doc.deleteIn(['screens', id, key]);
        else doc.setIn(['screens', id, key], value);
      }
    });
  }

  /** Sets (or with `undefined` removes) one value anywhere in the file. */
  setIn(path: string[], value: unknown): { errors: string[] } {
    return this.edit((doc) => {
      if (value === undefined) doc.deleteIn(path);
      else {
        for (let depth = 1; depth < path.length; depth += 1) {
          const parent = path.slice(0, depth);
          if (!isMap(doc.getIn(parent))) doc.setIn(parent, doc.createNode({}));
        }
        doc.setIn(path, doc.createNode(value));
      }
    });
  }

  private edit(change: (doc: Document) => void): { errors: string[] } {
    const doc = parseDocument(this.lastText || STARTER);
    change(doc);
    const text = doc.toString();
    const result = this.validate(text);
    if (!result.config) {
      this.log('warn', `Could not change keepcast.yaml: ${result.errors.join('; ')}`);
      return { errors: result.errors };
    }
    writeAtomic(this.path, text);
    this.apply(text);
    return { errors: [] };
  }

  private reload(): void {
    let text: string;
    try {
      text = readFileSync(this.path, 'utf8');
    } catch (error) {
      this._errors = [`Cannot read ${this.path}: ${(error as Error).message}`];
      return;
    }
    if (text === this.lastText) return;
    const result = this.validate(text);
    if (!result.config) {
      this._errors = result.errors;
      this.lastText = text;
      this.log('warn', `keepcast.yaml has problems, keeping the last good version:\n  ${result.errors.join('\n  ')}`);
      this.emit('change', this.current);
      return;
    }
    this.apply(text);
    this.log('info', 'Loaded keepcast.yaml.');
  }

  private apply(text: string): void {
    const result = this.validate(text);
    if (!result.config) return;
    this.current = result.config;
    this.lastText = text;
    this._errors = [];
    this.emit('change', this.current);
  }
}

export type StateFile = {
  tokens: Record<string, string>;
  sessions: Record<string, string>;
  previewToken: string;
};

/** Private runtime state in the app's data directory (tokens, sessions). */
export class StateStore {
  private readonly path: string;
  private data: StateFile;

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true });
    this.path = join(dir, 'state.json');
    let loaded: Partial<StateFile> = {};
    try {
      loaded = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<StateFile>;
    } catch {
      // First start.
    }
    this.data = {
      tokens: loaded.tokens ?? {},
      sessions: loaded.sessions ?? {},
      previewToken: loaded.previewToken ?? newToken(),
    };
    this.flush();
  }

  /** The secret path segment of a screen's dashboard URL. */
  tokenFor(screenId: string): string {
    let token = this.data.tokens[screenId];
    if (!token) {
      token = newToken();
      this.data.tokens[screenId] = token;
      this.flush();
    }
    return token;
  }

  /** Forgets tokens of screens that left the config, so re-adding one gives it a new address. */
  prune(keep: ReadonlySet<string>): void {
    let changed = false;
    for (const id of Object.keys(this.data.tokens)) {
      if (!keep.has(id)) {
        delete this.data.tokens[id];
        delete this.data.sessions[id];
        changed = true;
      }
    }
    if (changed) this.flush();
  }

  screenForToken(token: string): string | undefined {
    for (const [id, value] of Object.entries(this.data.tokens)) if (value === token) return id;
    return undefined;
  }

  get previewToken(): string {
    return this.data.previewToken;
  }

  session(screenId: string): string | undefined {
    return this.data.sessions[screenId];
  }

  setSession(screenId: string, sessionId: string | undefined): void {
    if (this.data.sessions[screenId] === sessionId) return;
    if (sessionId) this.data.sessions[screenId] = sessionId;
    else delete this.data.sessions[screenId];
    this.flush();
  }

  private flush(): void {
    writeAtomic(this.path, `${JSON.stringify(this.data, null, 2)}\n`, 0o600);
  }
}

function newToken(): string {
  return randomBytes(18).toString('base64url');
}

function writeAtomic(path: string, text: string, mode = 0o644): void {
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, text, { mode });
  renameSync(temp, path);
}
