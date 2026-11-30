# Security

## What KeepCast exposes

- **The dashboard port (8128)** on your local network. Each screen is served
  under a random 24-character path. The page never receives a Home
  Assistant token. A screen can read only the entities in its layout and can
  call only a fixed list of services on them (see `checkCall` in
  `keepcast/src/server/compact.ts`). Unlocking a lock, for example, is only
  possible from a screen whose layout contains that lock (and the dashboard
  asks for a press-and-hold first). Cross-site requests are refused.
- **The panel** is served through Home Assistant ingress, so Home Assistant
  handles sign-in. Requests that do not come from ingress are refused. In the
  standalone container the panel listens on localhost only.

Do not forward the dashboard port to the internet. Anyone who learns a
screen's address on your network can use that screen's buttons; remove and
re-add the screen to get a new address.

Cast itself has no authentication: any device on your network can cast to a
Hub. KeepCast does not change that.

## Reporting a vulnerability

Please use GitHub's [private vulnerability reporting](https://github.com/liltaket/keepcast/security/advisories/new)
rather than a public issue. You will get an answer within a week.
