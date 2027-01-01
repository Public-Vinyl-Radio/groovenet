---
title: Public HTTPS
description: Serve Groovenet on the internet behind Caddy, with tokens required and the profile picker off.
sidebar:
  order: 4
---

Groovenet is built for a home network or a tailnet, and the installer binds the app to
`127.0.0.1` on purpose. The default way to reach it from elsewhere is Tailscale. If you want a
public address anyway (a demo, a server for a phone on mobile data), put a reverse proxy with
automatic HTTPS in front of it, and close the tokenless ways in first.

The installer has no `--public` flag. Caddy on the host is two small files, it keeps the
certificate handling out of the installer, and it works the same for a clone or an installed
copy.

## 1. Require a token for everything

In the install directory's `.env`:

```bash
AUTH_REQUIRE_TOKENS=true
AUTH_PROFILE_PICKER=false
```

With only the first, anyone who opens the address can still pick a profile in the browser, and
the cookie that sets opens the whole API, writes included. The second refuses that: every
`/api` route, including the audio stream and the artwork, answers 401 without a bearer token,
and a profile cookie on its own no longer counts. The web UI then says "This server requires an
API token", so the phone app (paired with an address and a token) is the way in. See
[Household profiles and API tokens](/docs/configuration/household-profiles/).

Make a token for each person or app and revoke it when they are done. Keep the rate limits on
(`RATE_LIMIT_DISABLED` unset), and set `TRUSTED_PROXY_HOPS=1` (the in-stack proxy adds no hop; Caddy is the one) so the
limits count the real client.

Restart to apply: `docker compose up -d`.

## 2. Caddy on the host

Point a DNS `A` (and `AAAA`) record at the server, then install Caddy from its
[Debian/Ubuntu repository](https://caddyserver.com/docs/install#debian-ubuntu-raspbian) and put
this in `/etc/caddy/Caddyfile`:

```caddyfile
groovenet.example.com {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3000
}
```

`sudo systemctl reload caddy`. Caddy fetches and renews the certificate by itself and redirects
HTTP to HTTPS. The app sees `X-Forwarded-Proto: https` and starts sending HSTS. Use your
`--port` if you changed it.

Open only what Caddy needs: `sudo ufw allow 22,80,443/tcp` and `sudo ufw enable`. Docker
publishes the app on loopback only, so port 3000 is not reachable from outside.

## 3. Check from outside

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://groovenet.example.com/api/albums       # 401
curl -s -o /dev/null -w '%{http_code}\n' https://groovenet.example.com/api/profiles     # 401
curl -s -H "Authorization: Bearer $TOKEN" https://groovenet.example.com/api/profiles/me # your profile
```

All three must behave as shown before you hand out the address.

:::note
This puts a login in front of a home-lab application, not a hardened multi-tenant service. Keep
the server free of credentials you would mind losing (no Discogs, OpenAI or Apple Music keys), and
back it up like any other.
:::
