# App Review notes (template)

Fill in the two `<...>` values, and paste everything below the line into App Store Connect's
"Notes for review". Make a token per submission (`demo/host/token.sh create`) and revoke it when
the review is done. Keep the wording: the app never says it downloads from a third party.

---

**Groovenet is the companion app for a Groovenet server that its user runs themselves** (like a
client for a home media server). The app shows and plays the user's own record collection from
that server, so it needs a server to do anything. To let you review it we run a demo server with a
sample library of openly licensed music (Creative Commons and public-domain recordings, each
credited in its album notes).

**Demo server**

- Server address: `<https://demo.example.com>`
- Household token: `<token>`

**Pair the app**

1. Open the app. On the **Server Setup** screen, type the server address into the **Server** field.
2. Paste the token into **Household Token**.
3. Tap **Test Connection**. The app opens on the demo library (profile "Demo").

There is no account to create and no sign-in beyond the token. The token is a read and write token
for the "Demo" household profile only; the server's owner functions are not reachable with it.

**What to try**

- **Albums:** about 46 albums with covers. Turn the phone to landscape for Cover Flow, then tap an
  album.
- **A track page:** tap a track for BPM, key, rating and suggestions. Rate a track; the change is
  kept until the server's nightly reset.
- **Play a streamed track:** tap a track. Audio streams from the server over HTTPS; the mini player,
  the Now Playing screen and the lock screen controls work.
- **Playlists:** open "Peak time" or "Chopin at midnight", play it, then use **Keep Offline** on it
  and play it again with the phone in airplane mode.
- **Spins:** the Spins screen shows the demo listening history.

**Good to know**

- The demo is writable on purpose (ratings, playlists, Keep Offline). The server resets to its
  sample state every night at 04:00 UTC; your token keeps working.
- Features that need third-party accounts (importing a Discogs collection, streaming-service links,
  AI enrichment, push notifications) are switched off on this server. They are optional for a real
  user and configured on the user's own server.
- Each person's server is their own; there is no central Groovenet service and no user accounts.
  Connection is over HTTPS to an address the user types.

Contact: `<your email>`
