# Troubleshooting

Start with the screen's status in the KeepCast panel; it says what KeepCast
sees. For more detail, set the app's `log_level` to `debug` and look at the
**Log** tab.

## My Hub is not found

- The Hub and Home Assistant must be on the same network segment; mDNS does
  not cross VLANs or most mesh "guest" networks. If they are on different
  networks, add the screen by hand with its IP address:

  ```yaml
  screens:
    kitchen:
      name: Kitchen display
      host: 192.168.20.31
  ```

- Press **Search again** in the panel. Hubs answer mDNS within a few seconds
  of waking up.

## Status "Stepped aside"

Something else is on the screen: KeepCast never interrupts a cast. It comes
back when the screen has been free for `return_after_cast_seconds`. Press
**Show now** to take the screen anyway.

If it says "Another DashCast page is on screen", another tool is also using
DashCast on this Hub (an older recast automation, for example). Disable that
automation, or press **Show now** once.

## Status "Loading" that never becomes "Showing"

The Hub received the address but the page never checked in. Usually the Hub
cannot reach the dashboard port:

- Open the screen's **Open in browser** link on a phone on the same Wi-Fi.
  If it does not load there, a firewall is blocking port 8128, or the address
  is wrong.
- If Home Assistant has several network interfaces, set `public_url` in the
  app options to the address the Hubs can reach, e.g.
  `http://192.168.1.10:8128`.
- If another app already uses port 8128, change `dashboard_port`.

## Status "Offline"

The Hub does not answer on port 8009. Check that it is powered and on the
network. KeepCast keeps trying, waiting longer between attempts.

## The dashboard shows "This screen was removed from KeepCast"

The screen's entry in `keepcast.yaml` was deleted or renamed. Its secret
address belongs to the old id. Add it again (the panel offers it under "Also
on your network").

## A camera shows "No picture from this camera"

Home Assistant itself could not produce a snapshot (open
`/api/camera_proxy/camera.xyz` in Home Assistant to check). Some cameras only
stream; set up a snapshot URL in their integration. Automatic layouts leave
such cameras out until they work again.

## No MQTT entities

The `mqtt` option must be `auto`, and an MQTT broker must be set up: either
the Mosquitto broker app, or any broker the MQTT integration uses with
discovery on. The log says "MQTT connected" when it works.

## It still does not work

Open an [issue](https://github.com/liltaket/keepcast/issues/new/choose) with
your Hub model, the panel's status message and the debug log.
