# Working on KeepCast

Instructions for coding agents and anyone new to the code. Read
[docs/how-it-works.md](docs/how-it-works.md) first.

## Layout

- The repository is a Home Assistant app repository: `repository.yaml` at the
  root, the app in `keepcast/` (`config.yaml`, `Dockerfile`, `DOCS.md`).
- `keepcast/src/` is TypeScript that Node 24 runs directly (type stripping).
  There is no build step. Only erasable syntax is allowed: no `enum`, no
  `namespace`, no constructor parameter properties; import local files with
  their `.ts` extension and types with `import type`.
- `keepcast/web/hub/` runs on the Nest Hub and `keepcast/web/panel/` in the
  Home Assistant panel. Both are plain JavaScript files served as they are.
- `schema/keepcast.schema.json` is generated from
  `keepcast/src/layout/schema.ts`. Never edit it by hand.

## Commands (run in `keepcast/`)

```sh
npm ci
npm run check      # typecheck + tests + schema drift; must pass before a PR
npm run demo       # the whole app against a made-up home, no Hub needed
npm run schema     # regenerate the JSON Schema after changing schema.ts
node scripts/screenshot.ts <url> out.png   # screenshot with local Chrome
```

`npm run demo` prints a dashboard URL and serves the panel on
`http://127.0.0.1:8129/`.

## Rules that must stay true

- **Never interrupt people.** The keeper must not cast over another app or
  over a DashCast session it did not start, except on an explicit user action
  (`recast` with `interrupt`). Any change to `cast/keeper.ts` needs a test in
  `test/keeper.test.ts`.
- **The Hub never gets a Home Assistant token.** Screens talk only to
  KeepCast. Service calls go through `checkCall` in `server/compact.ts`:
  entity in the screen's layout, service and data keys on the allowlist.
  Widening the allowlist needs a reason in the PR.
- **Screens get only what they show.** State events, pictures and extras are
  filtered per screen.
- **The Hub is slow.** No frameworks, no `backdrop-filter`, no large blurs,
  animate only `transform` and `opacity`, update only the widgets an entity
  touches. Check the frame rate the page reports in the panel.
- **`keepcast.yaml` belongs to the user.** Edit it through `ConfigStore`
  (which keeps comments) and never rewrite it wholesale.
- **Docs are tested.** Every YAML block in `README.md`, `docs/` and
  `examples/` that starts with `defaults:`, `screens:` or `layouts:` is
  validated by `test/docs.test.ts`.

## Adding a widget

1. Add it to `WidgetSchema` and `DEFAULT_SIZES` in `src/layout/schema.ts`,
   with a `.describe()` for each option (the AI prompt and editors use them).
2. Return its entities from `widgetEntities` if it is not `entity`/`entities`
   based, and its data source from `extras.ts` if it needs more than states.
3. Render it in `WIDGETS` in `web/hub/hub.js`, styles in `hub.css`.
4. Describe it in `WIDGET_GUIDE` (`src/ai.ts`) and `docs/widgets.md`.
5. `npm run schema && npm run check`, and add it to the demo home if it
   needs demo data.

## Style

Plain, specific English in UI text and docs. Comments explain why, not what.
