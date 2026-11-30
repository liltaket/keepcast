# Widgets

Every widget takes `size` (`COLUMNSxROWS`, in grid cells) and an optional
`title`. The default grid is 4×3 on a 1024×600 screen, so one cell is about
235×175 pixels.

## clock

```yaml
layouts:
  example:
    pages:
      - id: home
        widgets:
          - type: clock
            size: 2x1         # default
            seconds: false
            date: true        # default
            greeting: true    # "Good evening"
```

Time and date in the Home Assistant time zone and language. The type grows
with the widget: a `2x2` clock is a bedside clock.

## weather

```yaml
layouts:
  example:
    pages:
      - id: home
        widgets:
          - type: weather
            entity: weather.home   # default: the first weather entity
            forecast: 4            # days, 0-7
```

Current conditions and a daily forecast from `weather.get_forecasts`,
refreshed every 30 minutes.

## media

```yaml
layouts:
  example:
    pages:
      - id: home
        widgets:
          - type: media
            entity: media_player.living_room
            size: 2x2        # default; 2x1 is a compact bar, 4x3 a full page
            volume: true
```

Cover art, title, artist, a progress bar, play/pause, skip and volume. The
card takes its colours from the cover. Hold the cover for volume, sources and
power.

## entity

```yaml
layouts:
  example:
    pages:
      - id: home
        widgets:
          - type: entity
            entity: light.ceiling
            name: Ceiling    # optional
            icon: "💡"       # optional emoji
            tap: auto        # auto, toggle, details or none
```

One tile. A tap toggles lights, switches, fans and covers, runs scenes and
scripts, presses buttons, and opens details for everything else. Holding any
tile opens details: brightness and white tone for lights, position for
covers, target temperature for climate, volume and source for speakers, and
a hold-to-unlock button for locks.

An "on" tile glows in the light's own colour.

## buttons

```yaml
layouts:
  example:
    pages:
      - id: home
        widgets:
          - type: buttons
            size: 2x1
            columns: 2
            entities:
              - scene.relax
              - light.floor_lamp
              - entity: script.good_night
                name: Night
                icon: "🌙"
```

Several smaller buttons in one block, same behaviour as `entity` tiles. Good
for scenes.

## sensors

```yaml
layouts:
  example:
    pages:
      - id: home
        widgets:
          - type: sensors
            entities: [sensor.temperature, sensor.humidity, sensor.co2]
```

Large readings side by side, with their units. Taller widgets stack them.

## camera

```yaml
layouts:
  example:
    pages:
      - id: home
        widgets:
          - type: camera
            entity: camera.front_door
            refresh: 5       # seconds
            fit: cover       # or contain
```

A snapshot that refreshes while its page is on screen. Tap for full screen.
Snapshots go through KeepCast; the Hub never gets a camera token.

## climate

```yaml
layouts:
  example:
    pages:
      - id: home
        widgets:
          - type: climate
            entity: climate.living_room
            size: 1x2        # default
```

Current temperature, what it is doing, and − / + for the target. Taps are
collected for a moment and sent as one change.

## calendar

```yaml
layouts:
  example:
    pages:
      - id: home
        widgets:
          - type: calendar
            entities: [calendar.family, calendar.work]
            days: 3
            title: Coming up
```

Upcoming events grouped by day, refreshed every five minutes.

## people

```yaml
layouts:
  example:
    pages:
      - id: home
        widgets:
          - type: people     # default: every person entity
            entities: [person.alex, person.sam]
```

Pictures (or initials) with a dot for who is home.

## text

```yaml
layouts:
  example:
    pages:
      - id: home
        widgets:
          - type: text
            font: large
            align: center
            template: >
              **{{ states('sensor.outdoor_temperature') }} °C** outside
              Bins out on {{ states('sensor.next_bin_day') }}
```

Anything a Home Assistant template can say, rendered by Home Assistant and
updated live. `**bold**` and line breaks are kept.

## spacer

```yaml
layouts:
  example:
    pages:
      - id: home
        widgets:
          - type: spacer
            size: 1x1
```

Empty space, to push other widgets into place.
