# Contributing

Thanks for helping. The quickest way in:

```sh
git clone https://github.com/liltaket/keepcast
cd keepcast/keepcast
npm ci
npm run demo
```

`npm run demo` runs KeepCast against a made-up home and prints a dashboard
address; the panel is on `http://127.0.0.1:8129/`. Open the dashboard at
1024×600 in your browser's device toolbar to see what a Hub sees.

To try it with your own Home Assistant and Hubs:

```sh
KEEPCAST_HA_URL=http://homeassistant.local:8123 \
KEEPCAST_HA_TOKEN=<long-lived token> \
KEEPCAST_AUTO_ADD_HUBS=false \
npm start
```

With `KEEPCAST_AUTO_ADD_HUBS=false` nothing is cast until you add a screen in
the panel, which is polite if other people use the Hubs.

## Before you open a pull request

- `npm run check` passes (typecheck, tests and schema drift).
- New behaviour in the keeper, rules or service allowlist has a test.
- UI changes come with a screenshot at 1024×600; say whether you tried them
  on a real Hub.
- User-facing changes are in `keepcast/CHANGELOG.md` and the docs.

[AGENTS.md](AGENTS.md) lists the rules the code relies on. Please read it
before changing the keeper or the dashboard server.

## Reporting bugs

Use the issue form. The Hub model, the status line from the panel and the
log with `log_level: debug` usually tell the whole story.
