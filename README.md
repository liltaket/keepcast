<p align="center">
  <img src="docs/images/icon@2x.png" width="96" alt="" />
</p>

<h1 align="center">KeepCast</h1>

<p align="center">
  <b>Home Assistant on every Google Nest Hub. Found automatically, kept on screen, made for touch.</b>
</p>

<p align="center">
  <a href="https://github.com/liltaket/keepcast/releases"><img src="https://img.shields.io/github/v/release/liltaket/keepcast?include_prereleases&label=release" alt="Release" /></a>
  <img src="https://img.shields.io/badge/Home%20Assistant-app-41bdf5" alt="Home Assistant app" />
  <a href="LICENSE"><img src="https://img.shields.io/github/license/liltaket/keepcast" alt="MIT license" /></a>
</p>

<p align="center">
  <img src="docs/images/hero.png" alt="A Nest Hub showing the KeepCast dashboard: clock, weather, the music that is playing with colours from its cover, scenes and lights" />
</p>

KeepCast is a Home Assistant app (formerly called add-on). Install it, and every
Nest Hub in your home starts showing a fast dashboard built from the room it
stands in. It stays there: KeepCast checks every screen every ten seconds,
brings the dashboard back after the Hub times out, and politely steps aside
while someone casts a video or music.

<p align="center">
  <a href="https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fliltaket%2Fkeepcast">
    <img src="https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg" alt="Add the KeepCast repository to your Home Assistant" />
  </a>
</p>

## Why

Putting Home Assistant on a Nest Hub has always meant a pile of workarounds:
a cast that ends after ten minutes, a recast automation per Hub, a login
screen that appears on the Hub, desktop dashboards squeezed onto a 7-inch
screen, and a script that fights you when you cast music.

KeepCast replaces all of that with one app:

- **Finds your Hubs.** Nest Hubs on your network are found over mDNS and show
  the dashboard within seconds. Chromecasts and TVs can be added with one click.
- **Keeps them on.** If the Hub returns to its photo frame, KeepCast casts
  again. If the page freezes, it reloads it. If you cast YouTube or Spotify,
  it waits until the screen has been free for 90 seconds.
- **Knows the room.** The automatic layout uses the Hub's area in Home
  Assistant: its lights, scenes, speaker, climate and cameras. Hubs without an
  area are matched by name ("Kitchen display" → Kitchen).
- **Made for a 7-inch touch screen.** Large type you can read from bed,
  swipe between pages, hold a light for brightness and colour. Music takes its
  colours from the album cover. Measured at 60 fps on a Nest Hub.
- **Calm at night.** Dim the dashboard or show a slowly moving clock between
  set times, or under any condition you like.
- **No login on the Hub.** The Hub never sees a Home Assistant token. Each
  screen has its own secret address and may only control the entities it
  shows.
- **Part of Home Assistant.** Each screen becomes a device with a switch,
  page selector, brightness and buttons (when you have an MQTT broker), and
  every automation can send commands such as "show the doorbell camera for 30
  seconds".
- **AI-friendly.** Describe the dashboard you want and let the AI in your
  Home Assistant write the layout, or copy a ready-made prompt to any AI chat.
  The YAML has a JSON Schema, so editors autocomplete it.

## What it looks like

| | |
|---|---|
| ![Home page with clock, weather, music and scenes](docs/images/dashboard-home.png) | ![Lights with the brightness and colour sheet](docs/images/dashboard-lights.png) |
| **Home**: built from the Hub's room. The music card is tinted by the cover. | **Hold a light** for brightness and white tones. Tiles glow in the lamp's colour. |
| ![A light theme with people, calendar and readings](docs/images/dashboard-light.png) | ![Night clock](docs/images/dashboard-night.png) |
| **Your own layout** in the light theme: people, calendar, readings, buttons. | **At night**, a dim clock that drifts a little every minute. |

The panel lives in the Home Assistant sidebar:

![The KeepCast panel: a layout editor with a live preview of the screen](docs/images/panel-layout.png)

## Install

1. Click **Add repository** above. Or open **Settings → Apps**, go to the
   store, choose **⋮ → Repositories** and add
   `https://github.com/liltaket/keepcast`.
2. Install **KeepCast** and start it.
3. Your Nest Hubs show the dashboard within a minute. Open **KeepCast** in
   the sidebar to change what they show.

Requirements: Home Assistant OS or Supervised on a 64-bit machine (amd64 or
aarch64), with the Hubs on the same network. Running Home Assistant in
Docker? See [standalone Docker](docs/docker.md).

## Make it yours

Everything is in one file, `keepcast.yaml`, which you can edit in the panel,
with the File editor or Studio Code Server apps, or by asking an AI. Changes
reach the screens within a second.

```yaml
defaults:
  idle_return: 60          # back to the first page after a minute without touch
  night:
    from: "22:30"
    to: "06:30"
    screensaver: clock     # or black, or none (just dimmed)

screens:
  bedroom:                 # added automatically when the Hub is found
    name: Bedroom display
    layout: bedside
    rules:                 # no night clock while music plays
      - when: [{ entity: media_player.bedroom_speaker, state: playing }]
        then: { screensaver: none }

layouts:
  bedside:
    pages:
      - id: home
        widgets:
          - type: clock
            size: 2x2
          - type: media
            entity: media_player.bedroom_speaker
            size: 2x2
          - type: buttons
            entities: [light.bed_left, light.bed_right, { entity: script.good_night, icon: "🌙" }]
            size: 4x1
```

Twelve widgets cover most rooms: `clock`, `weather`, `media`, `entity`,
`buttons`, `sensors`, `camera`, `climate`, `calendar`, `people`, `text` (any
template) and `spacer`. See [widgets](docs/widgets.md) and
[configuration](docs/configuration.md).

## Use it in automations

Show the doorbell camera when someone rings:

```yaml
triggers:
  - trigger: state
    entity_id: binary_sensor.doorbell
    to: "on"
actions:
  - event: keepcast_command
    event_data:
      screen: all
      action: camera
      entity: camera.front_door
      seconds: 30
```

Other actions: `page`, `message`, `brightness`, `reload`, `show`, `pause`,
`resume`. With an MQTT broker, each screen also gets entities such as
`switch.keepcast_bedroom_enabled` and `select.keepcast_bedroom_page`. See
[automations](docs/automations.md).

## Design layouts with AI

In the panel's **Layout** tab, describe what you want ("a calm bedside screen
with a big clock, the bedroom speaker and my two lamps"):

- **Generate with Home Assistant** uses the AI Task entity you have set up
  (OpenAI, Anthropic, Google, Ollama and others), so nothing leaves your
  setup that you have not already allowed.
- **Copy prompt** gives you a complete prompt, with the format, the widgets
  and your entity list, to paste into any AI chat.

Either way, you see the proposal in the live preview before you save it. See
[AI](docs/ai.md).

## How KeepCast compares

|  | Home Assistant Cast | DashCast + recast automation | KeepCast |
|---|---|---|---|
| Finds Hubs by itself | | | ✓ |
| Stays on after the Hub times out | | with a recast automation per Hub | ✓ |
| Steps aside while you cast music or video | | depends on your automation | ✓ |
| Built for a 7-inch touch screen | | | ✓ |
| No Home Assistant login on the Hub | ✓ | needs trusted networks | ✓ |
| Works without HTTPS or Nabu Casa | | ✓ | ✓ |
| Shows your Lovelace dashboards | ✓ | ✓ | ✓ (`mode: url`) |

Want your existing Lovelace dashboard instead? Set `mode: url` with its
address; KeepCast keeps any web page on screen. See
[configuration](docs/configuration.md#show-a-web-page-instead).

## FAQ

**Does "Hey Google" still work?** Yes. Timers, answers and calls show over
the dashboard as usual, and the dashboard comes back afterwards.

**Which devices work?** Tested on the Google Nest Hub. The Nest Hub Max
runs the same receiver and the dashboard scales to its 1280×800 screen, but
it has not been tested on one yet. Chromecasts and Google TVs show up in the
panel and can be added with one click (also untested so far; reports
welcome). Speakers without a screen are ignored.

**Does it slow down Home Assistant?** KeepCast keeps one connection to Home
Assistant and sends each screen only the entities it shows.

**Is it safe on my network?** The dashboards are served on your local network
under a random address per screen, never with a Home Assistant token. A
screen can only call a short list of services on the entities in its own
layout. Do not forward the dashboard port to the internet. See
[security](SECURITY.md).

**How does it cast without its own Cast app?** It uses DashCast, a public
Cast receiver that opens a web page. KeepCast talks to the Hub directly over
the Cast protocol on port 8009; see [how it works](docs/how-it-works.md).

More in [troubleshooting](docs/troubleshooting.md).

## Contributing

Bug reports with your Hub model and the KeepCast log are the most useful
thing you can send. To work on the code, see [CONTRIBUTING](CONTRIBUTING.md);
`npm run demo` runs the whole thing against a made-up home, no Hub needed.

KeepCast started as the Nest Hub part of [Lugn](https://github.com/liltaket/lugn),
a room controller, and was rebuilt to run on any Home Assistant.

## License

[MIT](LICENSE). Google, Nest and Chromecast are trademarks of Google LLC.
KeepCast is not affiliated with or endorsed by Google or the Home Assistant
project.
