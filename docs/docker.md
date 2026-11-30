# Standalone Docker

Home Assistant Container and Core installs cannot run apps, but KeepCast runs
fine as a plain container next to them. It needs:

- **Host networking**, to find Hubs over mDNS and to be reachable by them.
- A **long-lived access token**: in Home Assistant, open your profile →
  Security → Long-lived access tokens → Create token.

```yaml
# docker-compose.yml
services:
  keepcast:
    build: https://github.com/liltaket/keepcast.git#main:keepcast
    network_mode: host
    restart: unless-stopped
    environment:
      KEEPCAST_HA_URL: http://homeassistant.local:8123
      KEEPCAST_HA_TOKEN: your-long-lived-token
      KEEPCAST_DATA_DIR: /data
    volumes:
      - ./keepcast-data:/data
```

`docker compose up -d --build` builds the image straight from this
repository; run it again to update.

The panel listens on `http://127.0.0.1:8129/`. It has no login of its own, so
keep it on localhost and reach it through an SSH tunnel or a reverse proxy
that adds authentication.

## Environment variables

| Variable | Default | |
|---|---|---|
| `KEEPCAST_HA_URL` | required | Home Assistant address, e.g. `http://192.168.1.5:8123`. |
| `KEEPCAST_HA_TOKEN` | required | Long-lived access token. |
| `KEEPCAST_DATA_DIR` | `./data` | Tokens and state. |
| `KEEPCAST_CONFIG_DIR` | data dir | Where `keepcast.yaml` lives. |
| `KEEPCAST_PORT` | `8128` | Dashboard port for the Hubs. |
| `KEEPCAST_PANEL_PORT` | `8129` | Panel port. |
| `KEEPCAST_PANEL_HOST` | `127.0.0.1` | Panel listen address. |
| `KEEPCAST_PUBLIC_URL` | worked out | Address the Hubs should use. |
| `KEEPCAST_AUTO_ADD_HUBS` | `true` | `false` to add screens by hand. |
| `KEEPCAST_RETURN_AFTER_CAST_SECONDS` | `90` | Wait after someone else cast. |
| `KEEPCAST_MQTT_URL` | off | e.g. `mqtt://192.168.1.5:1883` for screen entities. |
| `KEEPCAST_MQTT_USER`, `KEEPCAST_MQTT_PASSWORD` | | Broker login. |
| `KEEPCAST_LOG_LEVEL` | `info` | `debug`, `info` or `warn`. |

## Without Docker

Node.js 24 or newer runs the source directly:

```sh
cd keepcast
npm ci --omit=dev
KEEPCAST_HA_URL=http://homeassistant.local:8123 KEEPCAST_HA_TOKEN=... npm start
```
