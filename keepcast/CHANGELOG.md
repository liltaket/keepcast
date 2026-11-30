# Changelog

## Unreleased

- Fixed: a late Cast socket error could stop KeepCast.
- Fixed: removing a screen while it was being cast left the dashboard on it.
- Fixed: a cancelled touch could still unlock a lock after the hold time.
- Fixed: fast track changes could tint the music card with the previous cover.
- Fixed: malformed addresses returned errors or stopped the panel; they now get 400.
- Only cameras can be shown with the camera command.

## 0.1.0

First release.

- Finds Nest Hubs over mDNS and keeps a dashboard on them with DashCast.
- Steps aside while other apps are cast and returns when the screen is free.
- Automatic layouts from each Hub's area: clock, weather, music, scenes,
  lights, climate and cameras.
- Twelve widgets, pages with conditions, night mode and rules.
- Panel in the Home Assistant sidebar with a live preview, a layout editor
  and AI layout generation through AI Tasks.
- `keepcast_command` event and MQTT entities for automations.
- Runs as a Home Assistant app or a standalone container.
