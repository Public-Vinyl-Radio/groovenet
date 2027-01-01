# Demo server for App Review (#1657, epic #1660)

A small public Groovenet that Apple's reviewers can pair the iOS app with. It is a normal install
with tokens required, a licensed sample library, a nightly reset and nothing else on the box.

```
demo/
  sources.json         the curated list of source albums (ours: ids, genres, styles, title fixes)
  manifest.json        GENERATED: per album and per track the source URL, MD5 and licence, each licence
                       checked against the source page. The one place a licence is decided.
  ATTRIBUTION.md       GENERATED: one attribution line per album (also in each album's notes on the server)
  tools/               build-manifest.mjs: sources.json -> manifest.json + ATTRIBUTION.md (needs network)
  seed/                build.sh: throwaway stack -> seed -> export the bundle (db.dump, audio/, covers/)
  host/                what runs on the demo box: configure, restore, reset, health, tokens, systemd units
  lib/, test/          shared code and the tests (`just demo-test`)
  REVIEW-NOTES.md      the App Review notes template
```

## What the demo is, and is not

| Decision                 | Choice                                                                                                                                                                                                   |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host                     | Its own small VPS (Hetzner CAX11, Arm, Ubuntu 24.04; 2 vCPU / 4 GB / 40 GB is enough). Nothing else runs there, and it shares nothing with production or the push relay (#1658).                         |
| HTTPS                    | Caddy on the host in front of `127.0.0.1:3000`. Not an installer flag: see [Public HTTPS](../docs/configuration/public-https.md) for why.                                                                |
| Access                   | `AUTH_REQUIRE_TOKENS=true` and `AUTH_PROFILE_PICKER=false`: every `/api` route, audio and artwork included, needs a bearer token. No HTTP basic auth (the app cannot send it).                           |
| Who the token belongs to | The household profile **Demo**, not the owner, so owner-only routes are refused. One token per submission, revoked afterwards.                                                                           |
| Writable                 | Yes: ratings, playlists and Keep Offline work. The nightly reset puts the sample state back and keeps active tokens.                                                                                     |
| Audio                    | AAC (128 kbps, lower for tracks over about 10 minutes), 46 albums, about 2.0 GB. Full tracks, analysed at build time (BPM, key, danceability); the demo box runs no Essentia and no fingerprint service. |
| Off                      | Downloads and providers, Apple Music, YouTube, AI, open data, the players profile and `/api/notifications/test`: no optional service profile runs, and the box holds no keys at all.                     |
| Rate limits              | On (the defaults).                                                                                                                                                                                       |

## The library and its licences

Only **CC BY, CC BY-SA and CC0** recordings, and **Musopen's public-domain** Chopin set. Nothing
NonCommercial or NoDerivatives (so transcoding and trimming are allowed), nothing from the Great 78
Project, nothing commercial. Details, per track, are in `manifest.json`; the human list is
`ATTRIBUTION.md`.

`tools/build-manifest.mjs` refuses an album unless its licence URL is one of those three families,
the **public details page lists that licence** (not just the API), and neither the description nor
the notes use NonCommercial / NoDerivatives / "all rights reserved" wording. It also prefers the
artist's or label's own upload, and the list was curated by hand for that: the Internet Archive
also holds commercial records mislabelled CC0 ("vinyl rips"), which are excluded.
`just demo-test` checks the committed manifest against the same rules. A person still has to
spot-check a few sources before submission: the tooling confirms what the page says, not that the
uploader had the right to say it.

Each album is marked as demo data in its notes and credited there (artist, licence, source URL,
"transcoded to AAC"). Releases are created as vinyl with A/B sides so the side views work.

To change the library: edit `sources.json`, run `just demo-manifest`, read the diff, rebuild the bundle.

## Build the bundle (on your laptop, once per library change)

The audio is not in git: the build fetches it from the source URLs in the manifest, checking each
file's MD5, and caches it in `demo/.cache`.

```bash
just demo-build              # demo/seed/build.sh: about an hour the first time (Essentia analyses as it uploads)
# -> demo/.bundle/{db.dump,audio/,covers/,bundle.json}
demo/seed/stack.sh down      # remove the throwaway stack and its volumes when you are done
```

It needs Docker, ffmpeg and Node 22+. The stack is its own compose project
(`groovenet-demo-build`, release images, its own empty database and volumes, app on
`127.0.0.1:38500`), so it cannot touch another stack, and the seed refuses a server that already
holds albums. It creates the **Demo** profile, rates tracks, builds five playlists and logs 24 spins
with that profile's own token, then revokes that token before the export.

Known limitation: `POST /api/tracks/upload` writes to a read-only path in the released image
(EROFS), so the build stack mounts a scratch tmpfs there (`seed/build.override.yml`).

## Owner runbook: the box

1. **Create the server.** Hetzner Cloud, CAX11, Ubuntu 24.04, your SSH key. In the cloud firewall
   allow only 22, 80 and 443. Nothing else may run on it: the reset refuses a host that runs any
   other compose project.
2. **DNS.** An `A` (and `AAAA`) record, for example `demo.example.com`, to the server.
3. **Docker and the code.** Install Docker Engine (Docker's apt repository), then
   `sudo git clone https://github.com/Public-Vinyl-Radio/groovenet /opt/groovenet`. The systemd
   units expect the scripts at `/opt/groovenet/demo/host`.
4. **Install Groovenet, with no credentials and the demo project name.** Use a release that has
   `AUTH_PROFILE_PICKER` (the one after #1745):
   ```bash
   curl -fsSL https://groovenet.publicvinylradio.com/install.sh | sudo sh -s -- \
     --non-interactive --dir /srv/groovenet-demo --project-name groovenet-demo --version vX.Y.Z
   ```
   Do not pass `--profile`, Discogs, OpenAI, Apple Music or Tailscale options.
5. **Make it the demo.** `sudo /opt/groovenet/demo/host/configure.sh` sets `AUTH_REQUIRE_TOKENS=true`,
   `AUTH_PROFILE_PICKER=false`, blanks every credential, turns rate limits on, and writes the marker
   (tied to this machine's id) that every other script insists on. Then
   `cd /srv/groovenet-demo && sudo docker compose up -d`.
6. **HTTPS.** Caddy and the firewall, per [Public HTTPS](../docs/configuration/public-https.md).
7. **Load the library.** From your laptop: `rsync -a --info=progress2 demo/.bundle/ root@demo.example.com:/srv/groovenet-demo-seed/`,
   then on the box `sudo /opt/groovenet/demo/host/restore.sh`.
8. **Nightly reset and health checks.**
   ```bash
   sudo cp /opt/groovenet/demo/host/groovenet-demo-*.{service,timer} /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now groovenet-demo-reset.timer groovenet-demo-health.timer
   sudo /opt/groovenet/demo/host/health.sh      # every line should say ok
   ```
   The reset runs at 04:00 UTC, restores the database, audio and covers from the bundle, keeps the
   active tokens, and then runs the health check. The health check runs every 10 minutes (journal:
   `journalctl -u groovenet-demo-health`); set `HEALTHCHECK_PING_URL` in the service for an uptime
   monitor. A failed run leaves the unit failed and `systemctl --failed` shows it.
9. **Check it from outside**, as in the guide: 401 without a token on `/api/albums`,
   `/api/audio?filename=x` and `/api/profiles`.

### Per submission

```bash
sudo /opt/groovenet/demo/host/token.sh create "App Review 1.4 (2027-01-20)"   # prints the token once
# ...put the URL and token in the review notes (REVIEW-NOTES.md), submit...
sudo /opt/groovenet/demo/host/token.sh list
sudo /opt/groovenet/demo/host/token.sh revoke "App Review 1.4 (2027-01-20)"   # when the review is done
```

Tokens live in the demo database, so the reset keeps the active ones and a revoked token stays
revoked. `token.sh` writes straight to the demo database because the owner cannot sign in to a
server whose picker is off.

### Upgrades

Upgrade the app as usual (rerun the installer; it keeps `.env`), then run `configure.sh` again to
make sure nothing changed, and `restore.sh`. The bundle is a database from an older release; the
app's migrations bring it forward each time it starts. Rebuild the bundle when the library or the
schema has moved a long way.

### What can go wrong

- `demo: refusing: ...`: a guard stopped a script. That is the point. The message says which rule.
- Health says a route answers 200 without a token: `AUTH_REQUIRE_TOKENS` or `AUTH_PROFILE_PICKER`
  is not applied. Check `/srv/groovenet-demo/.env` and `docker compose up -d`.
- Not enough disk: the bundle, the restored volumes and Docker images need about 8 GB; the check
  fails at 85% used.

## Before you submit

- [ ] **#1746 fixed and verified on a device against this server.** Until the iOS app sends its
      token on audio, download and artwork requests, playback, covers and Keep Offline fail with
      tokens required.
- [ ] Spot-check a handful of albums' source pages against the manifest.
- [ ] A fresh token works end to end in the app over HTTPS, and the reset keeps it.
- [ ] REVIEW-NOTES.md filled in (URL, token) and pasted into App Store Connect.
