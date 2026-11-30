# How it works

```
 Home Assistant ──WebSocket──▶ KeepCast ──Cast V2 (port 8009)──▶ Nest Hub
        ▲                       │   ▲                              │
        └──── service calls ────┘   └──── dashboard page (HTTP) ◀──┘
```

KeepCast is one Node.js process with four parts.

## 1. Finding screens

KeepCast listens for `_googlecast._tcp` on mDNS. Each answer carries the
device's Cast UUID, model and name. Models called Nest Hub are added to
`keepcast.yaml` automatically (unless `auto_add_hubs` is off); other devices
with a screen are offered in the panel. Groups and speakers are ignored.

The Cast UUID also identifies the Hub in Home Assistant's device registry,
which is how KeepCast learns the Hub's area and builds a layout for it.

## 2. Keeping the dashboard on screen

KeepCast does not need its own registered Cast app. It launches
[DashCast](https://github.com/madmod/dashcast), a public receiver that opens
a web page, and sends it the screen's dashboard address with `force` set, so
the page replaces the receiver instead of sitting in a frame.

Every ten seconds the keeper reads the receiver status and decides:

| The Hub shows | KeepCast |
|---|---|
| Another app (YouTube, Spotify, a photo cast) | Steps aside. After the app ends, waits until the screen has been free for 90 s. |
| DashCast started by someone else | Steps aside the same way. It never takes over another DashCast page unless you press **Show now**. |
| Its own DashCast session, and the page checked in recently | Nothing to do. |
| Its own session, but the page stopped checking in | Waits 30 s, then reloads it. |
| The ambient screen | Looks again 3 s later (a Hub is briefly idle while one app replaces another) and then casts. |
| Nothing: the Hub does not answer | Backs off from 10 s up to 2 min between attempts. |

The page checks in every ten seconds and reports which page it is on, its
size and its frame rate. That check-in, not the Cast status, is what tells
KeepCast the dashboard really is on screen.

After a restart KeepCast remembers its sessions, and a page that checks in
from a running session is adopted instead of cast again.

## 3. Serving the dashboard

Each screen gets a random 24-character address on the dashboard port:
`http://<keepcast-host>:8128/s/<secret>/`. The Hub loads plain HTML, CSS
and JavaScript (no framework, no build step) and then:

- reads a snapshot of the entities its layout uses;
- receives changes as server-sent events, only for those entities;
- calls services through KeepCast, which checks that the entity is in the
  screen's layout and that the service is on a short list for its domain
  (`light.turn_on` with brightness and colour, `lock.unlock`, `media_player`
  controls and so on);
- loads covers and camera snapshots through KeepCast, which fetches them
  from Home Assistant with its own token.

The Hub never holds a Home Assistant token, and a leaked dashboard address
can only do what that screen's buttons do.

## 4. Talking to Home Assistant

As an app, KeepCast uses the Supervisor's token and the internal
`ws://supervisor/core/websocket` address. It keeps one connection, mirrors
the states and the area, device and entity registries, and reconnects with
backoff. Forecasts, calendar events and templates are fetched once per
source and shared by all screens that show them.

With an MQTT broker, it publishes MQTT discovery for each screen and listens
for commands; without one, the `keepcast_command` event does the same.

## The code

```
keepcast/src/
  main.ts            wiring and the two HTTP servers
  options.ts         app options and environment variables
  screens.ts         joins config, discovery, Home Assistant and the keeper
  extras.ts          forecasts, calendars and templates
  ai.ts              prompt building and AI Task calls
  cast/dashcast.ts   Cast V2 + DashCast
  cast/keeper.ts     the keep-alive state machine
  cast/discovery.ts  mDNS
  ha/client.ts       Home Assistant WebSocket client
  ha/mqtt.ts         MQTT discovery entities
  ha/demo.ts         the demo home
  layout/            schema, store, automatic layouts, rules
  server/            dashboard and panel HTTP APIs
keepcast/web/hub/    the dashboard (runs on the Hub)
keepcast/web/panel/  the panel (runs in Home Assistant)
```
