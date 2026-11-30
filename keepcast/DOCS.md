# KeepCast

KeepCast shows a touch dashboard for Home Assistant on your Google Nest Hubs
and keeps it there.

## Getting started

1. Start the app. Nest Hubs on your network are found and start showing the
   dashboard within a minute.
2. Open **KeepCast** in the sidebar. Each screen has a card with what it is
   doing, its layout, its room and its night settings.
3. Under **Layout**, change what a screen shows: edit the YAML with a live
   preview next to it, or describe what you want and let AI write it.

## How it behaves

- Every ten seconds KeepCast checks each screen. If the Hub went back to its
  photo frame, the dashboard is cast again.
- When someone casts music, video or photos, KeepCast steps aside and comes
  back after the screen has been free for 90 seconds (`return_after_cast_seconds`).
- "Hey Google" answers, timers and calls show over the dashboard as usual.

## Options

| Option | |
|---|---|
| `dashboard_port` | Port the Hubs load the dashboard from (default 8128). |
| `public_url` | Leave empty. Set it, e.g. `http://192.168.1.10:8128`, if the Hubs cannot reach the address KeepCast works out. |
| `auto_add_hubs` | Add and start every Nest Hub that is found. Turn off to add screens in the panel instead. |
| `return_after_cast_seconds` | How long a screen must be free after someone else cast to it. |
| `mqtt` | `auto` creates entities for each screen when an MQTT broker app is installed. |
| `log_level` | `debug` logs every check. |

Everything else lives in `keepcast.yaml` in this app's config folder, which
the panel, the File editor app and Studio Code Server can all edit.

## Automations

Fire the `keepcast_command` event:

```yaml
actions:
  - event: keepcast_command
    event_data:
      screen: all
      action: camera
      entity: camera.front_door
      seconds: 30
```

Actions: `page`, `message`, `camera`, `brightness`, `reload`, `show`,
`pause`, `resume`.

## More

Full documentation, widgets, rules and examples:
https://github.com/liltaket/keepcast
