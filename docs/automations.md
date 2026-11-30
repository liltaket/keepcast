# Automations

There are two ways to control screens from Home Assistant: the
`keepcast_command` event, which always works, and entities over MQTT, which
appear when you have an MQTT broker.

## The `keepcast_command` event

Fire it from any automation or script. `screen` is a screen id from
`keepcast.yaml`, a list of them, or `all`.

| `action` | Extra data | Effect |
|---|---|---|
| `page` | `page` | Go to a page (by id). Lifts the night clock. |
| `message` | `text`, `seconds` | Show a message at the bottom of the screen. |
| `camera` | `entity`, `seconds` | Show a camera full screen with a countdown. The camera does not have to be in the layout. |
| `brightness` | `value` (0–100, or `null` to go back to rules) | Override the dashboard brightness. |
| `reload` | | Reload the dashboard page. |
| `show` | `interrupt` (optional) | Cast the dashboard now. With `interrupt: true`, whatever is playing is stopped. |
| `pause` | | Stop showing the dashboard and leave the screen alone (`enabled: false`). |
| `resume` | | Show the dashboard again (`enabled: true`). |

### Doorbell on every screen

```yaml
automation:
  - alias: Doorbell on the Hubs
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

### Washing machine done

```yaml
automation:
  - alias: Laundry message
    triggers:
      - trigger: state
        entity_id: sensor.washer_state
        to: "finished"
    actions:
      - event: keepcast_command
        event_data:
          screen: [kitchen, hallway]
          action: message
          text: "The washing is done 🧺"
          seconds: 60
```

### Hand the Hub back to Google at bedtime

```yaml
automation:
  - alias: Bedroom Hub off at night
    triggers:
      - trigger: time
        at: "23:30:00"
    actions:
      - event: keepcast_command
        event_data:
          screen: bedroom
          action: pause
```

## Entities over MQTT

If the Mosquitto broker app (or any MQTT integration) is set up, each screen
becomes a device named after the screen with these entities:

| Entity | What it does |
|---|---|
| `switch.keepcast_<screen>_enabled` | Keep the dashboard on this screen. Same as `enabled` in the file. |
| `select.keepcast_<screen>_page` | The page on screen; choose one to go there. |
| `number.keepcast_<screen>_brightness` | Dashboard brightness, 0–100 %. |
| `sensor.keepcast_<screen>_status` | `showing`, `loading`, `yielding`, `waiting`, `offline`, `paused` or `error`, with a message attribute. |
| `button.keepcast_<screen>_recast` | Show the dashboard now, stopping whatever else is playing. |
| `button.keepcast_<screen>_reload` | Reload the page. |

Put them on a dashboard, use them in automations, or ask your voice
assistant to "turn off the bedroom dashboard". When you remove a screen from
`keepcast.yaml`, its entities are removed from Home Assistant too.

Standalone (Docker) installs set `KEEPCAST_MQTT_URL`, `KEEPCAST_MQTT_USER`
and `KEEPCAST_MQTT_PASSWORD` instead.

## Rules or automations?

Rules in `keepcast.yaml` are for how a screen looks under a condition
(dimmer when the room is dark, the music page while music plays). They are
evaluated continuously and stop applying by themselves.

Automations are for events: something happened, show it. Use whichever reads
better; they work together.
