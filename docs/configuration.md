# Configuration

KeepCast reads one file, `keepcast.yaml`. In the Home Assistant app it lives
in the app's config folder (`/addon_configs/<id>_keepcast/keepcast.yaml`,
visible to the File editor and Studio Code Server apps). The panel's
**keepcast.yaml** tab edits the same file.

Changes apply within a second, with no restart. If the file has a mistake,
KeepCast keeps using the last good version and shows the problem in the
panel and in the log.

The first line of the file points editors at the
[JSON Schema](../schema/keepcast.schema.json), so VS Code (and the Studio
Code Server app) autocompletes every key and explains it on hover:

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/liltaket/keepcast/main/schema/keepcast.schema.json
```

## The three sections

```yaml
defaults:      # behaviour for every screen
  idle_return: 60

screens:       # one entry per screen; found Hubs are added here
  kitchen:
    name: Kitchen display
    layout: kitchen

layouts:       # named layouts that screens use
  kitchen:
    pages:
      - id: home
        widgets:
          - type: clock
```

A screen inherits everything in `defaults` and can override any of it.

## Screen settings

| Key | Default | What it does |
|---|---|---|
| `name` | found name | Shown in the panel and in Home Assistant. |
| `cast_id` | found | The Cast UUID. Filled in when the Hub is found; keeps working when its IP changes. |
| `host` | found | Fixed IP or hostname, for screens mDNS cannot see (another VLAN). |
| `enabled` | `true` | `false` leaves the screen alone. Turning it off also ends KeepCast's cast. |
| `mode` | `dashboard` | `dashboard` or `url` (any web page; see below). |
| `url` | | The page for `mode: url`. |
| `reload_minutes` | `0` | `mode: url`: reload the page this often. |
| `layout` | `auto` | A layout name from `layouts`, or `auto`. |
| `area` | detected | Home Assistant area id the automatic layout uses. |
| `idle_return` | `60` | Seconds without a touch before returning to the first page. `0` = never. |
| `theme` | `dark` | `dark`, `light` or `auto` (light while the sun is up). |
| `brightness` | `100` | Base brightness of the dashboard in percent (5–100). |
| `night` | | Dim and show a clock between two times. See below. |
| `rules` | | Change the screen under conditions. See below. |
| `clock` | from Home Assistant | `24h` or `12h`. |
| `language` | from Home Assistant | `en`, `sv`, `de`; dates use any language. |

## The automatic layout

With `layout: auto` KeepCast builds pages from what Home Assistant knows:

1. It finds the Hub's device (by its Cast UUID) and that device's area. If
   the device has no area, a unique area whose name matches the Hub's name is
   used ("Kitchen display" → Kitchen). Set `area:` to choose one yourself.
2. **Home**: clock, weather, the area's speaker (or the Hub itself), and
   scenes and lights of the area.
3. **Lights**: a tile per light and switch, with thermostats first.
4. **Cameras**: up to four cameras, two per page. Cameras that give no
   picture are left out until they work again.

Press **Edit layout** on a screen and save to turn the automatic layout into
your own, then change whatever you like.

## Layouts

A layout is a list of pages. Each page is a grid, 4 columns by 3 rows unless
you set `grid`. Widgets fill it left to right, top to bottom; `size` says how
many cells a widget covers.

```yaml
layouts:
  hallway:
    pages:
      - id: home
        name: Hall
        widgets:
          - type: clock
            size: 2x1
          - type: people
            size: 2x1
          - type: camera
            entity: camera.front_door
            size: 2x2
          - type: buttons
            entities: [lock.front_door, light.hallway, light.porch]
            size: 2x2
            columns: 1
      - id: music
        name: Music
        visible_when:
          - entity: media_player.hall_speaker
            state: [playing, paused]
        widgets:
          - type: media
            entity: media_player.hall_speaker
            size: 4x3
```

`visible_when` hides a page unless all its conditions hold, so a music page
only exists while music plays. See [widgets](widgets.md) for every widget.

## Night

```yaml
defaults:
  night:
    from: "22:30"
    to: "06:30"
    brightness: 25        # percent, default 25
    screensaver: clock    # clock, black or none
```

A tap lifts the night clock for a minute. Camera pop-ups and page commands
from automations lift it too.

## Rules

Rules change a screen while conditions hold. Each rule has `when` (a list of
conditions; all must match) and `then`:

| `then` | |
|---|---|
| `page` | Go to this page when the rule starts matching. |
| `brightness` | Dashboard brightness in percent while matching. |
| `screensaver` | `none`, `clock` or `black` while matching. |
| `theme` | `dark` or `light` while matching. |

Conditions:

```yaml
screens:
  bedroom:
    rules:
      - name: Music opens the music page
        when:
          - entity: media_player.bedroom
            state: playing
        then:
          page: music
      - name: Dark room, dark screen
        when:
          - entity: sensor.bedroom_illuminance
            below: 5
          - time: { after: "21:00", before: "07:00", weekdays: [sun, mon, tue, wed, thu] }
        then:
          brightness: 10
      - name: Nobody home
        when:
          - entity: zone.home
            state: "0"
        then:
          screensaver: black
      - name: Light theme by day
        when:
          - sun: up
        then:
          theme: light
```

- `entity` with `state` (a value or list), `not_state`, `above`, `below`;
  add `attribute` to compare an attribute instead of the state.
- `time` with `after`, `before` (24-hour, may cross midnight) and `weekdays`.
- `sun`: `up` or `down`.

When several rules set the same thing, the later one wins. `night` counts as
the first rule, so your rules can override it.

## Show a web page instead

Any screen can show any web page and keep it there:

```yaml
screens:
  garage:
    mode: url
    url: http://homeassistant.local:8123/dashboard-garage/0?kiosk
    reload_minutes: 360
```

A Home Assistant dashboard needs a login on the Hub. The usual way is a
[trusted network](https://www.home-assistant.io/docs/authentication/providers/#trusted-networks)
for the Hub's IP address. In this mode KeepCast cannot tell whether the page
works, only whether it is on screen.

## App options

The app's **Configuration** tab has the settings that apply to KeepCast
itself:

| Option | Default | |
|---|---|---|
| `dashboard_port` | `8128` | Port the Hubs load the dashboard from. |
| `public_url` | empty | Address the Hubs should use, e.g. `http://192.168.1.10:8128`. Normally worked out by itself. |
| `auto_add_hubs` | `true` | Add and start every Nest Hub found. Off: add screens in the panel. |
| `return_after_cast_seconds` | `90` | How long a screen must be free after someone else cast to it. |
| `mqtt` | `auto` | Create screen entities when an MQTT broker app is installed. |
| `log_level` | `info` | `debug` shows every check. |
