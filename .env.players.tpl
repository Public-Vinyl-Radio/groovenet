# Optional server players. Only deployed to a host already opted in with .env.players.
# Contains references only; render with op run and my-collection-search/scripts/render-player-env.mjs.
PLAYER_API_KEY=op://${GROOVENET_OP_VAULT:-Homelab}/${GROOVENET_OP_ITEM:-groovenet}/PLAYER_API_KEY
PLAYER_LIBRARY_FRIEND_ID=op://${GROOVENET_OP_VAULT:-Homelab}/${GROOVENET_OP_ITEM:-groovenet}/PLAYER_LIBRARY_FRIEND_ID
PLAYER_ENGINE_A_PASSWORD=op://${GROOVENET_OP_VAULT:-Homelab}/${GROOVENET_OP_ITEM:-groovenet}/PLAYER_ENGINE_A_PASSWORD
PLAYER_ENGINE_B_PASSWORD=op://${GROOVENET_OP_VAULT:-Homelab}/${GROOVENET_OP_ITEM:-groovenet}/PLAYER_ENGINE_B_PASSWORD
PLAYER_ENGINE_C_PASSWORD=op://${GROOVENET_OP_VAULT:-Homelab}/${GROOVENET_OP_ITEM:-groovenet}/PLAYER_ENGINE_C_PASSWORD
APNS_KEY=op://${GROOVENET_OP_VAULT:-Homelab}/${GROOVENET_OP_ITEM:-groovenet}/APNS_KEY
APNS_KEY_ID=op://${GROOVENET_OP_VAULT:-Homelab}/${GROOVENET_OP_ITEM:-groovenet}/APNS_KEY_ID
APNS_TEAM_ID=op://${GROOVENET_OP_VAULT:-Homelab}/${GROOVENET_OP_ITEM:-groovenet}/APNS_TEAM_ID
APNS_TOPIC=groovenet.DJPlaylist-Mobile
# Each token is sent to the APNs host it reports (#1610), so Xcode (sandbox) and TestFlight
# (production) builds both work. This only applies to tokens with no environment (stored
# before, or from older app builds); production is the default since TestFlight is how the
# owner's phone gets the app (#1597).
APNS_ENV=production
PLAYER_LAN_INTERFACE=enp170s0
PLAYER_AUDIO_MOUNT=music_data
# Optional HA settings are inherited from the calling environment and rendered when set:
# PLAYER_HA_URL, PLAYER_HA_TOKEN, PLAYER_HA_ENTITIES_JSON, PLAYER_HA_SENDERS_JSON.
# Keep them in the deployment environment; unset values default to disabled/empty maps.
