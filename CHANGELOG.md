# Changelog

## [0.4.14](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.4.13...v0.4.14) (2027-01-01)


### Features

* **auth:** AUTH_PROFILE_PICKER setting to turn off the tokenless profile picker ([#1745](https://github.com/Public-Vinyl-Radio/groovenet/issues/1745)) ([d228767](https://github.com/Public-Vinyl-Radio/groovenet/commit/d22876787d60dd48373276deef25b8568bde8675))
* **system:** list passed albums' audio in the orphan scan, and move orphans to trash ([#1720](https://github.com/Public-Vinyl-Radio/groovenet/issues/1720)) ([048caa6](https://github.com/Public-Vinyl-Radio/groovenet/commit/048caa6e959d9e6ed945f5ca55de8bf5c4ca8b44))


### Bug Fixes

* **backup:** back up the volumes, not the symlinks to them ([#1727](https://github.com/Public-Vinyl-Radio/groovenet/issues/1727)) ([7d66ff2](https://github.com/Public-Vinyl-Radio/groovenet/commit/7d66ff2a5ca7cc34590a3d909190637a89a9be50))

## [0.4.13](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.4.12...v0.4.13) (2026-12-30)


### Bug Fixes

* **ios:** make "Play anyway" on the speaker confirmation work ([#1713](https://github.com/Public-Vinyl-Radio/groovenet/issues/1713)) ([6ded328](https://github.com/Public-Vinyl-Radio/groovenet/commit/6ded3282f6ea9e516bf39fd4113cf783312d9a6f))

## [0.4.12](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.4.11...v0.4.12) (2026-12-26)


### Features

* **chores:** choose stack size, reset or clear the pulled stack, and take logged records out of it ([#1688](https://github.com/Public-Vinyl-Radio/groovenet/issues/1688)) ([27ae48a](https://github.com/Public-Vinyl-Radio/groovenet/commit/27ae48a83547f5e701cb2604289f6ae782b0a169))
* **deploy:** COMPOSE_OVERLAYS and DOWNLOAD_PROVIDERS_DISABLED ([#1680](https://github.com/Public-Vinyl-Radio/groovenet/issues/1680)) ([#1693](https://github.com/Public-Vinyl-Radio/groovenet/issues/1693)) ([1bd0d28](https://github.com/Public-Vinyl-Radio/groovenet/commit/1bd0d284cfc83cd1df7253b771a0717ec1dcafec))
* **ios:** App Store readiness: offline wording, typed pairing, ATS and local network keys, push gating ([#1672](https://github.com/Public-Vinyl-Radio/groovenet/issues/1672)) ([c9916e7](https://github.com/Public-Vinyl-Radio/groovenet/commit/c9916e7bbcb95dfd5a1d5bc7279b9cf98841578f))
* **ios:** Cover Flow view of the Albums list in landscape ([#1666](https://github.com/Public-Vinyl-Radio/groovenet/issues/1666)) ([1708a0c](https://github.com/Public-Vinyl-Radio/groovenet/commit/1708a0c16e34bcb1b4284f628a0a5b78d7d6e5b6))
* **providers:** download provider contract, core attach service and link tables ([#1682](https://github.com/Public-Vinyl-Radio/groovenet/issues/1682)) ([19df94d](https://github.com/Public-Vinyl-Radio/groovenet/commit/19df94d75963c95f9ab7566b5912a9a75fbba8b0))
* **providers:** per-provider download queues with leased REST claims ([#1687](https://github.com/Public-Vinyl-Radio/groovenet/issues/1687)) ([5a2d736](https://github.com/Public-Vinyl-Radio/groovenet/commit/5a2d7366e4b0eb4d4248698433a4031c19efa4f3))
* **providers:** provider registry, health on /api/status and System, provider token scope ([#1683](https://github.com/Public-Vinyl-Radio/groovenet/issues/1683)) ([d10ffc6](https://github.com/Public-Vinyl-Radio/groovenet/commit/d10ffc66ca1035f67672d0e67210790815549a80))
* **providers:** watch folder import provider ([#1692](https://github.com/Public-Vinyl-Radio/groovenet/issues/1692)) ([b1759af](https://github.com/Public-Vinyl-Radio/groovenet/commit/b1759affb12f2965637a32c6c5338c68d97289cd))
* **providers:** yt-dlp as its own provider image ([#1694](https://github.com/Public-Vinyl-Radio/groovenet/issues/1694)) ([50bf686](https://github.com/Public-Vinyl-Radio/groovenet/commit/50bf686913f8754f77283d63e30fac1aed63d632))


### Bug Fixes

* **albums:** album of the day for household profiles without a Discogs library ([#1707](https://github.com/Public-Vinyl-Radio/groovenet/issues/1707)) ([6aadc7a](https://github.com/Public-Vinyl-Radio/groovenet/commit/6aadc7a33f466acb425fcdd31e3fb4c54751c175))
* **albums:** Bandcamp lookup misses "A meets B" artist credits ([#1674](https://github.com/Public-Vinyl-Radio/groovenet/issues/1674)) ([1c12262](https://github.com/Public-Vinyl-Radio/groovenet/commit/1c12262f1cf92904880625a567413df4cb6115f9))
* **ios:** banner taps crash the app ([#1706](https://github.com/Public-Vinyl-Radio/groovenet/issues/1706)) ([76155de](https://github.com/Public-Vinyl-Radio/groovenet/commit/76155de9696972c329ab532efc5383a8858cfd29))
* **push:** send each token to its own APNs environment ([#1646](https://github.com/Public-Vinyl-Radio/groovenet/issues/1646)) ([8cc6ab9](https://github.com/Public-Vinyl-Radio/groovenet/commit/8cc6ab934d035bd38026b35e7d97f0378693700c))
* **push:** validate APNs settings at startup, back off on refused provider tokens, and surface Apple's reason ([#1670](https://github.com/Public-Vinyl-Radio/groovenet/issues/1670)) ([8dba7b7](https://github.com/Public-Vinyl-Radio/groovenet/commit/8dba7b7611e1ab5f14604f4f54e239587c28e52d))

## [0.4.11](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.4.10...v0.4.11) (2026-12-23)


### Features

* **albums:** album of the day with swappable engines and side-level cooldown ([#1631](https://github.com/Public-Vinyl-Radio/groovenet/issues/1631)) ([01ef42f](https://github.com/Public-Vinyl-Radio/groovenet/commit/01ef42fc44c6823cb05e91a797d4c246b8f74ac4))
* **albums:** Ollama shortlist engine and per-engine stats for album of the day ([#1641](https://github.com/Public-Vinyl-Radio/groovenet/issues/1641)) ([23a5505](https://github.com/Public-Vinyl-Radio/groovenet/commit/23a5505b8f8335b086430c6ae35e38636de88aa7))
* **albums:** Today's picks screen for album of the day, with the physical identifier ([#1645](https://github.com/Public-Vinyl-Radio/groovenet/issues/1645)) ([5cf342c](https://github.com/Public-Vinyl-Radio/groovenet/commit/5cf342c07ea55fffa5c2a5439621ef63cd68a7b5))

## [0.4.10](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.4.9...v0.4.10) (2026-12-22)


### Features

* **notifications:** per-category preferences and iOS grouping ([#1617](https://github.com/Public-Vinyl-Radio/groovenet/issues/1617)) ([fef1ef1](https://github.com/Public-Vinyl-Radio/groovenet/commit/fef1ef1b982ed89b054326f12deca79619b71f5b))


### Bug Fixes

* **ios:** load playlist tracks in one batch and keep their order ([#1619](https://github.com/Public-Vinyl-Radio/groovenet/issues/1619)) ([db5f50e](https://github.com/Public-Vinyl-Radio/groovenet/commit/db5f50ebe872ad7d20687c1c3e815900f96987dd))
* **player:** a realistic listener cap and an open-stream gauge on the worker ([#1613](https://github.com/Public-Vinyl-Radio/groovenet/issues/1613)) ([71992d7](https://github.com/Public-Vinyl-Radio/groovenet/commit/71992d7a8f254f84bd8c7dbf88c53c0105fe0d49))
* **telemetry:** expected Discogs marketplace 404s are not errors, and say when price suggestions never work ([#1612](https://github.com/Public-Vinyl-Radio/groovenet/issues/1612)) ([6097303](https://github.com/Public-Vinyl-Radio/groovenet/commit/6097303fa19c6c34f44bb34e1c9e4ca7066e2cb2))

## [0.4.9](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.4.8...v0.4.9) (2026-12-21)


### Features

* **appearance:** split Labels into Labels and Data fonts, and shorter font lists ([#1607](https://github.com/Public-Vinyl-Radio/groovenet/issues/1607)) ([140af97](https://github.com/Public-Vinyl-Radio/groovenet/commit/140af97e5b29edc6b46952a295fc6a0641f61cbd))
* **notifications:** banner notification plumbing and test command ([#1606](https://github.com/Public-Vinyl-Radio/groovenet/issues/1606)) ([02d956d](https://github.com/Public-Vinyl-Radio/groovenet/commit/02d956d2ff1938306050e9fd6efc64dd969261af))
* **notifications:** banners for failed downloads and wantlist price hits ([#1609](https://github.com/Public-Vinyl-Radio/groovenet/issues/1609)) ([ae28a76](https://github.com/Public-Vinyl-Radio/groovenet/commit/ae28a7621261f302645be9f31609e923c94bc0ca))


### Bug Fixes

* **players:** send APNs pushes to production for TestFlight builds ([#1611](https://github.com/Public-Vinyl-Radio/groovenet/issues/1611)) ([00460bb](https://github.com/Public-Vinyl-Radio/groovenet/commit/00460bb254dc28998884ef61a059d72168371117))

## [0.4.8](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.4.7...v0.4.8) (2026-12-21)


### Features

* **appearance:** a Shadows setting to turn the offset shadows off ([#1602](https://github.com/Public-Vinyl-Radio/groovenet/issues/1602)) ([788e94a](https://github.com/Public-Vinyl-Radio/groovenet/commit/788e94a189893fc800eaf96479dc6caabbf33a4b))
* **ios:** album and track rows with ownership, and a better search ([#1598](https://github.com/Public-Vinyl-Radio/groovenet/issues/1598)) ([e85bd95](https://github.com/Public-Vinyl-Radio/groovenet/commit/e85bd95437ffbfb6fa26ca4936b707d7e0672b22))
* **ios:** iOS-native track page with file details ([#1600](https://github.com/Public-Vinyl-Radio/groovenet/issues/1600)) ([f51997f](https://github.com/Public-Vinyl-Radio/groovenet/commit/f51997f695b981f2f79f34988e275eeeb4f1390c))
* **ios:** SF type rule, cleaner Settings and small UX fixes ([#1596](https://github.com/Public-Vinyl-Radio/groovenet/issues/1596)) ([2ba5161](https://github.com/Public-Vinyl-Radio/groovenet/commit/2ba5161421124b346cd69e257281adf8606bf65f))
* **players:** APNs pushes for the iOS lock-screen session ([#1557](https://github.com/Public-Vinyl-Radio/groovenet/issues/1557)) ([0c45093](https://github.com/Public-Vinyl-Radio/groovenet/commit/0c45093bb28b227ce0c1918202cf9840b0609469))


### Bug Fixes

* **enrichment:** send the AI metadata prompt once, with a default written for structured output ([#1590](https://github.com/Public-Vinyl-Radio/groovenet/issues/1590)) ([2918c15](https://github.com/Public-Vinyl-Radio/groovenet/commit/2918c15d0d8219795b121509ab8aabe0e7d9153c))
* **ios:** make the app icon opaque for App Store Connect ([#1575](https://github.com/Public-Vinyl-Radio/groovenet/issues/1575)) ([33f53f5](https://github.com/Public-Vinyl-Radio/groovenet/commit/33f53f5b6db6bad706737f7c1b91ba3451d84a83))
* **player:** clear a lost output's error once the speaker is back ([#1603](https://github.com/Public-Vinyl-Radio/groovenet/issues/1603)) ([05db202](https://github.com/Public-Vinyl-Radio/groovenet/commit/05db202e139415b725587677933a5de14662377c))
* **ui:** small UX fixes (batch 15) ([#1601](https://github.com/Public-Vinyl-Radio/groovenet/issues/1601)) ([547cd87](https://github.com/Public-Vinyl-Radio/groovenet/commit/547cd87753db822d913a701c30568fb9b75bfb8d))

## [0.4.7](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.4.6...v0.4.7) (2026-12-18)


### Features

* **download-worker:** count outbound calls and gamdl/yt-dlp downloads ([#1530](https://github.com/Public-Vinyl-Radio/groovenet/issues/1530)) ([9ea8c2c](https://github.com/Public-Vinyl-Radio/groovenet/commit/9ea8c2ce383f7000ce14c25bd06ea27d550e75ae))
* **groovenet-swift:** server player client and session ([#1545](https://github.com/Public-Vinyl-Radio/groovenet/issues/1545)) ([94b2e16](https://github.com/Public-Vinyl-Radio/groovenet/commit/94b2e16fce286eac11750554f34d820f26b1b260))
* **ios:** "Playing in Lounge" card on Home ([#1546](https://github.com/Public-Vinyl-Radio/groovenet/issues/1546)) ([5ae30d8](https://github.com/Public-Vinyl-Radio/groovenet/commit/5ae30d8edbfacd37164bb189629c57e3eb995ca5))
* **ios:** edit a house player's queue from the phone ([#1548](https://github.com/Public-Vinyl-Radio/groovenet/issues/1548)) ([6d56350](https://github.com/Public-Vinyl-Radio/groovenet/commit/6d56350cd4cb004e59dadf7891a07e09cd77df4a))
* **ios:** lock screen and Control Center controls for house players ([#1549](https://github.com/Public-Vinyl-Radio/groovenet/issues/1549)) ([3a94526](https://github.com/Public-Vinyl-Radio/groovenet/commit/3a9452608421d81f90b28a330cc77bdfc0bf128f))
* **ios:** pair the app with a household token ([#1544](https://github.com/Public-Vinyl-Radio/groovenet/issues/1544)) ([235fc9b](https://github.com/Public-Vinyl-Radio/groovenet/commit/235fc9bf349fdc24b7f1e7bf0c8bd5d7171a03de))
* **ios:** play on house players from the mini player ([#1547](https://github.com/Public-Vinyl-Radio/groovenet/issues/1547)) ([c6533bb](https://github.com/Public-Vinyl-Radio/groovenet/commit/c6533bbdbc0a98fccf8deaa3a2f1da4b1ccae477))
* **proxy:** inbound request hotspots from Caddy access logs ([#1531](https://github.com/Public-Vinyl-Radio/groovenet/issues/1531)) ([54a3508](https://github.com/Public-Vinyl-Radio/groovenet/commit/54a350838fbc62363f42f02da46ef813b089123d))
* **system:** API usage and AI spend card, and groovenet usage ([#1529](https://github.com/Public-Vinyl-Radio/groovenet/issues/1529)) ([49f6a5e](https://github.com/Public-Vinyl-Radio/groovenet/commit/49f6a5e061e140b66327ec66cf6aa26ee62748d5))
* **telemetry:** outboundFetch wrapper and AI usage hook with log sink ([#1524](https://github.com/Public-Vinyl-Radio/groovenet/issues/1524)) ([6be3070](https://github.com/Public-Vinyl-Radio/groovenet/commit/6be3070b8066aec1e2d560650f128e00bbff9e3d))
* **telemetry:** Postgres hourly usage rollup and read API ([#1528](https://github.com/Public-Vinyl-Radio/groovenet/issues/1528)) ([29411c6](https://github.com/Public-Vinyl-Radio/groovenet/commit/29411c640607e6a370e5df0a7dfae1abde60d4f8))
* **telemetry:** route remaining outbound and AI calls through the wrapper ([#1527](https://github.com/Public-Vinyl-Radio/groovenet/issues/1527)) ([bf50dcb](https://github.com/Public-Vinyl-Radio/groovenet/commit/bf50dcbf592e7508771edb8cbe0dd7d45cbc70d0))


### Bug Fixes

* **download-worker:** non-UTF-8 ffmpeg output, Essentia retries, wrapper auth message ([#1554](https://github.com/Public-Vinyl-Radio/groovenet/issues/1554)) ([b4902cf](https://github.com/Public-Vinyl-Radio/groovenet/commit/b4902cfa84410489f8cb2c4307eb0380c6b7dd4b))
* **ios:** show album art on the lock screen for full-size covers ([#1552](https://github.com/Public-Vinyl-Radio/groovenet/issues/1552)) ([5485b6a](https://github.com/Public-Vinyl-Radio/groovenet/commit/5485b6aec423207b1c0c58b256a24ba6ffb14022))
* **system:** tidy the API usage card layout ([#1536](https://github.com/Public-Vinyl-Radio/groovenet/issues/1536)) ([f4a751c](https://github.com/Public-Vinyl-Radio/groovenet/commit/f4a751c57fbc549d6a4b54390ba26e3206be50c4))
* **telemetry:** share usage sink registry and buffer across Next bundles ([#1533](https://github.com/Public-Vinyl-Radio/groovenet/issues/1533)) ([2d51146](https://github.com/Public-Vinyl-Radio/groovenet/commit/2d5114650fb8bdb8add2f014838bf577f06676ca))

## [0.4.6](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.4.5...v0.4.6) (2026-12-15)


### Features

* **deploy:** zero-downtime app deploys behind an in-stack proxy ([#1479](https://github.com/Public-Vinyl-Radio/groovenet/issues/1479)) ([f12b1a6](https://github.com/Public-Vinyl-Radio/groovenet/commit/f12b1a6ca071ca58d50f2e6e0fe7abbaa58ff3e5))
* **fingerprint:** run the set worker on demand instead of always-on ([#1486](https://github.com/Public-Vinyl-Radio/groovenet/issues/1486)) ([7f4d720](https://github.com/Public-Vinyl-Radio/groovenet/commit/7f4d72079a04d0b8925791e31f52ef1288084cd1))
* **ios:** deep links for every screen (groovenet://) ([#1509](https://github.com/Public-Vinyl-Radio/groovenet/issues/1509)) ([70e8298](https://github.com/Public-Vinyl-Radio/groovenet/commit/70e8298d31b0e419f657ce28e1b3957e59c17a1d))
* **ios:** glass mini player and Apple Music-style Now Playing ([#1504](https://github.com/Public-Vinyl-Radio/groovenet/issues/1504)) ([f2edc98](https://github.com/Public-Vinyl-Radio/groovenet/commit/f2edc980dccc3b54ba86717817f5e7e84334db8e))
* **ios:** iOS-native theme pass — headers, no hard shadows, dividers, font setting ([#1503](https://github.com/Public-Vinyl-Radio/groovenet/issues/1503)) ([a855826](https://github.com/Public-Vinyl-Radio/groovenet/commit/a8558262f671beca892ebb8f2ffecbd742eb25cc))
* **ios:** Spins screen matching phone web; remove manual spin logging ([#1508](https://github.com/Public-Vinyl-Radio/groovenet/issues/1508)) ([a8ff37a](https://github.com/Public-Vinyl-Radio/groovenet/commit/a8ff37acde79aab22c6ce697c37b00ab72e5fe86))
* **ios:** widget extension with a Spins widget ([#1510](https://github.com/Public-Vinyl-Radio/groovenet/issues/1510)) ([4f4bad0](https://github.com/Public-Vinyl-Radio/groovenet/commit/4f4bad00d0fe09cbda5c0b316e86a334556f9e5b))
* **player:** hand off player-worker across a deploy without stopping AirPlay ([#1514](https://github.com/Public-Vinyl-Radio/groovenet/issues/1514)) ([cdfc7a7](https://github.com/Public-Vinyl-Radio/groovenet/commit/cdfc7a76035bec583bfecc055bff5469de9ddf16))
* **spins:** log browser and iOS plays as digital spins ([#1461](https://github.com/Public-Vinyl-Radio/groovenet/issues/1461)) ([5c74068](https://github.com/Public-Vinyl-Radio/groovenet/commit/5c74068fc38804e1e82344d4aa6d29513f1344b5))
* **tracks:** get the Apple Music version of a YouTube or SoundCloud file ([#1487](https://github.com/Public-Vinyl-Radio/groovenet/issues/1487)) ([00959b4](https://github.com/Public-Vinyl-Radio/groovenet/commit/00959b46f528dcd9e1214617472efef3f7037266))


### Bug Fixes

* **ai:** move off shut-down gpt-5-mini and gpt-4.1-mini ([#1483](https://github.com/Public-Vinyl-Radio/groovenet/issues/1483)) ([aa1a4df](https://github.com/Public-Vinyl-Radio/groovenet/commit/aa1a4df286a115c0775108aed07555c4973404fb))
* **ci:** restore reformatted test fixtures and fix deploy-prod tests ([#1497](https://github.com/Public-Vinyl-Radio/groovenet/issues/1497)) ([2848a4c](https://github.com/Public-Vinyl-Radio/groovenet/commit/2848a4cef6cb938bbf1e53bbec7805b9932d4ffa))
* **db:** detect a stale collation version on deploy and add db-refresh-collation ([#1512](https://github.com/Public-Vinyl-Radio/groovenet/issues/1512)) ([e3c7e9d](https://github.com/Public-Vinyl-Radio/groovenet/commit/e3c7e9db2e7c900e8ab9c6c252d40f7645b99725))
* **player:** resume a stream from its position after a dropped connection ([#1484](https://github.com/Public-Vinyl-Radio/groovenet/issues/1484)) ([34ec28c](https://github.com/Public-Vinyl-Radio/groovenet/commit/34ec28ce070809d5d434783bb0a0ca0e194b0f5f))

## [0.4.5](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.4.4...v0.4.5) (2026-12-11)


### Features

* **albums:** add to and remove from the Discogs wantlist from Groovenet ([#1417](https://github.com/Public-Vinyl-Radio/groovenet/issues/1417)) ([010cd83](https://github.com/Public-Vinyl-Radio/groovenet/commit/010cd832c0daac68b762286fff20a1c61be5b2c0))
* **albums:** opt-in Bandcamp lookup for wanted albums ([#1414](https://github.com/Public-Vinyl-Radio/groovenet/issues/1414)) ([6159d58](https://github.com/Public-Vinyl-Radio/groovenet/commit/6159d585641ac04e58a2a9ea5ec9e04f8b19df73))
* **apple:** share offline playlist snapshots and refresh ([#1433](https://github.com/Public-Vinyl-Radio/groovenet/issues/1433)) ([3753e6e](https://github.com/Public-Vinyl-Radio/groovenet/commit/3753e6ea057cab4f2e62fc7dca819c16f34cfd24))
* **apple:** share the Swift playlist API client ([#1432](https://github.com/Public-Vinyl-Radio/groovenet/issues/1432)) ([9c05b97](https://github.com/Public-Vinyl-Radio/groovenet/commit/9c05b9782670c804fcb9afa96f2f0b45125f98f5))
* **explore:** Bandcamp discography tool for digs ([#1449](https://github.com/Public-Vinyl-Radio/groovenet/issues/1449)) ([9295a23](https://github.com/Public-Vinyl-Radio/groovenet/commit/9295a23ede629c98bcd3360775f99298a5083e26))
* **explore:** Discogs discographies, labels, style search and masters with library status ([#1439](https://github.com/Public-Vinyl-Radio/groovenet/issues/1439)) ([cb3d62a](https://github.com/Public-Vinyl-Radio/groovenet/commit/cb3d62ae62e6df8bd545790817e735d0f605c339))
* **explore:** exploration log and taste signals ([#1447](https://github.com/Public-Vinyl-Radio/groovenet/issues/1447)) ([d9165a0](https://github.com/Public-Vinyl-Radio/groovenet/commit/d9165a08a257d039aee0900d70b9047137fec0b5))
* **explore:** Explore tab on genre pages, ranked by your taste ([#1451](https://github.com/Public-Vinyl-Radio/groovenet/issues/1451)) ([96f05dd](https://github.com/Public-Vinyl-Radio/groovenet/commit/96f05dd2053bdff611e8ea741f8b19d6c5eb2b71))
* **genres:** compact genre page header, related genres you can open ([#1431](https://github.com/Public-Vinyl-Radio/groovenet/issues/1431)) ([55180bf](https://github.com/Public-Vinyl-Radio/groovenet/commit/55180bf9c143355651ee431bec83363542f532a4))
* **ios:** "Plays well with" on the track page ([#1453](https://github.com/Public-Vinyl-Radio/groovenet/issues/1453)) ([99d3bd3](https://github.com/Public-Vinyl-Radio/groovenet/commit/99d3bd3e7c687ef5af776f1703dc4c5886aa9916))
* **ios:** download offline playlist audio in the background ([#1436](https://github.com/Public-Vinyl-Radio/groovenet/issues/1436)) ([5b93084](https://github.com/Public-Vinyl-Radio/groovenet/commit/5b93084641800a2850d16e6e79e50d1fd89c9b3f))
* **ios:** finish the redesign against the canvas ([#1455](https://github.com/Public-Vinyl-Radio/groovenet/issues/1455)) ([b715574](https://github.com/Public-Vinyl-Radio/groovenet/commit/b715574adc02a738147056b95c5120f3af05ae15))
* **ios:** Home tab ([#1452](https://github.com/Public-Vinyl-Radio/groovenet/issues/1452)) ([a5be2a9](https://github.com/Public-Vinyl-Radio/groovenet/commit/a5be2a9de51f8d1bf4145beac5bb2eb926fe4243))
* **ios:** refresh offline playlists on foreground entry ([#1440](https://github.com/Public-Vinyl-Radio/groovenet/issues/1440)) ([2532914](https://github.com/Public-Vinyl-Radio/groovenet/commit/2532914d8716a31e028e451b9cf4b215a19d6cac))
* **ios:** remove offline playlist copies ([#1448](https://github.com/Public-Vinyl-Radio/groovenet/issues/1448)) ([1365f53](https://github.com/Public-Vinyl-Radio/groovenet/commit/1365f5333d9ff1cd526a90c2484fd76f7ebe6f59))
* **ios:** save playlists for offline playback ([#1429](https://github.com/Public-Vinyl-Radio/groovenet/issues/1429)) ([63ec4c4](https://github.com/Public-Vinyl-Radio/groovenet/commit/63ec4c4d22a8a5cc24237b804f5f5a1cfaaa0344))
* **ios:** shared theme and new tab structure ([#1450](https://github.com/Public-Vinyl-Radio/groovenet/issues/1450)) ([89a1705](https://github.com/Public-Vinyl-Radio/groovenet/commit/89a1705d0a5e6b2421d7fbeb0bd5dc10f30b5ec5))
* **ui:** compact Downloads header, Home sync menu, sidebar shortcut ([#1427](https://github.com/Public-Vinyl-Radio/groovenet/issues/1427)) ([693a0d8](https://github.com/Public-Vinyl-Radio/groovenet/commit/693a0d865dd8a47117bbe202180e9d645c2da40f))
* **ui:** list pages search through the command palette, compact headers ([#1423](https://github.com/Public-Vinyl-Radio/groovenet/issues/1423)) ([4caa6e9](https://github.com/Public-Vinyl-Radio/groovenet/commit/4caa6e993ca3a490e779ce355d05be85a3a144ae))

## [0.4.4](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.4.3...v0.4.4) (2026-12-06)


### Features

* **albums:** "Your copy" timeline on the album page ([#1364](https://github.com/Public-Vinyl-Radio/groovenet/issues/1364)) ([203966b](https://github.com/Public-Vinyl-Radio/groovenet/commit/203966b77c895a9a6a29b758e4e278dd4d9ec2ff))
* **albums:** apply ownership to shelf workflows and suggestions ([#1389](https://github.com/Public-Vinyl-Radio/groovenet/issues/1389)) ([f398a47](https://github.com/Public-Vinyl-Radio/groovenet/commit/f398a47e0815d1e829ca4b4416acc1838a78622e))
* **albums:** Discogs marketplace prices and represses for wanted albums ([#1398](https://github.com/Public-Vinyl-Radio/groovenet/issues/1398)) ([6bcfd7a](https://github.com/Public-Vinyl-Radio/groovenet/commit/6bcfd7aaa198f0b949a1f7eb8367f6dc6c5d403f))
* **albums:** local-model fact extraction with cited sources, opt-in ([#1379](https://github.com/Public-Vinyl-Radio/groovenet/issues/1379)) ([ceaa0f8](https://github.com/Public-Vinyl-Radio/groovenet/commit/ceaa0f8802ea670f602fb850d4b8d55ba7391e48))
* **albums:** ownership status and Discogs wantlist import ([#1388](https://github.com/Public-Vinyl-Radio/groovenet/issues/1388)) ([7e0778f](https://github.com/Public-Vinyl-Radio/groovenet/commit/7e0778f35f812321ecb7b8c8937a68117b0e8285))
* **albums:** promote a wanted album when you buy a different pressing ([#1413](https://github.com/Public-Vinyl-Radio/groovenet/issues/1413)) ([d07cc7e](https://github.com/Public-Vinyl-Radio/groovenet/commit/d07cc7edf3d23bbe41a71b9e00c28f418ce37c04))
* **albums:** show and sort by the original year from Discogs masters ([#1354](https://github.com/Public-Vinyl-Radio/groovenet/issues/1354)) ([a998d0b](https://github.com/Public-Vinyl-Radio/groovenet/commit/a998d0bca42dbeb40dcb4e30e8e70bb935e90bb7))
* **artists:** artist image and bio from Discogs, with manual edits ([#1355](https://github.com/Public-Vinyl-Radio/groovenet/issues/1355)) ([074fddf](https://github.com/Public-Vinyl-Radio/groovenet/commit/074fddf253d9e19ff9ca9403211895fcbf073e76))
* **chores:** swap a record out of a stack and log past care with an estimated date ([#1378](https://github.com/Public-Vinyl-Radio/groovenet/issues/1378)) ([6a74bbd](https://github.com/Public-Vinyl-Radio/groovenet/commit/6a74bbd963bec5e01a312e46c781a3ff7ffb1ac7))
* **cli:** shelf codes in records stack and queue output ([#1373](https://github.com/Public-Vinyl-Radio/groovenet/issues/1373)) ([31510aa](https://github.com/Public-Vinyl-Radio/groovenet/commit/31510aa8e7607130d5f62a969df7b5abc5749de7))
* **downloads:** show wrapper sign-out and AAC fallback ([#1394](https://github.com/Public-Vinyl-Radio/groovenet/issues/1394)) ([6fe648e](https://github.com/Public-Vinyl-Radio/groovenet/commit/6fe648ed926ef64510f0201a6c8e27c0f076286f))
* **enrich:** enrich a whole album in one pass, with one AI call per album ([#1391](https://github.com/Public-Vinyl-Radio/groovenet/issues/1391)) ([48eecff](https://github.com/Public-Vinyl-Radio/groovenet/commit/48eecff135b39cbce15e7c2c4af9b34396abab7b))
* **enrich:** show full YouTube candidate details in album mode ([#1395](https://github.com/Public-Vinyl-Radio/groovenet/issues/1395)) ([b617ebd](https://github.com/Public-Vinyl-Radio/groovenet/commit/b617ebd799acc47c40074a394be6810829725118))
* **install:** verify Discogs credentials against Discogs when entered ([#1339](https://github.com/Public-Vinyl-Radio/groovenet/issues/1339)) ([89353e9](https://github.com/Public-Vinyl-Radio/groovenet/commit/89353e9ffe2bc3fbebfdd80123bac7291dad39c6))
* **library:** album context from Wikipedia and Wikidata, opt-in ([#1377](https://github.com/Public-Vinyl-Radio/groovenet/issues/1377)) ([0ef4793](https://github.com/Public-Vinyl-Radio/groovenet/commit/0ef47936dfbfe27b645db682d2fef2a8c0239007))
* **library:** artist context from Wikipedia, Wikidata and Commons, opt-in ([#1372](https://github.com/Public-Vinyl-Radio/groovenet/issues/1372)) ([a2abcd1](https://github.com/Public-Vinyl-Radio/groovenet/commit/a2abcd1cf0fc548ccb92913b4e573babb319da2e))
* **recommendations:** era_year for the original year on reissues only ([#1367](https://github.com/Public-Vinyl-Radio/groovenet/issues/1367)) ([3391283](https://github.com/Public-Vinyl-Radio/groovenet/commit/3391283b54e9cb4b28169f69a088bcc135ca82b8))
* **recommendations:** opt-in era_year for an original-year era signal ([#1363](https://github.com/Public-Vinyl-Radio/groovenet/issues/1363)) ([305877d](https://github.com/Public-Vinyl-Radio/groovenet/commit/305877db7f9066c00c73a1b8cef0cb19f9a819e3))


### Bug Fixes

* **deps:** bump cross-spawn to 7.1.2 for CVE-2026-137199 ([#1374](https://github.com/Public-Vinyl-Radio/groovenet/issues/1374)) ([0088247](https://github.com/Public-Vinyl-Radio/groovenet/commit/00882476fe584d8861ef26ddccba99e29a45c345))


### Performance Improvements

* **genres:** batch proposal decisions instead of per-row queries ([#1375](https://github.com/Public-Vinyl-Radio/groovenet/issues/1375)) ([693bfad](https://github.com/Public-Vinyl-Radio/groovenet/commit/693bfad57cc02749cec004d9eac8b4b4e5caa693))

## [0.4.3](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.4.2...v0.4.3) (2026-11-28)


### Features

* **albums:** "About this record" from saved Discogs data ([#1337](https://github.com/Public-Vinyl-Radio/groovenet/issues/1337)) ([912446f](https://github.com/Public-Vinyl-Radio/groovenet/commit/912446f1e2fe1431dbb299ae4da249f5bc7dfd93))
* **backup:** keep lossless out of the remote, add an optional local backup disk ([#1320](https://github.com/Public-Vinyl-Radio/groovenet/issues/1320)) ([4c5f38d](https://github.com/Public-Vinyl-Radio/groovenet/commit/4c5f38d98a9bbeace20517770d7d6a8935fe8d89))
* **cli:** single-match queue add, replace help, friend and audio filters on search ([#1328](https://github.com/Public-Vinyl-Radio/groovenet/issues/1328)) ([9e51fba](https://github.com/Public-Vinyl-Radio/groovenet/commit/9e51fba4b5e49486007ca6e785f202d2f2e34c00))
* **deploy:** host-local .env.host for deploy settings ([#1316](https://github.com/Public-Vinyl-Radio/groovenet/issues/1316)) ([aaf1079](https://github.com/Public-Vinyl-Radio/groovenet/commit/aaf1079dc92701f491a87da984d30a32c2991f39))
* **deploy:** interactive picker for recent releases and release candidates ([#1322](https://github.com/Public-Vinyl-Radio/groovenet/issues/1322)) ([9cc166d](https://github.com/Public-Vinyl-Radio/groovenet/commit/9cc166d6f0e9d46a61ff2d52f453bc74057aa401))
* **deploy:** read a 1Password service account token from a file ([#1324](https://github.com/Public-Vinyl-Radio/groovenet/issues/1324)) ([fc190ad](https://github.com/Public-Vinyl-Radio/groovenet/commit/fc190ad0ae7ed0c9cf27873b87fd3a0fbb3d0e2e))
* **settings:** contextual guidance for missing optional API keys ([#1319](https://github.com/Public-Vinyl-Radio/groovenet/issues/1319)) ([f3f0a2e](https://github.com/Public-Vinyl-Radio/groovenet/commit/f3f0a2e94acc389dcb786a0220f8bdb780965bd0))


### Bug Fixes

* **backup:** store the backup policy in Postgres ([#1325](https://github.com/Public-Vinyl-Radio/groovenet/issues/1325)) ([1105518](https://github.com/Public-Vinyl-Radio/groovenet/commit/11055189c577fdb465becc37818404de00e6f443))
* **deploy:** stop deploy-pick hanging when git fetch waits on SSH ([#1323](https://github.com/Public-Vinyl-Radio/groovenet/issues/1323)) ([f69f960](https://github.com/Public-Vinyl-Radio/groovenet/commit/f69f96023d57a91dc9b386a7a7ca5d6f9eef2d2e))

## [0.4.2](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.4.1...v0.4.2) (2026-11-26)


### Features

* **audio:** keep the AAC file alongside the lossless FLAC ([#1312](https://github.com/Public-Vinyl-Radio/groovenet/issues/1312)) ([fe7463e](https://github.com/Public-Vinyl-Radio/groovenet/commit/fe7463e427a2747262e86073921af6b61643ba32))
* **playlists:** playlist owners and private playlists ([#1313](https://github.com/Public-Vinyl-Radio/groovenet/issues/1313)) ([18d5ac6](https://github.com/Public-Vinyl-Radio/groovenet/commit/18d5ac6e83851efd99955528b4ddf68569be9051))


### Bug Fixes

* **deploy:** honour COMPOSE_PROFILES when server players are enabled ([#1307](https://github.com/Public-Vinyl-Radio/groovenet/issues/1307)) ([cdbea79](https://github.com/Public-Vinyl-Radio/groovenet/commit/cdbea79f0421d9340682bb2541c3db2c1bf26895))
* **download-worker:** publish downloaded audio world-readable for server players ([#1308](https://github.com/Public-Vinyl-Radio/groovenet/issues/1308)) ([59624f1](https://github.com/Public-Vinyl-Radio/groovenet/commit/59624f1cd9fd0fe94de9a7a3aaad6c4d879a92bf))

## [0.4.1](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.4.0...v0.4.1) (2026-11-26)


### Features

* **appearance:** Maple Mono, a compact font picker, and fonts installed on this device ([#1296](https://github.com/Public-Vinyl-Radio/groovenet/issues/1296)) ([a9da1c7](https://github.com/Public-Vinyl-Radio/groovenet/commit/a9da1c7b3f54e2a2a04e112a60a18ae84b03602d))
* **appearance:** separate outline colour from ink in custom palettes ([#1297](https://github.com/Public-Vinyl-Radio/groovenet/issues/1297)) ([90b2966](https://github.com/Public-Vinyl-Radio/groovenet/commit/90b296626b227e85d0e773b4cabef12ab4e48d97))
* **auth:** household profiles with a profile picker and API tokens ([#1286](https://github.com/Public-Vinyl-Radio/groovenet/issues/1286)) ([2f3f674](https://github.com/Public-Vinyl-Radio/groovenet/commit/2f3f674f7be954473227d4074fb7cd9f6cc93417))
* **download-worker:** build and run the lossless wrapper on arm64 as well as amd64 ([#1304](https://github.com/Public-Vinyl-Radio/groovenet/issues/1304)) ([737773f](https://github.com/Public-Vinyl-Radio/groovenet/commit/737773faa628644e1e82fb69438c763fb1a11124))
* **download-worker:** scaffold opt-in lossless wrapper and settings ([#1300](https://github.com/Public-Vinyl-Radio/groovenet/issues/1300)) ([a106e97](https://github.com/Public-Vinyl-Radio/groovenet/commit/a106e97572400a5d78e632a419e645d392d20469))
* **download-worker:** store ALAC downloads as lossless FLAC ([#1299](https://github.com/Public-Vinyl-Radio/groovenet/issues/1299)) ([3a69576](https://github.com/Public-Vinyl-Radio/groovenet/commit/3a6957658df15c4d5e7325f5af3fd6c94ff0de14))
* **ratings:** per-profile star ratings ([#1303](https://github.com/Public-Vinyl-Radio/groovenet/issues/1303)) ([5ddc3f5](https://github.com/Public-Vinyl-Radio/groovenet/commit/5ddc3f50740cc53221a7eca0c6d8b65ce1b95e38))


### Bug Fixes

* **player:** show browser decode failures and stop playback ([#1298](https://github.com/Public-Vinyl-Radio/groovenet/issues/1298)) ([95b7b50](https://github.com/Public-Vinyl-Radio/groovenet/commit/95b7b501491bcf009d5020ff8343b54a522e0740))
* **worktree:** stream seed restores and stop startup on restore failure ([#1306](https://github.com/Public-Vinyl-Radio/groovenet/issues/1306)) ([f82a118](https://github.com/Public-Vinyl-Radio/groovenet/commit/f82a11866a42e64a56a0e48dc37ce5fa092a065a))

## [0.4.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.22...v0.4.0) (2026-11-25)


### ⚠ BREAKING CHANGES

* **client:** trust a custom CA with ca_cert instead of disabling TLS verification ([#1287](https://github.com/Public-Vinyl-Radio/groovenet/issues/1287))

### Features

* **client:** trust a custom CA with ca_cert instead of disabling TLS verification ([#1287](https://github.com/Public-Vinyl-Radio/groovenet/issues/1287)) ([660adab](https://github.com/Public-Vinyl-Radio/groovenet/commit/660adabdbcc239ed6f9370d2ecd485fba7ca5486))
* **deploy:** Tailscale-only access for the install script ([#1285](https://github.com/Public-Vinyl-Radio/groovenet/issues/1285)) ([49b4bbc](https://github.com/Public-Vinyl-Radio/groovenet/commit/49b4bbcfc31378cc7dae22f87cd9102d797b8c0e))
* **embeddings:** local embedding model so suggestions work without an OpenAI key ([#1281](https://github.com/Public-Vinyl-Radio/groovenet/issues/1281)) ([5123cc5](https://github.com/Public-Vinyl-Radio/groovenet/commit/5123cc5b478343b1a6198c878c0a12246ca8f5f7))
* **import:** run the Discogs import as a background job ([#1278](https://github.com/Public-Vinyl-Radio/groovenet/issues/1278)) ([83b4e87](https://github.com/Public-Vinyl-Radio/groovenet/commit/83b4e8714661fc3cb6cdd5be359d0f099542aa45))
* **onboarding:** empty states and first-import guidance for an empty library ([#1275](https://github.com/Public-Vinyl-Radio/groovenet/issues/1275)) ([91dd393](https://github.com/Public-Vinyl-Radio/groovenet/commit/91dd39340c06c2a81a58f8150ce838d35a67f9e0))
* **ui:** playlist suggestions add without reloading, dock only when roomy, and name their target ([#1271](https://github.com/Public-Vinyl-Radio/groovenet/issues/1271)) ([1f8ef70](https://github.com/Public-Vinyl-Radio/groovenet/commit/1f8ef7021df12d7dc216299c60fe5b98dca3b8c6))


### Bug Fixes

* **deps:** override node-gyp and xml2js to clear tar/request advisories ([#1290](https://github.com/Public-Vinyl-Radio/groovenet/issues/1290)) ([b03d9dd](https://github.com/Public-Vinyl-Radio/groovenet/commit/b03d9dd9d3189b3fd6a35faca6274d69fc96a846))
* **player:** explain a lost speaker, say when it's back, and reclaim it on play ([#1277](https://github.com/Public-Vinyl-Radio/groovenet/issues/1277)) ([7996797](https://github.com/Public-Vinyl-Radio/groovenet/commit/799679767cdd544901a4fff796fe7615168990fd))
* **security:** constant console format strings and escape the inline appearance script ([#1289](https://github.com/Public-Vinyl-Radio/groovenet/issues/1289)) ([509eda3](https://github.com/Public-Vinyl-Radio/groovenet/commit/509eda36ab1b01fc968b295567505e68b7d9bbc1))

## [0.3.22](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.21...v0.3.22) (2026-11-22)


### Features

* **security:** compose guardrails, capability drops and memory limits ([#1263](https://github.com/Public-Vinyl-Radio/groovenet/issues/1263)) ([dccd756](https://github.com/Public-Vinyl-Radio/groovenet/commit/dccd75666a086b394caec3d037df8cd8d1054310))
* **security:** read-only root filesystems ([#1265](https://github.com/Public-Vinyl-Radio/groovenet/issues/1265)) ([52d32c6](https://github.com/Public-Vinyl-Radio/groovenet/commit/52d32c6edc986a4c9b9cca2176cc5ae2f06358ea))
* **security:** response security headers and Redis rate limiting ([#1266](https://github.com/Public-Vinyl-Radio/groovenet/issues/1266)) ([fcb53c0](https://github.com/Public-Vinyl-Radio/groovenet/commit/fcb53c0957f2fc54f324e51ace22b9f47828c88b))
* **security:** run every image as a non-root user ([#1264](https://github.com/Public-Vinyl-Radio/groovenet/issues/1264)) ([1bdd142](https://github.com/Public-Vinyl-Radio/groovenet/commit/1bdd142f3ede30fb4b8f9c6c9afd60716a4d45ac))
* **ui:** per-device appearance overrides, with the saved setting as the default ([#1262](https://github.com/Public-Vinyl-Radio/groovenet/issues/1262)) ([a17e378](https://github.com/Public-Vinyl-Radio/groovenet/commit/a17e3786054383cf4dbb730e5bcc1d370f8fdfaf))


### Bug Fixes

* **ci:** release-please job runs without a checkout, skipping mark-latest and the install bundle ([#1254](https://github.com/Public-Vinyl-Radio/groovenet/issues/1254)) ([02df833](https://github.com/Public-Vinyl-Radio/groovenet/commit/02df833a9a276590a84c18e824626ff5ff9aba1a))
* **migrate:** preflight backfill finds migrations in the migrator image ([#1255](https://github.com/Public-Vinyl-Radio/groovenet/issues/1255)) ([9a71f54](https://github.com/Public-Vinyl-Radio/groovenet/commit/9a71f54b40f432e9df57ab89b158a5dda9b3ac93))
* **ui:** UX polish batch 10 — album row tags, home layout, more font choices ([#1250](https://github.com/Public-Vinyl-Radio/groovenet/issues/1250)) ([5003b15](https://github.com/Public-Vinyl-Radio/groovenet/commit/5003b15fddc884b72968cd7626a341676b7657f1))

## [0.3.21](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.20...v0.3.21) (2026-11-21)


### Features

* **compose:** run migrations on every docker compose up ([#1242](https://github.com/Public-Vinyl-Radio/groovenet/issues/1242)) ([1a99dbd](https://github.com/Public-Vinyl-Radio/groovenet/commit/1a99dbdcb51c753df95f8117f77fa6c3cd7e8e75))
* **deploy:** one-line install script ([#1249](https://github.com/Public-Vinyl-Radio/groovenet/issues/1249)) ([80ad98e](https://github.com/Public-Vinyl-Radio/groovenet/commit/80ad98e04bca3abd6c8ba79e6682ce850d4fcbe4))

## [0.3.20](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.19...v0.3.20) (2026-11-19)


### Features

* **albums:** one album card with a compact size for scrollers ([#1181](https://github.com/Public-Vinyl-Radio/groovenet/issues/1181)) ([7f50def](https://github.com/Public-Vinyl-Radio/groovenet/commit/7f50def34496ba7c5c8176d6cf117f12ca38bafd))
* **analytics:** record which suggestions are shown and used, and from which source ([#1186](https://github.com/Public-Vinyl-Radio/groovenet/issues/1186)) ([4b90bc6](https://github.com/Public-Vinyl-Radio/groovenet/commit/4b90bc61c40c7c361d226749e2a820b2161377be))
* **cli:** file genre and lyrics in embedding eval exports ([#1170](https://github.com/Public-Vinyl-Radio/groovenet/issues/1170) eval: no-go) ([#1184](https://github.com/Public-Vinyl-Radio/groovenet/issues/1184)) ([8bf1944](https://github.com/Public-Vinyl-Radio/groovenet/commit/8bf19446e8deb6ea3c2bd55a96ad7bf067ff405a))
* **eval:** compare ranking profiles with metrics and blind review ([#1209](https://github.com/Public-Vinyl-Radio/groovenet/issues/1209)) ([67e099b](https://github.com/Public-Vinyl-Radio/groovenet/commit/67e099b01cabb34dd75a64b61d9da971cc9499e1))
* **ga-service:** order playlists by the active ranking profile ([#1207](https://github.com/Public-Vinyl-Radio/groovenet/issues/1207)) ([32e2e3a](https://github.com/Public-Vinyl-Radio/groovenet/commit/32e2e3af4c46bc82d674001bf495242864c1c872))
* **ranking:** Beatmatcher requires a genre match ([#1230](https://github.com/Public-Vinyl-Radio/groovenet/issues/1230)) ([ff99ffe](https://github.com/Public-Vinyl-Radio/groovenet/commit/ff99ffec4befcfbb2a0aaa609d700c0b83ec147d))
* **ranking:** export, import and share ranking profiles ([#1208](https://github.com/Public-Vinyl-Radio/groovenet/issues/1208)) ([2e71761](https://github.com/Public-Vinyl-Radio/groovenet/commit/2e71761d05f53a626cb884d51a8d9d1d95aef28d))
* **ranking:** normalise similarity signals within the candidate pool ([#1221](https://github.com/Public-Vinyl-Radio/groovenet/issues/1221)) ([ec2e50a](https://github.com/Public-Vinyl-Radio/groovenet/commit/ec2e50a91906e6a1f5545b0a20b7bd082f0338bf))
* **ranking:** one ranker contract with per-signal score breakdown ([#1198](https://github.com/Public-Vinyl-Radio/groovenet/issues/1198)) ([ac5132a](https://github.com/Public-Vinyl-Radio/groovenet/commit/ac5132a6e6cf683ccf245e2f3e59b6a5af480518))
* **ranking:** ranking profiles with Beatmatcher and Selector presets ([#1199](https://github.com/Public-Vinyl-Radio/groovenet/issues/1199)) ([81b68f5](https://github.com/Public-Vinyl-Radio/groovenet/commit/81b68f541f40fa0e6b82ce8897ccbdd0749a098b))
* **tracks:** show file genre and an owner-only lyrics panel ([#1176](https://github.com/Public-Vinyl-Radio/groovenet/issues/1176)) ([b305cd6](https://github.com/Public-Vinyl-Radio/groovenet/commit/b305cd6addc2e8028416ce6f2d882a43183cff3a))
* **ui:** track page on phones — title, lyrics dialog, genre rows, file meta, scope toggle ([#1229](https://github.com/Public-Vinyl-Radio/groovenet/issues/1229)) ([55d4d35](https://github.com/Public-Vinyl-Radio/groovenet/commit/55d4d357753c758cacd49e8486af0e648706fdd1))


### Bug Fixes

* **albums:** run artist credit imports in the caller's transaction ([#1228](https://github.com/Public-Vinyl-Radio/groovenet/issues/1228)) ([a9ad8db](https://github.com/Public-Vinyl-Radio/groovenet/commit/a9ad8db53aeddfeeaf31c96a5e2f74965805b7fc))
* **app:** keep lossless uploads as FLAC and run ffmpeg without a shell ([#1179](https://github.com/Public-Vinyl-Radio/groovenet/issues/1179)) ([6a68c4b](https://github.com/Public-Vinyl-Radio/groovenet/commit/6a68c4ba04a283c1a9cd3e16ab244d4514198a4b))
* **discogs:** resume interrupted syncs and checkpoint the manifest ([#1183](https://github.com/Public-Vinyl-Radio/groovenet/issues/1183)) ([d8fe4fe](https://github.com/Public-Vinyl-Radio/groovenet/commit/d8fe4fe76190f1264092dc0b8f18909a8adea770))
* **download-worker:** stop passing unsupported --audio-quality to gamdl ([#1154](https://github.com/Public-Vinyl-Radio/groovenet/issues/1154)) ([e03c3c6](https://github.com/Public-Vinyl-Radio/groovenet/commit/e03c3c6ac6e7beebf7674c9cec4f18ae2edbc388))
* **ingest:** retryable response for an incomplete upload ([#1227](https://github.com/Public-Vinyl-Radio/groovenet/issues/1227)) ([17901aa](https://github.com/Public-Vinyl-Radio/groovenet/commit/17901aadcf3e5383da4e941c75f3a43251f38468))
* **player:** retry a failed engine release instead of requiring a worker restart ([#1178](https://github.com/Public-Vinyl-Radio/groovenet/issues/1178)) ([5405f4b](https://github.com/Public-Vinyl-Radio/groovenet/commit/5405f4b140008650ea6d5bfd602d34c5830f0bab))
* **ranking:** Camelot key rule reads stored key spellings ([#1220](https://github.com/Public-Vinyl-Radio/groovenet/issues/1220)) ([29534d1](https://github.com/Public-Vinyl-Radio/groovenet/commit/29534d1e3e894f6a8f253fe985abec9f2d7b00b7))
* **ui:** menu items open their dialog after the menu closes ([#1236](https://github.com/Public-Vinyl-Radio/groovenet/issues/1236)) ([94164d6](https://github.com/Public-Vinyl-Radio/groovenet/commit/94164d6fc44445cd349993ee694a4bb613ed067f))
* **ui:** UX polish batch 8 — row covers, player cover border, card title face, palette rows ([#1215](https://github.com/Public-Vinyl-Radio/groovenet/issues/1215)) ([152eb84](https://github.com/Public-Vinyl-Radio/groovenet/commit/152eb84d77c982c7626abe222f72dce75d7bffce))
* **ui:** UX polish batch 9 — track page, ranking settings, playlist header and save, genre cells ([#1237](https://github.com/Public-Vinyl-Radio/groovenet/issues/1237)) ([2e96c99](https://github.com/Public-Vinyl-Radio/groovenet/commit/2e96c999b84b24f357ef072e1b278c948c0db4c9))
* **worktree:** give each worktree its own Postgres password ([#1175](https://github.com/Public-Vinyl-Radio/groovenet/issues/1175)) ([7ee46c1](https://github.com/Public-Vinyl-Radio/groovenet/commit/7ee46c19d9ae6e13740361f726a849fed412aa2c))
* **worktree:** never block setup on the 1Password approval prompt ([#1226](https://github.com/Public-Vinyl-Radio/groovenet/issues/1226)) ([3cf357a](https://github.com/Public-Vinyl-Radio/groovenet/commit/3cf357af94e58b578f433e4fc14504a95befa6ab))

## [0.3.19](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.18...v0.3.19) (2026-11-11)


### Features

* **artists:** grouped A–Z list with a jump index ([#1158](https://github.com/Public-Vinyl-Radio/groovenet/issues/1158)) ([7bb6682](https://github.com/Public-Vinyl-Radio/groovenet/commit/7bb66823848887bef63f10ffe203293c22cb755a))
* **cli:** guided split in artists review ([#1159](https://github.com/Public-Vinyl-Radio/groovenet/issues/1159)) ([a03ed77](https://github.com/Public-Vinyl-Radio/groovenet/commit/a03ed77ca65215b82447f60d0c60ed2f49f922f7))
* **settings:** offer mono fonts for body text ([#1165](https://github.com/Public-Vinyl-Radio/groovenet/issues/1165)) ([3146679](https://github.com/Public-Vinyl-Radio/groovenet/commit/3146679d21d1ef7115c65ddb264fb1cf454adaa8))
* **tracks:** backfill and store ISRC for tracks with an Apple Music link ([#1166](https://github.com/Public-Vinyl-Radio/groovenet/issues/1166)) ([43e83ec](https://github.com/Public-Vinyl-Radio/groovenet/commit/43e83ec22e1a7e9df9ee4385d5b7c3aea51fadec))
* **tracks:** import composer, genre and lyrics from embedded tags ([#1164](https://github.com/Public-Vinyl-Radio/groovenet/issues/1164)) ([0b6d57c](https://github.com/Public-Vinyl-Radio/groovenet/commit/0b6d57c982026d39276913d3c3594395f5a1f956))


### Bug Fixes

* **worktree:** herdr-done supports the herdr app ([#1168](https://github.com/Public-Vinyl-Radio/groovenet/issues/1168)) ([a99ccfc](https://github.com/Public-Vinyl-Radio/groovenet/commit/a99ccfc5f0d86caac71c9fc35f52ad57b4b7bdea))

## [0.3.18](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.17...v0.3.18) (2026-11-09)


### Features

* **artists:** add shared identities, aliases and credits ([#1061](https://github.com/Public-Vinyl-Radio/groovenet/issues/1061)) ([1f334e8](https://github.com/Public-Vinyl-Radio/groovenet/commit/1f334e82b5213f5ff9b0b63fbe6ec46e90f8b477))
* **artists:** artist filter on search and an artists index ([#1077](https://github.com/Public-Vinyl-Radio/groovenet/issues/1077)) ([72a22a1](https://github.com/Public-Vinyl-Radio/groovenet/commit/72a22a1c825db8f76d9a8c5cb4fefbcdf017d8fb))
* **artists:** artist page at /artists/[slug] ([#1068](https://github.com/Public-Vinyl-Radio/groovenet/issues/1068)) ([365cb9d](https://github.com/Public-Vinyl-Radio/groovenet/commit/365cb9d547b5e5e591e6de20a4cfcbb136e91cf2))
* **artists:** artists in the API, client, CLI and MCP ([#1071](https://github.com/Public-Vinyl-Radio/groovenet/issues/1071)) ([3464d5c](https://github.com/Public-Vinyl-Radio/groovenet/commit/3464d5cfc0f39b1f4128bc06f3c59d2a0ea754f5))
* **artists:** capture Discogs artist credits on import ([#1065](https://github.com/Public-Vinyl-Radio/groovenet/issues/1065)) ([fe0a5e8](https://github.com/Public-Vinyl-Radio/groovenet/commit/fe0a5e8813b4d6252135f330e17b0a93cd345312))
* **artists:** reconcile and backfill existing albums and tracks ([#1067](https://github.com/Public-Vinyl-Radio/groovenet/issues/1067)) ([8290241](https://github.com/Public-Vinyl-Radio/groovenet/commit/8290241e27abb5833f8c97e083b6d0a51b52425f))
* **artists:** review, merge and split artists from the CLI ([#1069](https://github.com/Public-Vinyl-Radio/groovenet/issues/1069)) ([08a30bc](https://github.com/Public-Vinyl-Radio/groovenet/commit/08a30bc63abba387b3ca37ddfad44aba56422b43))
* **brick:** add native REST and SSE client with reconnects ([#1106](https://github.com/Public-Vinyl-Radio/groovenet/issues/1106)) ([7969697](https://github.com/Public-Vinyl-Radio/groovenet/commit/7969697b8e4432dc0500971043bb3f8cd6a1851c))
* **brick:** browse saved playlists and play or enqueue tracks ([#1110](https://github.com/Public-Vinyl-Radio/groovenet/issues/1110)) ([d5dcf17](https://github.com/Public-Vinyl-Radio/groovenet/commit/d5dcf17cbf37a6460aeb6d4c878f522e8b3d0f7f))
* **brick:** establish native app and desktop mock preview ([#1105](https://github.com/Public-Vinyl-Radio/groovenet/issues/1105)) ([0bb55bb](https://github.com/Public-Vinyl-Radio/groovenet/commit/0bb55bb3bfa978ae1a1efa11b67ac608728b72a0))
* **brick:** follow selected players with Now Playing controls ([#1109](https://github.com/Public-Vinyl-Radio/groovenet/issues/1109)) ([8129c3c](https://github.com/Public-Vinyl-Radio/groovenet/commit/8129c3cdb3e93765c3761fb096df002e2a588025))
* **brick:** select player outputs with explicit takeover handling ([#1118](https://github.com/Public-Vinyl-Radio/groovenet/issues/1118)) ([5dc97d0](https://github.com/Public-Vinyl-Radio/groovenet/commit/5dc97d0928f2e4a1dcbdfc87e879145fc5662f5d))
* **brick:** view and edit the shared server queue ([#1111](https://github.com/Public-Vinyl-Radio/groovenet/issues/1111)) ([5a58381](https://github.com/Public-Vinyl-Radio/groovenet/commit/5a5838150be50aef29af5d1406104c08895bdf0a))
* **chores:** show shelf codes and a card view for the pulled stack ([#1011](https://github.com/Public-Vinyl-Radio/groovenet/issues/1011)) ([3294504](https://github.com/Public-Vinyl-Radio/groovenet/commit/32945041cd86375051e101841f12992ab8ce34b8))
* **dev:** compose profiles so worktrees run only the services a task needs ([#1131](https://github.com/Public-Vinyl-Radio/groovenet/issues/1131)) ([e852935](https://github.com/Public-Vinyl-Radio/groovenet/commit/e852935b48447f6741f2f6877b3aa09d059eb192))
* **player:** add quality badges and File info ([#1057](https://github.com/Public-Vinyl-Radio/groovenet/issues/1057)) ([8df48db](https://github.com/Public-Vinyl-Radio/groovenet/commit/8df48db155a16e2d55ae2b46b22550b1c0d5cf35))
* **player:** Homebrew formula updates on player releases ([#1007](https://github.com/Public-Vinyl-Radio/groovenet/issues/1007)) ([57a5972](https://github.com/Public-Vinyl-Radio/groovenet/commit/57a597209e92a93b46968849c721f0f261ab7bae))
* **playlists:** Suggestions bottom sheet on phones ([#1040](https://github.com/Public-Vinyl-Radio/groovenet/issues/1040)) ([4cc6432](https://github.com/Public-Vinyl-Radio/groovenet/commit/4cc6432d1eee5eab2d113bf6ded14c4c9b5b3746))
* **playlists:** Suggestions panel with one-tap add after a track ([#1039](https://github.com/Public-Vinyl-Radio/groovenet/issues/1039)) ([1ac5479](https://github.com/Public-Vinyl-Radio/groovenet/commit/1ac547983f43f71d7e1fea767d0d7ecbd1840b3d))
* **suggestions:** rank candidates with variety and mix fit ([#1036](https://github.com/Public-Vinyl-Radio/groovenet/issues/1036)) ([256ef41](https://github.com/Public-Vinyl-Radio/groovenet/commit/256ef4188f817c3fd405d7f5c7e0ba94b91423d9))
* **system:** orphan scan for audio files without tracks and tracks with missing files ([#1055](https://github.com/Public-Vinyl-Radio/groovenet/issues/1055)) ([440321e](https://github.com/Public-Vinyl-Radio/groovenet/commit/440321e3a5586ac93661f34c14f4f58903ade6da))
* **system:** Storage section with file totals, breakdown by source and codec, and free space ([#1060](https://github.com/Public-Vinyl-Radio/groovenet/issues/1060)) ([2a4a0ae](https://github.com/Public-Vinyl-Radio/groovenet/commit/2a4a0ae6c6924e1a89695bcd3cc21d5f0a10d20b))
* **tracks:** backfill audio file metadata and source for existing files ([#1058](https://github.com/Public-Vinyl-Radio/groovenet/issues/1058)) ([f4f2ecf](https://github.com/Public-Vinyl-Radio/groovenet/commit/f4f2ecf88214174caec2436c6deaa2fb733ca63b))
* **tracks:** persist local audio metadata and source ([#1056](https://github.com/Public-Vinyl-Radio/groovenet/issues/1056)) ([6d30191](https://github.com/Public-Vinyl-Radio/groovenet/commit/6d30191f592b3a4a45653b9e0b93c790756d8c2e))
* **ui:** add command palette page scopes and actions ([#1148](https://github.com/Public-Vinyl-Radio/groovenet/issues/1148)) ([b1e4c6e](https://github.com/Public-Vinyl-Radio/groovenet/commit/b1e4c6e0034f86adbb113c94dc0e0979cb6cca21))
* **ui:** card header rows for home's single-card sections ([#1134](https://github.com/Public-Vinyl-Radio/groovenet/issues/1134)) ([a1fe97c](https://github.com/Public-Vinyl-Radio/groovenet/commit/a1fe97c705ffce832535c03a03c6637961f0d16d))
* **ui:** command palette phase 1: search first, ⌘K from inputs, one row per result ([#1144](https://github.com/Public-Vinyl-Radio/groovenet/issues/1144)) ([eada001](https://github.com/Public-Vinyl-Radio/groovenet/commit/eada0012e467a265af4d30b575772c2eb2e17bb6))
* **ui:** command palette phase 3: richer rows, secondary actions, preview pane ([#1149](https://github.com/Public-Vinyl-Radio/groovenet/issues/1149)) ([675d145](https://github.com/Public-Vinyl-Radio/groovenet/commit/675d145b37d66f2e72d4d7d9469f3cb40787b597))
* **ui:** command palette phase 4: phone search screen ([#1153](https://github.com/Public-Vinyl-Radio/groovenet/issues/1153)) ([95d89ab](https://github.com/Public-Vinyl-Radio/groovenet/commit/95d89abf4ebe57218eef8f052a6a5f946228acf7))
* **ui:** link artist names to artist pages ([#1076](https://github.com/Public-Vinyl-Radio/groovenet/issues/1076)) ([2b31706](https://github.com/Public-Vinyl-Radio/groovenet/commit/2b31706eecc2806da0d1860a1e755d8892d57c23))
* **ui:** SuggestionRow, one row for every suggestions list ([#1035](https://github.com/Public-Vinyl-Radio/groovenet/issues/1035)) ([e19939c](https://github.com/Public-Vinyl-Radio/groovenet/commit/e19939cd79785e84c1e4619156a595d1e34ea992))


### Bug Fixes

* **artists:** keep the inverted sort name for X, The artists ([#1085](https://github.com/Public-Vinyl-Radio/groovenet/issues/1085)) ([1dfcea1](https://github.com/Public-Vinyl-Radio/groovenet/commit/1dfcea1124454894972a773b1703a7aea60a8e17))
* **artists:** link credited artists when the display string differs from the credit name ([#1081](https://github.com/Public-Vinyl-Radio/groovenet/issues/1081)) ([6057149](https://github.com/Public-Vinyl-Radio/groovenet/commit/6057149a032b27c7739c5cfedbcc744e6499cafb))
* **artists:** readable artist slugs with a separate identity key and old-slug redirects ([#1082](https://github.com/Public-Vinyl-Radio/groovenet/issues/1082)) ([5993d44](https://github.com/Public-Vinyl-Radio/groovenet/commit/5993d4456278a30eee4b52919644bc5735b4fa35))
* **cli:** show artist, album and track names in artists review ([#1087](https://github.com/Public-Vinyl-Radio/groovenet/issues/1087)) ([5fbb997](https://github.com/Public-Vinyl-Radio/groovenet/commit/5fbb9977fb9a04d1b66e084c8d8edd0270f7f10c))
* **dev:** open herdr-task workspaces in the background ([#1130](https://github.com/Public-Vinyl-Radio/groovenet/issues/1130)) ([e2b9962](https://github.com/Public-Vinyl-Radio/groovenet/commit/e2b9962d1821575162952f5734d63608dfa40ddb))
* **genres:** genre page opens on tracks, with track actions and infinite scroll ([#1037](https://github.com/Public-Vinyl-Radio/groovenet/issues/1037)) ([ac4eb93](https://github.com/Public-Vinyl-Radio/groovenet/commit/ac4eb93e17fcf4fbb05c22df3316f01083bc0351))
* **genres:** one genre tag component that opens the genre page ([#1015](https://github.com/Public-Vinyl-Radio/groovenet/issues/1015)) ([777568f](https://github.com/Public-Vinyl-Radio/groovenet/commit/777568f9ae2507e2af402f77b6eeb4e64b04603c))
* **ui:** album covers match track list sizes (UX batch 6) ([#1137](https://github.com/Public-Vinyl-Radio/groovenet/issues/1137)) ([2136748](https://github.com/Public-Vinyl-Radio/groovenet/commit/213674869595575e4ad66ee216b8797d0c7a5df9))
* **ui:** batch 1 UX polish ([#1117](https://github.com/Public-Vinyl-Radio/groovenet/issues/1117)) ([1008010](https://github.com/Public-Vinyl-Radio/groovenet/commit/10080104662062678c9ba59dc781a777ba91e939))
* **ui:** equal-width active phone tab, add tab bar labels setting ([#1114](https://github.com/Public-Vinyl-Radio/groovenet/issues/1114)) ([0b1d34b](https://github.com/Public-Vinyl-Radio/groovenet/commit/0b1d34b50a2ec9fb31ca38a408b683653f9cbc72))
* **ui:** genre page header, track cards, phone paging; joined spins tabs (UX polish batch 4) ([#1125](https://github.com/Public-Vinyl-Radio/groovenet/issues/1125)) ([368f34c](https://github.com/Public-Vinyl-Radio/groovenet/commit/368f34ccaccd0a55b2c0a9d72c4f2e49c5e53b87))
* **ui:** link track title, artist, album and cover everywhere a track is shown ([#1064](https://github.com/Public-Vinyl-Radio/groovenet/issues/1064)) ([55c40ce](https://github.com/Public-Vinyl-Radio/groovenet/commit/55c40ceda7774db6f385dee26ad5234853362976))
* **ui:** mobile header back goes back in history ([#1132](https://github.com/Public-Vinyl-Radio/groovenet/issues/1132)) ([dbd05dc](https://github.com/Public-Vinyl-Radio/groovenet/commit/dbd05dcece29a78564ff91fc8177cda6d7ae9819))
* **ui:** rebuild suggestion rows from track parts, kebab and inline folds ([#1146](https://github.com/Public-Vinyl-Radio/groovenet/issues/1146)) ([b9339b3](https://github.com/Public-Vinyl-Radio/groovenet/commit/b9339b3ff3b3738353d788828c53a48197add863))
* **ui:** stop the queue save dialog remounting on every state change ([#1150](https://github.com/Public-Vinyl-Radio/groovenet/issues/1150)) ([ad03459](https://github.com/Public-Vinyl-Radio/groovenet/commit/ad034599f8943051bf3e952df85c614314a445e8))
* **ui:** Suggestions opens as a modal on desktop, and its list scrolls ([#1152](https://github.com/Public-Vinyl-Radio/groovenet/issues/1152)) ([d1becaa](https://github.com/Public-Vinyl-Radio/groovenet/commit/d1becaa5dfd751a4ae6c824c4a49112b90ff36be))
* **ui:** tidy artist, album grid and playlist pages (UX polish batch 2) ([#1122](https://github.com/Public-Vinyl-Radio/groovenet/issues/1122)) ([ee632a2](https://github.com/Public-Vinyl-Radio/groovenet/commit/ee632a28a49f40cb62ebcc8a2f24ead19177c2fa))
* **ui:** UX polish batch 3 — sort in albums modal, phone rating, row layout, empty chip row, multi-artist lines ([#1123](https://github.com/Public-Vinyl-Radio/groovenet/issues/1123)) ([a1e965d](https://github.com/Public-Vinyl-Radio/groovenet/commit/a1e965dda6fdb6383c35ed09b0c3bb4b87624c9b))
* **ui:** UX polish batch 5 ([#1124](https://github.com/Public-Vinyl-Radio/groovenet/issues/1124)) ([#1127](https://github.com/Public-Vinyl-Radio/groovenet/issues/1127)) ([aeb1cd7](https://github.com/Public-Vinyl-Radio/groovenet/commit/aeb1cd7a6825388a0359b313a13ee03aac38993b))
* **ui:** UX polish batch 7 ([#1139](https://github.com/Public-Vinyl-Radio/groovenet/issues/1139)) ([ee664f7](https://github.com/Public-Vinyl-Radio/groovenet/commit/ee664f7445f5ea119bf0dafb326857a0cc75b4e6))
* **worktree:** serialize seed cover restores into the shared bind folder ([#1043](https://github.com/Public-Vinyl-Radio/groovenet/issues/1043)) ([533eaa4](https://github.com/Public-Vinyl-Radio/groovenet/commit/533eaa47ed454893434ba1c1812ed05d78e609a7))

## [0.3.17](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.16...v0.3.17) (2026-11-05)


### Features

* **albums:** add to queue, and the full actions menu on album cards ([#983](https://github.com/Public-Vinyl-Radio/groovenet/issues/983)) ([f51809d](https://github.com/Public-Vinyl-Radio/groovenet/commit/f51809dfb78369a95c1d812f32541b16601afcc4))
* **appearance:** Appearance section and rounded corners option ([#977](https://github.com/Public-Vinyl-Radio/groovenet/issues/977)) ([3041375](https://github.com/Public-Vinyl-Radio/groovenet/commit/30413755076601b6b6bb3bfcfb984e8166278c72))
* **player:** download the prebuilt Now Playing helper and add a login item ([#1006](https://github.com/Public-Vinyl-Radio/groovenet/issues/1006)) ([0ac11af](https://github.com/Public-Vinyl-Radio/groovenet/commit/0ac11afc013e92b1186e132d94b1a516faf13d5d))
* **player:** read the Now Playing target from the CLI config ([#1005](https://github.com/Public-Vinyl-Radio/groovenet/issues/1005)) ([d529884](https://github.com/Public-Vinyl-Radio/groovenet/commit/d5298841225a9de28321adf39811e1788502e707))
* **settings:** Apple Music, AI metadata and About sections ([#980](https://github.com/Public-Vinyl-Radio/groovenet/issues/980)) ([4cba436](https://github.com/Public-Vinyl-Radio/groovenet/commit/4cba43674f01e577504742ed30712c3594a7176a))
* **settings:** grouped rail and phone drill-in shell ([#972](https://github.com/Public-Vinyl-Radio/groovenet/issues/972)) ([3b4c9b0](https://github.com/Public-Vinyl-Radio/groovenet/commit/3b4c9b03e0672493acff159a40271b5de6b822f3))
* **settings:** Libraries section with add-library modal and default library ([#975](https://github.com/Public-Vinyl-Radio/groovenet/issues/975)) ([ce8dda9](https://github.com/Public-Vinyl-Radio/groovenet/commit/ce8dda991ebd38b8611ce5ad23086419e1da44ef))
* **system:** System page for status, backups and restore ([#974](https://github.com/Public-Vinyl-Radio/groovenet/issues/974)) ([a2a61cd](https://github.com/Public-Vinyl-Radio/groovenet/commit/a2a61cd433a83fd3a87d52d3923f0fc0b2134a99))
* **ui:** composable PageHeader parts behind the existing props ([#997](https://github.com/Public-Vinyl-Radio/groovenet/issues/997)) ([b7ad43b](https://github.com/Public-Vinyl-Radio/groovenet/commit/b7ad43b88b502ff14734c07235d5727ab8a4375d))
* **ui:** SectionHeading and SectionLabel replace the audited section styles ([#996](https://github.com/Public-Vinyl-Radio/groovenet/issues/996)) ([30d1ed2](https://github.com/Public-Vinyl-Radio/groovenet/commit/30d1ed224bc51e7451768fef564435677ae05dbe))


### Bug Fixes

* **ui:** mono ghost buttons and a palette-driven checkbox ([#987](https://github.com/Public-Vinyl-Radio/groovenet/issues/987)) ([77322bb](https://github.com/Public-Vinyl-Radio/groovenet/commit/77322bbff282ef30e6199f312535d84215993eb2))

## [0.3.16](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.15...v0.3.16) (2026-11-03)


### Features

* **chores:** log care modal and care log with undo ([#952](https://github.com/Public-Vinyl-Radio/groovenet/issues/952)) ([229b538](https://github.com/Public-Vinyl-Radio/groovenet/commit/229b5383a9853ee1a7ed74f935f7ac05c8874c09))
* **chores:** redesigned Chores page with progress, sleeves and stack queue ([#951](https://github.com/Public-Vinyl-Radio/groovenet/issues/951)) ([aaf932f](https://github.com/Public-Vinyl-Radio/groovenet/commit/aaf932f8972f475c510f4089bbf1bb6a5898ca8a))
* **cli,mcp:** care stack commands and tools ([#953](https://github.com/Public-Vinyl-Radio/groovenet/issues/953)) ([80c8f98](https://github.com/Public-Vinyl-Radio/groovenet/commit/80c8f989b8686d33f09ac259cacb4dfb80c23ee9))
* **record-care:** care stacks, batch logging, source and undo ([#947](https://github.com/Public-Vinyl-Radio/groovenet/issues/947)) ([f758153](https://github.com/Public-Vinyl-Radio/groovenet/commit/f7581536fc6afc856dc58c86a384564a50d8dea1))
* **record-care:** chores queue and cleaning progress API ([#949](https://github.com/Public-Vinyl-Radio/groovenet/issues/949)) ([2b88b05](https://github.com/Public-Vinyl-Radio/groovenet/commit/2b88b052e4ba6ee82118b10a0c5f1ef3f1b1a979))
* **site:** generate the roadmap from GitHub issue labels ([#921](https://github.com/Public-Vinyl-Radio/groovenet/issues/921)) ([799fab0](https://github.com/Public-Vinyl-Radio/groovenet/commit/799fab04b7ad44e55f7257f5e3da804c61a3db99))
* **site:** new landing page from the redesign ([#915](https://github.com/Public-Vinyl-Radio/groovenet/issues/915)) ([8108ebc](https://github.com/Public-Vinyl-Radio/groovenet/commit/8108ebcd6e4facf70f7c1bdf1d83e5cf998c704c))
* **site:** Playwright screenshots for the landing page ([#917](https://github.com/Public-Vinyl-Radio/groovenet/issues/917)) ([a4d3651](https://github.com/Public-Vinyl-Radio/groovenet/commit/a4d36510e25874363e61249e220df537474db709))
* **site:** reproducible TUI screenshots with VHS and composited cover art ([#954](https://github.com/Public-Vinyl-Radio/groovenet/issues/954)) ([971d1ac](https://github.com/Public-Vinyl-Radio/groovenet/commit/971d1acba11917ebbb77d5624e8a724f060d8176))
* **ui:** badge role recipe and components ([#964](https://github.com/Public-Vinyl-Radio/groovenet/issues/964)) ([49faba4](https://github.com/Public-Vinyl-Radio/groovenet/commit/49faba4e34ed3220fde9f6cac8537c1e1e07063e))


### Bug Fixes

* **genres:** cap subgenres and album paging on the genre page for phones ([#922](https://github.com/Public-Vinyl-Radio/groovenet/issues/922)) ([1288a44](https://github.com/Public-Vinyl-Radio/groovenet/commit/1288a44e4059bd438b37264806110df490cacc9e))
* **player:** re-adopt Groovenet's own OwnTone sessions after a restart or lost output ([#927](https://github.com/Public-Vinyl-Radio/groovenet/issues/927)) ([4db958b](https://github.com/Public-Vinyl-Radio/groovenet/commit/4db958bb9cf0a70d223f4ccfcaff0fdeab084d48))
* **site:** Netlify ignore check fails on app-only PRs and skips hook builds ([#929](https://github.com/Public-Vinyl-Radio/groovenet/issues/929)) ([ceac610](https://github.com/Public-Vinyl-Radio/groovenet/commit/ceac6100b75f286064ebecc45f90288008142cff))
* **tracks:** remove a deleted track from the store and every cached view ([#924](https://github.com/Public-Vinyl-Radio/groovenet/issues/924)) ([9191e8f](https://github.com/Public-Vinyl-Radio/groovenet/commit/9191e8f79b7c1eb8030c24bf444f07f51a8f4f8f))
* **ui:** one page width across the app ([#960](https://github.com/Public-Vinyl-Radio/groovenet/issues/960)) ([c65bbfd](https://github.com/Public-Vinyl-Radio/groovenet/commit/c65bbfdb4e34f62e66d20d0a532dd7ca0156cb0d))
* **worktree:** reserve APP_PORT across worktrees and lock allocation ([#932](https://github.com/Public-Vinyl-Radio/groovenet/issues/932)) ([d26f329](https://github.com/Public-Vinyl-Radio/groovenet/commit/d26f3292edd98e684cc643c4787236107461692a))

## [0.3.15](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.14...v0.3.15) (2026-10-31)


### Features

* **home:** needs attention section ([#895](https://github.com/Public-Vinyl-Radio/groovenet/issues/895)) ([a2a2134](https://github.com/Public-Vinyl-Radio/groovenet/commit/a2a21347053e8c0dfdf5c7db9dbdc2ce7d1d9c4f))
* **home:** new arrivals section ([#892](https://github.com/Public-Vinyl-Radio/groovenet/issues/892)) ([d6d7910](https://github.com/Public-Vinyl-Radio/groovenet/commit/d6d7910d8ec92ecf8a76e6caa1048d371416ae24))
* **home:** page shell, now playing and month card ([#891](https://github.com/Public-Vinyl-Radio/groovenet/issues/891)) ([a8f441b](https://github.com/Public-Vinyl-Radio/groovenet/commit/a8f441b83fc97f328e9121342c19e31c8cbae9ec))
* **home:** playlists and sets section ([#897](https://github.com/Public-Vinyl-Radio/groovenet/issues/897)) ([1c3e865](https://github.com/Public-Vinyl-Radio/groovenet/commit/1c3e865900e7b71ef6962de5af6d082be51b297e))


### Bug Fixes

* **artwork:** prefer the chosen cover over the Discogs thumbnail everywhere ([#902](https://github.com/Public-Vinyl-Radio/groovenet/issues/902)) ([0565a4d](https://github.com/Public-Vinyl-Radio/groovenet/commit/0565a4d8478d3ce5d4345ad296afd23c6de130b4))
* **storybook:** stories crash on LayoutRouterContext.parentRenderTree with Next 16.4 ([#887](https://github.com/Public-Vinyl-Radio/groovenet/issues/887)) ([73f44e3](https://github.com/Public-Vinyl-Radio/groovenet/commit/73f44e3375ea21b7819e37da12f284726c1affeb))
* **tracks:** include similar widens parent genres and shows switch state ([#901](https://github.com/Public-Vinyl-Radio/groovenet/issues/901)) ([6c84bdd](https://github.com/Public-Vinyl-Radio/groovenet/commit/6c84bdd25cc3b432e2ebcf57af56791079fc5493))

## [0.3.14](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.13...v0.3.14) (2026-10-31)


### Features

* **api:** home summary endpoint ([#886](https://github.com/Public-Vinyl-Radio/groovenet/issues/886)) ([9db0b84](https://github.com/Public-Vinyl-Radio/groovenet/commit/9db0b84143463be75640c7ef850fdcac7b1a3d27))
* **nav:** move Tracks to /tracks and add Home to the nav ([#885](https://github.com/Public-Vinyl-Radio/groovenet/issues/885)) ([a2ecfee](https://github.com/Public-Vinyl-Radio/groovenet/commit/a2ecfeefee4a7204a060a446db30d06da0660223))
* **player:** add macOS Now Playing and media controls ([#871](https://github.com/Public-Vinyl-Radio/groovenet/issues/871)) ([53f9345](https://github.com/Public-Vinyl-Radio/groovenet/commit/53f9345aaa0ddf600f5c9c5b7d6c06d9e468aca9))
* **spins:** configured display time zone ([#868](https://github.com/Public-Vinyl-Radio/groovenet/issues/868)) ([7fc859b](https://github.com/Public-Vinyl-Radio/groovenet/commit/7fc859b6421054d45e17b88d03fcb74542718a16))
* **spins:** medium filter and cursor paging on the spin list API ([#872](https://github.com/Public-Vinyl-Radio/groovenet/issues/872)) ([c108156](https://github.com/Public-Vinyl-Radio/groovenet/commit/c108156cfcc5dc0e46cc8157c34f84da25a89289))
* **spins:** monthly recap endpoint ([#873](https://github.com/Public-Vinyl-Radio/groovenet/issues/873)) ([3a3c2ef](https://github.com/Public-Vinyl-Radio/groovenet/commit/3a3c2ef35bc88c40b841eb6146cb63e382156361))
* **spins:** monthly recap page ([#877](https://github.com/Public-Vinyl-Radio/groovenet/issues/877)) ([90aedd9](https://github.com/Public-Vinyl-Radio/groovenet/commit/90aedd9a80e8dd04554e3d4d1fdbca4c15d67398))
* **spins:** record the player output on digital spins ([#876](https://github.com/Public-Vinyl-Radio/groovenet/issues/876)) ([b438bc4](https://github.com/Public-Vinyl-Radio/groovenet/commit/b438bc453a27a6462c55fafa3d6e0315c0d2f2d1))
* **spins:** redesign the spins page as a listening log ([#874](https://github.com/Public-Vinyl-Radio/groovenet/issues/874)) ([836958a](https://github.com/Public-Vinyl-Radio/groovenet/commit/836958a0c91e8e54de0bf0e9420372793c4bb9d7))
* **spins:** spin detail panel (desktop) and modal (phone) ([#875](https://github.com/Public-Vinyl-Radio/groovenet/issues/875)) ([f7529da](https://github.com/Public-Vinyl-Radio/groovenet/commit/f7529da3b487c5d7c522388cae5795d044282aff))

## [0.3.13](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.12...v0.3.13) (2026-10-30)


### Bug Fixes

* **dev:** single TypeScript version and a clean bootstrap ([#857](https://github.com/Public-Vinyl-Radio/groovenet/issues/857)) ([4d2f63f](https://github.com/Public-Vinyl-Radio/groovenet/commit/4d2f63f5715b57b19f5e0250ea832196586ed917))

## [0.3.12](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.11...v0.3.12) (2026-10-29)


### Features

* **cli:** show album art in the player TUI ([#851](https://github.com/Public-Vinyl-Radio/groovenet/issues/851)) ([85aa553](https://github.com/Public-Vinyl-Radio/groovenet/commit/85aa5532ad16d8e0cbc28652ff53fdef122790ca))


### Bug Fixes

* preserve Discogs date_added on album edits and import it onto tracks ([#849](https://github.com/Public-Vinyl-Radio/groovenet/issues/849)) ([2d86ab0](https://github.com/Public-Vinyl-Radio/groovenet/commit/2d86ab0a1d7882b2635c864a4a6608a7d548e1a9))

## [0.3.11](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.10...v0.3.11) (2026-10-28)


### Features

* **cli:** add player TUI Play on picker and runtime targets ([#846](https://github.com/Public-Vinyl-Radio/groovenet/issues/846)) ([893a00d](https://github.com/Public-Vinyl-Radio/groovenet/commit/893a00dd3b802ed0c5592bc511d07e7a9e661211))
* **cli:** add player TUI playlists view ([#845](https://github.com/Public-Vinyl-Radio/groovenet/issues/845)) ([4dbdd9a](https://github.com/Public-Vinyl-Radio/groovenet/commit/4dbdd9af4cea44e0ffeb7d590917b2ae44a1c479))
* **cli:** add player TUI search for tracks and albums ([#844](https://github.com/Public-Vinyl-Radio/groovenet/issues/844)) ([87dd22d](https://github.com/Public-Vinyl-Radio/groovenet/commit/87dd22d0d82b0d3c70c3e31b79233372fc6c9b80))
* **cli:** configurable keymap for the player TUI ([#835](https://github.com/Public-Vinyl-Radio/groovenet/issues/835)) ([972a865](https://github.com/Public-Vinyl-Radio/groovenet/commit/972a865b15cceef85bcf547a6ad9fd1e63498f08))
* **cli:** groovenet status segment for tmux and status bars ([#833](https://github.com/Public-Vinyl-Radio/groovenet/issues/833)) ([d94b991](https://github.com/Public-Vinyl-Radio/groovenet/commit/d94b991ee5b2be2b5a239df59f1bff8e175b32e0))
* **cli:** player TUI foundation with ANSI theme, primitives and responsive layouts ([#838](https://github.com/Public-Vinyl-Radio/groovenet/issues/838)) ([c8a7a07](https://github.com/Public-Vinyl-Radio/groovenet/commit/c8a7a07f75e8e3ff5faa3b0f9932d242f3920484))
* **cli:** player TUI queue view, Now Playing card and bottom strip ([#840](https://github.com/Public-Vinyl-Radio/groovenet/issues/840)) ([a4aadcf](https://github.com/Public-Vinyl-Radio/groovenet/commit/a4aadcf42caa937b5f68ecb64042c553a3bce08e))
* **genres:** add build this crate state for thin genres ([#834](https://github.com/Public-Vinyl-Radio/groovenet/issues/834)) ([4287eac](https://github.com/Public-Vinyl-Radio/groovenet/commit/4287eac966a074353015431f30bd6a515730060b))
* **genres:** build albums-first genre detail pages ([#831](https://github.com/Public-Vinyl-Radio/groovenet/issues/831)) ([955598a](https://github.com/Public-Vinyl-Radio/groovenet/commit/955598afdce11fdf1836514dedbc741c84d44632))
* **genres:** turn index into a collection discovery page ([#818](https://github.com/Public-Vinyl-Radio/groovenet/issues/818)) ([8458a78](https://github.com/Public-Vinyl-Radio/groovenet/commit/8458a788ab2b0678345baacf1daab2941c169366))
* **player:** add a third OwnTone engine for a Bedroom server player ([#843](https://github.com/Public-Vinyl-Radio/groovenet/issues/843)) ([96b1318](https://github.com/Public-Vinyl-Radio/groovenet/commit/96b13181ff4cf419c12555476c70f506588fbcff))
* **player:** add atomic session joins and all-player events ([#836](https://github.com/Public-Vinyl-Radio/groovenet/issues/836)) ([156f0eb](https://github.com/Public-Vinyl-Radio/groovenet/commit/156f0eb5ab542145f0a90c40a9565d22e1d70771))


### Bug Fixes

* **ui:** constrain long album tracklist titles ([#837](https://github.com/Public-Vinyl-Radio/groovenet/issues/837)) ([a500345](https://github.com/Public-Vinyl-Radio/groovenet/commit/a500345750ca471c80696184bf5b368233731ef7))

## [0.3.10](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.9...v0.3.10) (2026-10-26)


### Features

* **api:** playlist list returns covers, set data and collaborator ([#778](https://github.com/Public-Vinyl-Radio/groovenet/issues/778)) ([db8a07f](https://github.com/Public-Vinyl-Radio/groovenet/commit/db8a07fcdf3779b7517a9bdb7d4b3d5029472629))
* **player:** allow commands without expected revision ([#810](https://github.com/Public-Vinyl-Radio/groovenet/issues/810)) ([f2fe8ef](https://github.com/Public-Vinyl-Radio/groovenet/commit/f2fe8ef5b59a0b27b08d5969b4d67c2a35126679))
* **player:** atomic queue replacement and HA sender recognition ([#807](https://github.com/Public-Vinyl-Radio/groovenet/issues/807)) ([2e20762](https://github.com/Public-Vinyl-Radio/groovenet/commit/2e20762575314edccc73adb0a93182b0d901c00b))
* **player:** log server player plays per queue entry ([#814](https://github.com/Public-Vinyl-Radio/groovenet/issues/814)) ([facd807](https://github.com/Public-Vinyl-Radio/groovenet/commit/facd807989d20046c17716cec4c6dbe295521cd3))
* **player:** make browser session lifetime configurable ([#808](https://github.com/Public-Vinyl-Radio/groovenet/issues/808)) ([cff09aa](https://github.com/Public-Vinyl-Radio/groovenet/commit/cff09aa3eb55ed615bcef66dd762086d887aa049))
* **player:** persist per-player availability policy ([#813](https://github.com/Public-Vinyl-Radio/groovenet/issues/813)) ([fe91b34](https://github.com/Public-Vinyl-Radio/groovenet/commit/fe91b347d6ee25ee78878d97e367ab3241bda98a))
* **player:** play on picker and shared server queue in the main player ([#811](https://github.com/Public-Vinyl-Radio/groovenet/issues/811)) ([0f7c849](https://github.com/Public-Vinyl-Radio/groovenet/commit/0f7c849ca037eb4b7be69e8ea20cf98441822926))
* **player:** provision web credentials from 1Password ([#755](https://github.com/Public-Vinyl-Radio/groovenet/issues/755)) ([427983b](https://github.com/Public-Vinyl-Radio/groovenet/commit/427983b44c19d4b76138dc08f05a457dce6349f9))
* **ui:** album actions menu as a retro modal on phones ([#763](https://github.com/Public-Vinyl-Radio/groovenet/issues/763)) ([#785](https://github.com/Public-Vinyl-Radio/groovenet/issues/785)) ([72eb4b0](https://github.com/Public-Vinyl-Radio/groovenet/commit/72eb4b0c94425acadd9be285f65350736455b5fd))
* **ui:** centred retro modals replace mobile bottom sheets ([#752](https://github.com/Public-Vinyl-Radio/groovenet/issues/752)) ([ea97a6a](https://github.com/Public-Vinyl-Radio/groovenet/commit/ea97a6a3e886940f12a927a04708fb0e0df1f7fc))
* **ui:** group playlists by month with timeline dividers ([#775](https://github.com/Public-Vinyl-Radio/groovenet/issues/775)) ([ac4b321](https://github.com/Public-Vinyl-Radio/groovenet/commit/ac4b3217e22e8bf25dd92865f38cab23feb64708))
* **ui:** live set ticket card ([#779](https://github.com/Public-Vinyl-Radio/groovenet/issues/779)) ([61939f6](https://github.com/Public-Vinyl-Radio/groovenet/commit/61939f664aab1bea6da05f71ad8c078ee03816eb))
* **ui:** playlist card with cover mosaic ([#776](https://github.com/Public-Vinyl-Radio/groovenet/issues/776)) ([ed08921](https://github.com/Public-Vinyl-Radio/groovenet/commit/ed08921aa6d88ad4813ffe975ed58a0231fb4f3d))
* **ui:** playlist timeline day column ([#780](https://github.com/Public-Vinyl-Radio/groovenet/issues/780)) ([73ff445](https://github.com/Public-Vinyl-Radio/groovenet/commit/73ff4450d8e34c75cb834bf22ab8b26e0fc3c8e5))
* **ui:** playlists desktop cards view ([#782](https://github.com/Public-Vinyl-Radio/groovenet/issues/782)) ([fd7d9c9](https://github.com/Public-Vinyl-Radio/groovenet/commit/fd7d9c9309b9caccc31590e7feb253c8a718f5e3))
* **ui:** playlists desktop list view ([#784](https://github.com/Public-Vinyl-Radio/groovenet/issues/784)) ([344ceb1](https://github.com/Public-Vinyl-Radio/groovenet/commit/344ceb16e50d25e4c7182b259a6d1ef0d14c461f))
* **ui:** playlists page header and toolbar ([#774](https://github.com/Public-Vinyl-Radio/groovenet/issues/774)) ([0cdbbd7](https://github.com/Public-Vinyl-Radio/groovenet/commit/0cdbbd76c75fb0fa846ccccc80baa21f48dfb701))
* **ui:** record and spin form sheets as retro modals on phones ([#763](https://github.com/Public-Vinyl-Radio/groovenet/issues/763)) ([#787](https://github.com/Public-Vinyl-Radio/groovenet/issues/787)) ([eee932b](https://github.com/Public-Vinyl-Radio/groovenet/commit/eee932b9ebe4fd0b5c510e25fd8e90b17c74209d))
* **ui:** restyle player with transport strip, readable queue and docked desktop bar ([#809](https://github.com/Public-Vinyl-Radio/groovenet/issues/809)) ([779cc74](https://github.com/Public-Vinyl-Radio/groovenet/commit/779cc741466b9510da1c97ef98c725640d747bb6))
* **ui:** retro modals for playlist actions ([#757](https://github.com/Public-Vinyl-Radio/groovenet/issues/757)) ([a3a342a](https://github.com/Public-Vinyl-Radio/groovenet/commit/a3a342a4081c89dcda6acfd5b09d31272c7c3969))
* **ui:** shared list header pieces and outlined filter chips ([#794](https://github.com/Public-Vinyl-Radio/groovenet/issues/794)) ([#795](https://github.com/Public-Vinyl-Radio/groovenet/issues/795)) ([ffbc97d](https://github.com/Public-Vinyl-Radio/groovenet/commit/ffbc97d0ff3a397a11ff2d635450d4e21aca1058))
* **ui:** simplified albums search with filters modal ([#761](https://github.com/Public-Vinyl-Radio/groovenet/issues/761)) ([a9f21e0](https://github.com/Public-Vinyl-Radio/groovenet/commit/a9f21e0d709668fb7f6f6648c2d19065cd84fd80))
* **ui:** simplified tracks search with options modal ([#758](https://github.com/Public-Vinyl-Radio/groovenet/issues/758)) ([9fe5cc3](https://github.com/Public-Vinyl-Radio/groovenet/commit/9fe5cc339301a4073659c60e2c800579ec4b8d67))
* **ui:** spin and copy action menus as retro modals on phones ([#763](https://github.com/Public-Vinyl-Radio/groovenet/issues/763)) ([#786](https://github.com/Public-Vinyl-Radio/groovenet/issues/786)) ([978ddd9](https://github.com/Public-Vinyl-Radio/groovenet/commit/978ddd9ba0f7fb1ca46595835b935c350efa0dc3))
* **ui:** Tracks desktop header with search-mode menu and filters panel ([#794](https://github.com/Public-Vinyl-Radio/groovenet/issues/794)) ([#796](https://github.com/Public-Vinyl-Radio/groovenet/issues/796)) ([78eac7a](https://github.com/Public-Vinyl-Radio/groovenet/commit/78eac7a2da4ca18916ed8b4158b74862d60afec2))


### Bug Fixes

* **player:** reject ambiguous HA output name mappings ([#812](https://github.com/Public-Vinyl-Radio/groovenet/issues/812)) ([c73f338](https://github.com/Public-Vinyl-Radio/groovenet/commit/c73f3382dfd431d4ad4607f5577fa889e64f540f))
* **ui:** playlist meta line wraps into columns on narrow screens ([#773](https://github.com/Public-Vinyl-Radio/groovenet/issues/773)) ([fb744ac](https://github.com/Public-Vinyl-Radio/groovenet/commit/fb744ac6a6db2f8c87bf7264a739082fb393f48f))
* **ui:** track page phone header menu and scope toggle ([#763](https://github.com/Public-Vinyl-Radio/groovenet/issues/763)) ([#788](https://github.com/Public-Vinyl-Radio/groovenet/issues/788)) ([f7d4a09](https://github.com/Public-Vinyl-Radio/groovenet/commit/f7d4a0996adcf82bf5daade067490a4f4b7c19a7))
* **worktree:** store golden seeds under herdr ([#777](https://github.com/Public-Vinyl-Radio/groovenet/issues/777)) ([a797394](https://github.com/Public-Vinyl-Radio/groovenet/commit/a79739464cddb85b7f36a931186cc8a5145ac1dd))
* **worktree:** stream production seed covers from app container ([#783](https://github.com/Public-Vinyl-Radio/groovenet/issues/783)) ([a8c008d](https://github.com/Public-Vinyl-Radio/groovenet/commit/a8c008d7320fde088677e496f3471d4d07df7bd6))

## [0.3.9](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.8...v0.3.9) (2026-10-25)


### Features

* **albums:** list and card views in house style ([#731](https://github.com/Public-Vinyl-Radio/groovenet/issues/731)) ([3ec87b4](https://github.com/Public-Vinyl-Radio/groovenet/commit/3ec87b48b5941d6ab3bc27d374f288bdc640e18b))
* **albums:** redesign album page in house style ([#728](https://github.com/Public-Vinyl-Radio/groovenet/issues/728)) ([1fce973](https://github.com/Public-Vinyl-Radio/groovenet/commit/1fce973bd8ece95ec7136ce57f538e8c90e8ec9a))
* **cli:** control persistent named server players ([#726](https://github.com/Public-Vinyl-Radio/groovenet/issues/726)) ([657c93f](https://github.com/Public-Vinyl-Radio/groovenet/commit/657c93fca77eb8079e50c123e46389258731aea3))
* **player:** add opt-in OwnTone backend with explicit EOF events ([#701](https://github.com/Public-Vinyl-Radio/groovenet/issues/701)) ([12b6b0a](https://github.com/Public-Vinyl-Radio/groovenet/commit/12b6b0a31016e7c9b67a7d559e9dcd9e6267934a))
* **player:** add optional MPRIS desktop controls ([#679](https://github.com/Public-Vinyl-Radio/groovenet/issues/679)) ([b9a3bf2](https://github.com/Public-Vinyl-Radio/groovenet/commit/b9a3bf2a66ea3ba790ed291cf7755a5f72024858))
* **player:** control persistent server players from the web ([#743](https://github.com/Public-Vinyl-Radio/groovenet/issues/743)) ([ef2cd93](https://github.com/Public-Vinyl-Radio/groovenet/commit/ef2cd93113599a3b59643a0bdd0353b4cfeb93d9))
* **player:** persist named server players and independent queues ([#725](https://github.com/Public-Vinyl-Radio/groovenet/issues/725)) ([9f82664](https://github.com/Public-Vinyl-Radio/groovenet/commit/9f82664b2450a71747427593007906facabf9949))
* **playlists:** table/card track list view on the playlist page ([#713](https://github.com/Public-Vinyl-Radio/groovenet/issues/713)) ([edfd0e5](https://github.com/Public-Vinyl-Radio/groovenet/commit/edfd0e5eab92e7333562763c4db8e98baadb68e1))
* **settings:** appearance — palette and light/dark/system picker ([#677](https://github.com/Public-Vinyl-Radio/groovenet/issues/677)) ([3c43663](https://github.com/Public-Vinyl-Radio/groovenet/commit/3c436631b761ed362d5eabfa94ca283b8b3eb0fd))
* **settings:** choose display, body and label fonts ([#686](https://github.com/Public-Vinyl-Radio/groovenet/issues/686)) ([c3ac994](https://github.com/Public-Vinyl-Radio/groovenet/commit/c3ac99409b6e042ab3fa07b22d92d9b850d32255))
* **settings:** custom colour palette with contrast checks ([#696](https://github.com/Public-Vinyl-Radio/groovenet/issues/696)) ([ad232ba](https://github.com/Public-Vinyl-Radio/groovenet/commit/ad232bac162881250e815d21f1457af22ab667b2))
* **tracks:** redesign the track page header and mix-aware related tracks ([#721](https://github.com/Public-Vinyl-Radio/groovenet/issues/721)) ([696c11d](https://github.com/Public-Vinyl-Radio/groovenet/commit/696c11da70b5bfae83b2dd5cedeec9f7eb9da42c))
* **tracks:** table list view for related tracks ([#702](https://github.com/Public-Vinyl-Radio/groovenet/issues/702)) ([1794581](https://github.com/Public-Vinyl-Radio/groovenet/commit/1794581b0a4af62157e80292210a0086bc09b040))
* **ui:** add Riso, Midnight and Mono palettes ([#682](https://github.com/Public-Vinyl-Radio/groovenet/issues/682)) ([f7933cd](https://github.com/Public-Vinyl-Radio/groovenet/commit/f7933cdbb54d8271ba9502df2d9113ab6d0725aa))
* **ui:** page header for secondary and edit pages ([#749](https://github.com/Public-Vinyl-Radio/groovenet/issues/749)) ([3145192](https://github.com/Public-Vinyl-Radio/groovenet/commit/31451928a4599700d17283e5f26c86d1d6243125))
* **ui:** palette-driven theme tokens with Sleeve default ([#674](https://github.com/Public-Vinyl-Radio/groovenet/issues/674)) ([c2cc5e6](https://github.com/Public-Vinyl-Radio/groovenet/commit/c2cc5e69aba7998f84a5820e64c8494426d6f357))
* **ui:** realign track cards with the house style ([#723](https://github.com/Public-Vinyl-Radio/groovenet/issues/723)) ([bcb32d8](https://github.com/Public-Vinyl-Radio/groovenet/commit/bcb32d88b9ae4e578dd50b28710e549c39f330d8))
* **ui:** retro house style with square outlines and hard shadows ([#678](https://github.com/Public-Vinyl-Radio/groovenet/issues/678)) ([c6fc301](https://github.com/Public-Vinyl-Radio/groovenet/commit/c6fc30103bbef290b31a859724490def858cff1e))
* **ui:** shared breadcrumbs for detail pages ([#746](https://github.com/Public-Vinyl-Radio/groovenet/issues/746)) ([8f88d01](https://github.com/Public-Vinyl-Radio/groovenet/commit/8f88d0194fb8e0d3d8a964b09cc30feae5dccb30))
* **ui:** shared mobile page header ([#742](https://github.com/Public-Vinyl-Radio/groovenet/issues/742)) ([925c26f](https://github.com/Public-Vinyl-Radio/groovenet/commit/925c26fb1bd0679a0b889057979d4824b686bc73))


### Bug Fixes

* **deploy:** preserve server players and resolve credentials from 1Password ([#729](https://github.com/Public-Vinyl-Radio/groovenet/issues/729)) ([1716439](https://github.com/Public-Vinyl-Radio/groovenet/commit/1716439d3a79abe717fd296ebe90fe57589e05f0))
* **dev:** mount synced album covers and add prod golden seed ([#744](https://github.com/Public-Vinyl-Radio/groovenet/issues/744)) ([42024c9](https://github.com/Public-Vinyl-Radio/groovenet/commit/42024c9cbf8d40a178bd903a850b59c4e5258a35))
* **player:** recover verified failed sessions and preserve errors ([#732](https://github.com/Public-Vinyl-Radio/groovenet/issues/732)) ([437ac38](https://github.com/Public-Vinyl-Radio/groovenet/commit/437ac38763defcdc3b9c5773fcfae7e598634fa8))
* **player:** scroll long TUI lists and harden cover-art hiding ([#659](https://github.com/Public-Vinyl-Radio/groovenet/issues/659)) ([e67145d](https://github.com/Public-Vinyl-Radio/groovenet/commit/e67145da3dd8df9cb041580bd0aa6e25d6da972d))
* **ui:** handle iOS PWA safe areas in the app shell ([#737](https://github.com/Public-Vinyl-Radio/groovenet/issues/737)) ([3d3cd5a](https://github.com/Public-Vinyl-Radio/groovenet/commit/3d3cd5ab508e680f8cee926525c1122d62bb3716))
* **ui:** keep the sidebar full height at the bottom of the page ([#695](https://github.com/Public-Vinyl-Radio/groovenet/issues/695)) ([09858ae](https://github.com/Public-Vinyl-Radio/groovenet/commit/09858aebd85c65705e6ffa973cd198d89ae4aa6b))
* **ui:** stop clipping track row badges and tidy the search toolbar ([#697](https://github.com/Public-Vinyl-Radio/groovenet/issues/697)) ([54d9ea3](https://github.com/Public-Vinyl-Radio/groovenet/commit/54d9ea3ce2f4a04a234a916ba7039133010a33d6))

## [0.3.8](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.7...v0.3.8) (2026-10-23)


### Features

* **mcp:** add player tools for status, transport, queue and devices ([#654](https://github.com/Public-Vinyl-Radio/groovenet/issues/654)) ([370668d](https://github.com/Public-Vinyl-Radio/groovenet/commit/370668dbcab5c0f9dc379bbda2c078da99eb80dc))
* **mcp:** return track refs, duration and release in search_tracks ([#640](https://github.com/Public-Vinyl-Radio/groovenet/issues/640)) ([4f267d0](https://github.com/Public-Vinyl-Radio/groovenet/commit/4f267d0535e6f85ac15c974c987fccb9f9fc62a3))
* **player:** complete daemon controls for [#610](https://github.com/Public-Vinyl-Radio/groovenet/issues/610) ([#635](https://github.com/Public-Vinyl-Radio/groovenet/issues/635)) ([b7b1ca3](https://github.com/Public-Vinyl-Radio/groovenet/commit/b7b1ca3b69a6ac5f7fbd981d34433ee86303553a))
* **player:** hide the cover-art window by default, add player_artwork option ([#648](https://github.com/Public-Vinyl-Radio/groovenet/issues/648)) ([acb2a4c](https://github.com/Public-Vinyl-Radio/groovenet/commit/acb2a4c7312c437809b3b67d8c83651cf39a0dfe))
* **player:** log plays from track-change events ([#658](https://github.com/Public-Vinyl-Radio/groovenet/issues/658)) ([df14f14](https://github.com/Public-Vinyl-Radio/groovenet/commit/df14f1422d0884f7a176304583adcb0064a9f572))


### Bug Fixes

* **contracts:** add repository field so npm provenance publishing succeeds ([#636](https://github.com/Public-Vinyl-Radio/groovenet/issues/636)) ([cc3838a](https://github.com/Public-Vinyl-Radio/groovenet/commit/cc3838a85b4780fafed4d6bb675510260df3e70e))
* **mcp:** document and validate generate_ai_playlist payload ([#638](https://github.com/Public-Vinyl-Radio/groovenet/issues/638)) ([bea4942](https://github.com/Public-Vinyl-Radio/groovenet/commit/bea4942e5ad2caefca0f6d5635fbc966d66a1069))
* **upload:** save the raw Essentia analysis for UI audio uploads ([#643](https://github.com/Public-Vinyl-Radio/groovenet/issues/643)) ([f54b777](https://github.com/Public-Vinyl-Radio/groovenet/commit/f54b7770d62bb2dd0f435cab0ef7a182ba024bed))


### Performance Improvements

* **docker:** cache dev installs and separate web build layers ([#646](https://github.com/Public-Vinyl-Radio/groovenet/issues/646)) ([f05f053](https://github.com/Public-Vinyl-Radio/groovenet/commit/f05f053b79eba3a3c3821bcc5c29a7bcdfdba0fa))

## [0.3.7](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.6...v0.3.7) (2026-10-22)


### Features

* **cli:** set playlist tracks from a file ([#631](https://github.com/Public-Vinyl-Radio/groovenet/issues/631)) ([3714aa0](https://github.com/Public-Vinyl-Radio/groovenet/commit/3714aa04a7dd72362a89baa280f957e75dfcc9d8))


### Bug Fixes

* **player:** handle optional playlist ref positions and publish publicly ([#632](https://github.com/Public-Vinyl-Radio/groovenet/issues/632)) ([c81c0e0](https://github.com/Public-Vinyl-Radio/groovenet/commit/c81c0e09db8f63605fcdd3254459d8299145e01a))

## [0.3.6](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.5...v0.3.6) (2026-10-21)


### Features

* **cli:** add local player daemon and TUI ([#628](https://github.com/Public-Vinyl-Radio/groovenet/issues/628)) ([2adaaa2](https://github.com/Public-Vinyl-Radio/groovenet/commit/2adaaa28c0ee6493be255f8068a2cef42251db7d))


### Bug Fixes

* **essentia:** store BPM confidence from the beat histogram ([#607](https://github.com/Public-Vinyl-Radio/groovenet/issues/607)) ([356ba4b](https://github.com/Public-Vinyl-Radio/groovenet/commit/356ba4b8ef369253272290bed33e913c1538156d))
* **mcp:** send track objects when creating a playlist ([#629](https://github.com/Public-Vinyl-Radio/groovenet/issues/629)) ([ae4003f](https://github.com/Public-Vinyl-Radio/groovenet/commit/ae4003f40144c216a125cd1010f519efdea91f19))
* **player:** don't persist the player queue before restore completes ([#602](https://github.com/Public-Vinyl-Radio/groovenet/issues/602)) ([f901b90](https://github.com/Public-Vinyl-Radio/groovenet/commit/f901b9051128d347c0406e7ed100280e4fe7d905))

## [0.3.5](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.4...v0.3.5) (2026-10-19)


### Features

* **recommendations:** count similar genres as partial overlap ([#593](https://github.com/Public-Vinyl-Radio/groovenet/issues/593)) ([e9ac912](https://github.com/Public-Vinyl-Radio/groovenet/commit/e9ac91226440508f5f491e38968ab5e11e7a41b8))


### Bug Fixes

* **app:** bump Next to 16.4.2 to fix Gzip drain listener leak ([#588](https://github.com/Public-Vinyl-Radio/groovenet/issues/588)) ([acad398](https://github.com/Public-Vinyl-Radio/groovenet/commit/acad3983c1126819327b09780fb07ece9bce4730))
* **worker:** pin download-worker to Python 3.13 and smoke-test gamdl ([#599](https://github.com/Public-Vinyl-Radio/groovenet/issues/599)) ([0a347fa](https://github.com/Public-Vinyl-Radio/groovenet/commit/0a347fa0679987e5c2204c3fa15cd75da1ee2e8f))

## [0.3.4](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.3...v0.3.4) (2026-10-18)


### Features

* **settings:** fold default Discogs sync into a unified Discogs page ([#579](https://github.com/Public-Vinyl-Radio/groovenet/issues/579)) ([55d43e5](https://github.com/Public-Vinyl-Radio/groovenet/commit/55d43e5e1e25666bb6629516501bf0ad2a835cd3))


### Bug Fixes

* **contracts:** set publishConfig.access to public ([#568](https://github.com/Public-Vinyl-Radio/groovenet/issues/568)) ([efac33e](https://github.com/Public-Vinyl-Radio/groovenet/commit/efac33e359d81378b69d534c769e6c60f49a3950))
* **deps:** bump pinned npm from 12.0.0 to 12.0.1 ([#565](https://github.com/Public-Vinyl-Radio/groovenet/issues/565)) ([0170708](https://github.com/Public-Vinyl-Radio/groovenet/commit/017070811afd304ffa18bca65bd170ad3ac9dc99))
* **dev:** fix dev container startup crash and stale contracts node_modules ([#566](https://github.com/Public-Vinyl-Radio/groovenet/issues/566)) ([c37ce84](https://github.com/Public-Vinyl-Radio/groovenet/commit/c37ce841342af3510cf121a8cc9463136bdd34d6))
* **download-worker:** run analysis as a separate job and restart essentia/ga-service ([#583](https://github.com/Public-Vinyl-Radio/groovenet/issues/583)) ([e58fb1d](https://github.com/Public-Vinyl-Radio/groovenet/commit/e58fb1d5be76b7fd49a5449fc174f7c291b7ea14))
* **enrich:** strip null bytes from AI-generated fields before writing to Postgres ([#580](https://github.com/Public-Vinyl-Radio/groovenet/issues/580)) ([a0627f8](https://github.com/Public-Vinyl-Radio/groovenet/commit/a0627f8dbcddf314c0f236d44bcf0e344f594ced))
* **playlists:** delete playlist_tracks with their playlist and add FK cascade ([#582](https://github.com/Public-Vinyl-Radio/groovenet/issues/582)) ([94386e9](https://github.com/Public-Vinyl-Radio/groovenet/commit/94386e9fb4709ae50b64b96d753ac54cad94a67f))
* **search:** show the album's library identifier in track search results ([#564](https://github.com/Public-Vinyl-Radio/groovenet/issues/564)) ([e37931b](https://github.com/Public-Vinyl-Radio/groovenet/commit/e37931b020925a5448278242139f58ed06be130b))

## [0.3.3](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.2...v0.3.3) (2026-10-17)


### Features

* **albums:** add ability to delete an album ([#542](https://github.com/Public-Vinyl-Radio/groovenet/issues/542)) ([414c9b6](https://github.com/Public-Vinyl-Radio/groovenet/commit/414c9b6f04ec30c4ab0579cfbc821779ba2e4a33))
* **albums:** preserve taxonomy overrides through Discogs sync ([#516](https://github.com/Public-Vinyl-Radio/groovenet/issues/516)) ([5da280a](https://github.com/Public-Vinyl-Radio/groovenet/commit/5da280affa665e8293ee8feb0f25928a4be0c39d))
* **cli,mcp:** expose similar genres with scores and signals ([#543](https://github.com/Public-Vinyl-Radio/groovenet/issues/543)) ([63a27b7](https://github.com/Public-Vinyl-Radio/groovenet/commit/63a27b7c967c8b6de7d0d0a7da45edec5f9fc271))
* **docker:** add on-demand container for one-off maintenance scripts ([#533](https://github.com/Public-Vinyl-Radio/groovenet/issues/533)) ([fddf7a6](https://github.com/Public-Vinyl-Radio/groovenet/commit/fddf7a679ee6e793c4b95269dfc0ddf9e72305ef))
* **genres:** similar genres from taxonomy and album co-occurrence ([#377](https://github.com/Public-Vinyl-Radio/groovenet/issues/377)) ([#499](https://github.com/Public-Vinyl-Radio/groovenet/issues/499)) ([9ee9e94](https://github.com/Public-Vinyl-Radio/groovenet/commit/9ee9e946844ff6bab260ca89e611bb68ecd4c275))
* **observability:** report exceptions from backend services ([#563](https://github.com/Public-Vinyl-Radio/groovenet/issues/563)) ([a055428](https://github.com/Public-Vinyl-Radio/groovenet/commit/a0554287ff5e399aa0c45dcb6f6d85c71a853f80))
* **playlists:** make genre and style badges in playlist stats clickable ([#509](https://github.com/Public-Vinyl-Radio/groovenet/issues/509)) ([1323064](https://github.com/Public-Vinyl-Radio/groovenet/commit/132306481d06d48e1f89bbd0c7c82ca7b1a6cf3e))
* **search:** add an "Include similar" toggle for the genre filter ([#501](https://github.com/Public-Vinyl-Radio/groovenet/issues/501)) ([d318951](https://github.com/Public-Vinyl-Radio/groovenet/commit/d318951abe0991f7f31d9282521b098ca8723379))
* **search:** flag uncertain keys with an indicator + popover ([#535](https://github.com/Public-Vinyl-Radio/groovenet/issues/535)) ([c5aaaca](https://github.com/Public-Vinyl-Radio/groovenet/commit/c5aaacaf7ab9b0494c32ae9f0bb2e65eba69491b))
* **search:** redesign track results with row and card layouts ([#520](https://github.com/Public-Vinyl-Radio/groovenet/issues/520)) ([351dd8a](https://github.com/Public-Vinyl-Radio/groovenet/commit/351dd8a30a73435efd86fe26c27fd7b8d08afbac))


### Bug Fixes

* **app:** avoid overlapping pg client queries ([#559](https://github.com/Public-Vinyl-Radio/groovenet/issues/559)) ([c295bcd](https://github.com/Public-Vinyl-Radio/groovenet/commit/c295bcdc6a73ece9c9949f10e64c7b640b64e41c))
* **build:** suppress Turbopack tracing for runtime volume paths ([#529](https://github.com/Public-Vinyl-Radio/groovenet/issues/529)) ([c041647](https://github.com/Public-Vinyl-Radio/groovenet/commit/c041647fb000fd57617e46ae4f1cd5646cdcc1a6))
* **deploy:** commit real PROD_*_VOLUME values in .env.tpl instead of blanks ([#540](https://github.com/Public-Vinyl-Radio/groovenet/issues/540)) ([dc8768e](https://github.com/Public-Vinyl-Radio/groovenet/commit/dc8768e401ce16594e164b97569e585edd7d4b2f))
* **deploy:** create volume symlinks where the server actually runs from ([#562](https://github.com/Public-Vinyl-Radio/groovenet/issues/562)) ([fce9fce](https://github.com/Public-Vinyl-Radio/groovenet/commit/fce9fcef821ae1bc21e1ff0052c629894817d6f7))
* **deploy:** give db/redis a container_name so a colliding stack fails loudly ([#544](https://github.com/Public-Vinyl-Radio/groovenet/issues/544)) ([2008079](https://github.com/Public-Vinyl-Radio/groovenet/commit/2008079cd0d7c3ffa53c1bc9a3429d649fd7bd43))
* **deploy:** point standalone server CMD at its actual nested path ([#560](https://github.com/Public-Vinyl-Radio/groovenet/issues/560)) ([a7f62b9](https://github.com/Public-Vinyl-Radio/groovenet/commit/a7f62b9e6462472873e66b81ed5abd824d70bcff))
* **deploy:** require per-host external volume names in docker-compose.prod.yml ([#539](https://github.com/Public-Vinyl-Radio/groovenet/issues/539)) ([6c4bbb6](https://github.com/Public-Vinyl-Radio/groovenet/commit/6c4bbb6f043d7e7a0b3454af273e071aea01af47))
* **deps:** pin npm 12.0.0 across bootstrap, Docker, and CI ([#517](https://github.com/Public-Vinyl-Radio/groovenet/issues/517)) ([dfc4798](https://github.com/Public-Vinyl-Radio/groovenet/commit/dfc47984d822f72609afb6e5107d347cc5d587fa))
* **developer-tools:** package Storybook in app images ([#525](https://github.com/Public-Vinyl-Radio/groovenet/issues/525)) ([70b026c](https://github.com/Public-Vinyl-Radio/groovenet/commit/70b026cee04ed3f8825c83e6ed79c08a4ca493b8))
* **discogs-sync:** report per-track upsert failures ([#536](https://github.com/Public-Vinyl-Radio/groovenet/issues/536)) ([55cad0b](https://github.com/Public-Vinyl-Radio/groovenet/commit/55cad0bbb07cfc6acca3118332305661590e78d2))
* **enrich:** surface track save failures instead of failing silently ([#554](https://github.com/Public-Vinyl-Radio/groovenet/issues/554)) ([0a70403](https://github.com/Public-Vinyl-Radio/groovenet/commit/0a70403b19e1d8ab9fd773abbaa3b410ca58dc34))
* **essentia:** also check chords_key for key-profile disagreement ([#530](https://github.com/Public-Vinyl-Radio/groovenet/issues/530)) ([c20adbc](https://github.com/Public-Vinyl-Radio/groovenet/commit/c20adbc74b8123ad5dde657f05e03cbbf0f952e0))
* **essentia:** pick key by consensus among the three profiles, not always edma ([#537](https://github.com/Public-Vinyl-Radio/groovenet/issues/537)) ([da3c07a](https://github.com/Public-Vinyl-Radio/groovenet/commit/da3c07a868e1609793bd1d7e1024fd93fc52dbe9))
* **essentia:** surface key confidence and profile disagreement ([#527](https://github.com/Public-Vinyl-Radio/groovenet/issues/527)) ([a41e9dd](https://github.com/Public-Vinyl-Radio/groovenet/commit/a41e9dd2cc4ad6e6bc105c3d52c4bd1a4fab496c))

## [0.3.2](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.1...v0.3.2) (2026-10-10)


### Features

* **albums:** album artwork preview, restore, upload and similarity-gated bulk matching ([#496](https://github.com/Public-Vinyl-Radio/groovenet/issues/496)) ([36e7ae9](https://github.com/Public-Vinyl-Radio/groovenet/commit/36e7ae907962302dd8399f7f1d6e8b8d535200e5))
* **command-palette:** search genres and albums, search everywhere ([#492](https://github.com/Public-Vinyl-Radio/groovenet/issues/492)) ([c510995](https://github.com/Public-Vinyl-Radio/groovenet/commit/c510995043d042776162e355d3d5e9f364c061ab))
* **genres:** genre pages ([#376](https://github.com/Public-Vinyl-Radio/groovenet/issues/376)) ([#458](https://github.com/Public-Vinyl-Radio/groovenet/issues/458)) ([c1f9143](https://github.com/Public-Vinyl-Radio/groovenet/commit/c1f91432c143bd21cd2b08c6028d03770538a547))
* **genres:** show track genres on every track list ([#493](https://github.com/Public-Vinyl-Radio/groovenet/issues/493)) ([25b06b3](https://github.com/Public-Vinyl-Radio/groovenet/commit/25b06b397728fbb514fcd96884308b00014489b7))
* **jobs:** show embedding queue status and failures on the jobs page ([#477](https://github.com/Public-Vinyl-Radio/groovenet/issues/477)) ([12ab1d2](https://github.com/Public-Vinyl-Radio/groovenet/commit/12ab1d2f784d095ed032ce1c34c6ea4257599ced))
* **now-playing:** publish record labels in MQTT metadata ([#498](https://github.com/Public-Vinyl-Radio/groovenet/issues/498)) ([4d92af2](https://github.com/Public-Vinyl-Radio/groovenet/commit/4d92af292ac9312c705ee24d6264947b8980b943))
* **now-playing:** track live plays and publish them to MQTT ([#466](https://github.com/Public-Vinyl-Radio/groovenet/issues/466)) ([cdd77e2](https://github.com/Public-Vinyl-Radio/groovenet/commit/cdd77e2ad92253ca434c2526d66ef1d081902439))
* **pwa:** add standalone pull-to-refresh ([#481](https://github.com/Public-Vinyl-Radio/groovenet/issues/481)) ([12bdb8d](https://github.com/Public-Vinyl-Radio/groovenet/commit/12bdb8d503ba50998f881878919b2ac759571adc))
* **worktree:** add worktree-gc and herdr-done ([#474](https://github.com/Public-Vinyl-Radio/groovenet/issues/474)) ([ff33d68](https://github.com/Public-Vinyl-Radio/groovenet/commit/ff33d68137650ca9149c03bdbfb3e88649929552))
* **worktree:** start a coding agent from herdr-task ([#464](https://github.com/Public-Vinyl-Radio/groovenet/issues/464)) ([ea63dc4](https://github.com/Public-Vinyl-Radio/groovenet/commit/ea63dc45a49ac838fe79fa894bb97b53a430b687))


### Bug Fixes

* **backup:** stream pg_dump and restores to disk instead of buffering ([#459](https://github.com/Public-Vinyl-Radio/groovenet/issues/459)) ([#460](https://github.com/Public-Vinyl-Radio/groovenet/issues/460)) ([d7b1c45](https://github.com/Public-Vinyl-Radio/groovenet/commit/d7b1c45b6ca4de2db2f87b1a24c88c429f0ae92e))
* **db:** raise maintenance_work_mem so restore can build ivfflat indexes ([#491](https://github.com/Public-Vinyl-Radio/groovenet/issues/491)) ([a23e930](https://github.com/Public-Vinyl-Radio/groovenet/commit/a23e93024def83064a1f1a055c979310b23d29fd))
* **genres:** accept nullable album metadata ([#479](https://github.com/Public-Vinyl-Radio/groovenet/issues/479)) ([86c9a3b](https://github.com/Public-Vinyl-Radio/groovenet/commit/86c9a3b468cf01dd0060083d28fc2441e87465db))
* **player:** finished-queue idle state, mobile dismiss, artwork fallback, title truncation ([#483](https://github.com/Public-Vinyl-Radio/groovenet/issues/483)) ([747a8b5](https://github.com/Public-Vinyl-Radio/groovenet/commit/747a8b55c5351dac826d28d67a47f5666a5b83a8))
* **settings:** tabbed layout and dark-mode colours ([#489](https://github.com/Public-Vinyl-Radio/groovenet/issues/489)) ([9c7a819](https://github.com/Public-Vinyl-Radio/groovenet/commit/9c7a819eebfa7ee1cf35b7498137728bb9b53c54))
* **tracks:** treat missing hasVectors as unknown, not missing ([#478](https://github.com/Public-Vinyl-Radio/groovenet/issues/478)) ([be01dd8](https://github.com/Public-Vinyl-Radio/groovenet/commit/be01dd882f40ca05b80bf221ae617b20ba45d719))

## [0.3.1](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.3.0...v0.3.1) (2026-10-06)


### Features

* **cli:** groovenet genres review for fast reconciliation decisions ([#442](https://github.com/Public-Vinyl-Radio/groovenet/issues/442)) ([4c2205b](https://github.com/Public-Vinyl-Radio/groovenet/commit/4c2205b1d5ff5eb34281d470299912c5777d1760))
* **embeddings:** add a context embedding for natural-language retrieval ([#411](https://github.com/Public-Vinyl-Radio/groovenet/issues/411)) ([805820b](https://github.com/Public-Vinyl-Radio/groovenet/commit/805820b4aa6b91cf4717e05727dcbe2ee248b4bd))
* **embeddings:** evaluate AI track notes for semantic retrieval ([#404](https://github.com/Public-Vinyl-Radio/groovenet/issues/404)) ([4b4ba62](https://github.com/Public-Vinyl-Radio/groovenet/commit/4b4ba62b21f1fd5a0b32883d60b26ddb829fde93))
* **embeddings:** evaluate candidate embedding texts and models ([#382](https://github.com/Public-Vinyl-Radio/groovenet/issues/382)) ([#406](https://github.com/Public-Vinyl-Radio/groovenet/issues/406)) ([c897c77](https://github.com/Public-Vinyl-Radio/groovenet/commit/c897c773632ca2e16e5d6b77bd4709653a1f3907))
* **enrich:** constrain AI genre suggestions to the taxonomy ([#437](https://github.com/Public-Vinyl-Radio/groovenet/issues/437)) ([1d1c2e1](https://github.com/Public-Vinyl-Radio/groovenet/commit/1d1c2e1ef57313882308e35d546d32090a9a5b72))
* **enrichment:** default AI metadata off in the enrichment wizard ([#426](https://github.com/Public-Vinyl-Radio/groovenet/issues/426)) ([9aab91b](https://github.com/Public-Vinyl-Radio/groovenet/commit/9aab91bb33e14080be5e4eb549792feecebb5fca))
* **genres:** add canonical taxonomy and admin API ([#414](https://github.com/Public-Vinyl-Radio/groovenet/issues/414)) ([2a72ae6](https://github.com/Public-Vinyl-Radio/groovenet/commit/2a72ae6f9a3f1fa7ff75b0d31b55d6a26d5bde43))
* **genres:** clickable genre badges ([#376](https://github.com/Public-Vinyl-Radio/groovenet/issues/376)) ([#453](https://github.com/Public-Vinyl-Radio/groovenet/issues/453)) ([fc4c2c2](https://github.com/Public-Vinyl-Radio/groovenet/commit/fc4c2c2e557ecf87842f6859a9c6e4fc6e759fd2))
* **genres:** pick track genres from the taxonomy, and badge them ([#432](https://github.com/Public-Vinyl-Radio/groovenet/issues/432)) ([41f7511](https://github.com/Public-Vinyl-Radio/groovenet/commit/41f751180dfdffc9fcad8a0db4759a756830c051))
* **genres:** reconcile local_tags onto the taxonomy via reviewed proposals ([#438](https://github.com/Public-Vinyl-Radio/groovenet/issues/438)) ([a8e658f](https://github.com/Public-Vinyl-Radio/groovenet/commit/a8e658f356b780bb4514c46301d3de849e7eff33))
* **genres:** scope local_tags reconciliation to one friend ([#439](https://github.com/Public-Vinyl-Radio/groovenet/issues/439)) ([dd19ee6](https://github.com/Public-Vinyl-Radio/groovenet/commit/dd19ee6627e3472cc74d29ea11a4e6d9c440078b))
* **genres:** store track genres as taxonomy links, with descriptors ([#431](https://github.com/Public-Vinyl-Radio/groovenet/issues/431)) ([1454744](https://github.com/Public-Vinyl-Radio/groovenet/commit/14547442fbbe130d7b757efdcb15fdeb1555cefb))
* **search:** cap natural-language results at 3 per release ([#424](https://github.com/Public-Vinyl-Radio/groovenet/issues/424)) ([#427](https://github.com/Public-Vinyl-Radio/groovenet/issues/427)) ([923ea08](https://github.com/Public-Vinyl-Radio/groovenet/commit/923ea082ca87eb2409bc3ee39f41690f51f046c9))
* **search:** filter tracks and albums by genre, including subgenres ([#375](https://github.com/Public-Vinyl-Radio/groovenet/issues/375)) ([#444](https://github.com/Public-Vinyl-Radio/groovenet/issues/444)) ([1f18c6f](https://github.com/Public-Vinyl-Radio/groovenet/commit/1f18c6f926627374fe89b555be3f6b1ddec7fc51))
* **search:** genre filter in the search and albums UI, with genre counts ([#375](https://github.com/Public-Vinyl-Radio/groovenet/issues/375)) ([#446](https://github.com/Public-Vinyl-Radio/groovenet/issues/446)) ([0e974f8](https://github.com/Public-Vinyl-Radio/groovenet/commit/0e974f88b956a526f857607e512fd9e5e195d26b))
* **search:** group the missing-data filters into a dropdown, and add BPM/key/rating controls ([#447](https://github.com/Public-Vinyl-Radio/groovenet/issues/447)) ([#449](https://github.com/Public-Vinyl-Radio/groovenet/issues/449)) ([82136ff](https://github.com/Public-Vinyl-Radio/groovenet/commit/82136ff7591e29d34ab1b67d61a7f7682717737a))
* **search:** natural-language track search over context embeddings ([#413](https://github.com/Public-Vinyl-Radio/groovenet/issues/413)) ([11eaa54](https://github.com/Public-Vinyl-Radio/groovenet/commit/11eaa54d5f5110ee4ccbfcbeef391e222d06fa31))


### Bug Fixes

* **dev:** run the app as the checkout owner on Linux bind mounts ([#430](https://github.com/Public-Vinyl-Radio/groovenet/issues/430)) ([19bf8ac](https://github.com/Public-Vinyl-Radio/groovenet/commit/19bf8ac14858288d9e23303cb2a11415ad182057))
* **discogs:** store empty imported local tags as null ([#445](https://github.com/Public-Vinyl-Radio/groovenet/issues/445)) ([d58bfb2](https://github.com/Public-Vinyl-Radio/groovenet/commit/d58bfb21c136b7fc697991edd33935cec18595c7))
* **embeddings:** skip the periodic sweep while embedding jobs are pending ([#420](https://github.com/Public-Vinyl-Radio/groovenet/issues/420)) ([9218762](https://github.com/Public-Vinyl-Radio/groovenet/commit/921876223546be0231c9108333f43f8bc1340d0a))
* **embeddings:** version embedding templates and fix identity accent normalization ([#410](https://github.com/Public-Vinyl-Radio/groovenet/issues/410)) ([1b41408](https://github.com/Public-Vinyl-Radio/groovenet/commit/1b41408faf174765ddfa6a93a1518b830329717f))
* **genres:** fewer new-genre proposals, and skip empty array local_tags ([#441](https://github.com/Public-Vinyl-Radio/groovenet/issues/441)) ([3d8db71](https://github.com/Public-Vinyl-Radio/groovenet/commit/3d8db7187713cb7f908c06c8ea65db45f6613bb6))
* **genres:** map local_tags to the most specific genre, and match spelling variants ([#443](https://github.com/Public-Vinyl-Radio/groovenet/issues/443)) ([b9d8f1a](https://github.com/Public-Vinyl-Radio/groovenet/commit/b9d8f1a2e1cfda5d239c1eeb383022b5e6b5faa7))
* **genres:** require a third of an album's tagged tracks to match a genre ([#448](https://github.com/Public-Vinyl-Radio/groovenet/issues/448)) ([#454](https://github.com/Public-Vinyl-Radio/groovenet/issues/454)) ([5fe2d77](https://github.com/Public-Vinyl-Radio/groovenet/commit/5fe2d7761e4aa6334ef72e4c2c767a8426ffe32d))
* **migrations:** include genre seed in migrator image ([#417](https://github.com/Public-Vinyl-Radio/groovenet/issues/417)) ([e236c41](https://github.com/Public-Vinyl-Radio/groovenet/commit/e236c4142141327f0dbc39b98b6e69b13b6f9940))
* **migrations:** reorder genre taxonomy migration after embedding migrations ([#418](https://github.com/Public-Vinyl-Radio/groovenet/issues/418)) ([d126f36](https://github.com/Public-Vinyl-Radio/groovenet/commit/d126f366c7e5f83f8dd622b4d512f7d161d34fbb))
* **recommendations:** keep track suggestions to the selected library ([#428](https://github.com/Public-Vinyl-Radio/groovenet/issues/428)) ([bacee27](https://github.com/Public-Vinyl-Radio/groovenet/commit/bacee272558e8adbf5ffba2740d6d24303cf8cc5))
* **search:** apply BPM, key and rating filters in every search mode ([#422](https://github.com/Public-Vinyl-Radio/groovenet/issues/422)) ([96a05e3](https://github.com/Public-Vinyl-Radio/groovenet/commit/96a05e3db201d0a12c839d71eb6a28d11b49f86e))
* **test:** probe throwaway Postgres over TCP before running tests ([#423](https://github.com/Public-Vinyl-Radio/groovenet/issues/423)) ([bcb0830](https://github.com/Public-Vinyl-Radio/groovenet/commit/bcb0830c835eeb84c28651468314696deb398c4a))


### Performance Improvements

* **embeddings:** batch queue jobs and prioritize interactive work ([#452](https://github.com/Public-Vinyl-Radio/groovenet/issues/452)) ([9073940](https://github.com/Public-Vinyl-Radio/groovenet/commit/907394002253588c95cc9ffac6b0374f835478b9))

## [0.3.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.2.10...v0.3.0) (2026-10-04)


### ⚠ BREAKING CHANGES

* **embeddings:** remove the legacy tracks.embedding prompt embedding ([#402](https://github.com/Public-Vinyl-Radio/groovenet/issues/402))

### Features

* **embeddings:** backfill API, CLI and status ([#392](https://github.com/Public-Vinyl-Radio/groovenet/issues/392)) ([a7ff8f9](https://github.com/Public-Vinyl-Radio/groovenet/commit/a7ff8f9094f51b3677d1c57f0128830cded0c7be))
* **embeddings:** feed ga-service audio_vibe vectors from track_embeddings ([#401](https://github.com/Public-Vinyl-Radio/groovenet/issues/401)) ([2c8b6f9](https://github.com/Public-Vinyl-Radio/groovenet/commit/2c8b6f9b15da1c03552a5018e82bef63fd89802c))
* **embeddings:** move generation onto a retryable background queue ([#389](https://github.com/Public-Vinyl-Radio/groovenet/issues/389)) ([c56af27](https://github.com/Public-Vinyl-Radio/groovenet/commit/c56af2797841691751000ec5cbf3298309dc06f9))
* **embeddings:** provider interface and multi-model support for identity/audio_vibe ([#394](https://github.com/Public-Vinyl-Radio/groovenet/issues/394)) ([f492a5b](https://github.com/Public-Vinyl-Radio/groovenet/commit/f492a5beef06df0e4ce8e6474c95c2d5c0ddbcfa))
* **embeddings:** remove the legacy tracks.embedding prompt embedding ([#402](https://github.com/Public-Vinyl-Radio/groovenet/issues/402)) ([079dc1b](https://github.com/Public-Vinyl-Radio/groovenet/commit/079dc1bf6973e1be7a65301689e461533327d868))
* **records:** add CLI commands and MCP tools ([#391](https://github.com/Public-Vinyl-Radio/groovenet/issues/391)) ([a43a647](https://github.com/Public-Vinyl-Radio/groovenet/commit/a43a6475ef80b0001a235cd51cbee0d81e31aee5))
* **spins:** log a playlist as spins ([#395](https://github.com/Public-Vinyl-Radio/groovenet/issues/395)) ([db091a1](https://github.com/Public-Vinyl-Radio/groovenet/commit/db091a184ffa4e453926a4753db1c44dd7f1e3bd))


### Bug Fixes

* **ui:** stop splitting Discogs genres like 'Funk / Soul' into two badges ([#403](https://github.com/Public-Vinyl-Radio/groovenet/issues/403)) ([0827ffb](https://github.com/Public-Vinyl-Radio/groovenet/commit/0827ffb22b6e374c357c0c21fe8c1161816abe31))

## [0.2.10](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.2.9...v0.2.10) (2026-10-02)


### Features

* **records:** record care UI — log care, copies on album detail, chores view ([#367](https://github.com/Public-Vinyl-Radio/groovenet/issues/367)) ([0909d8f](https://github.com/Public-Vinyl-Radio/groovenet/commit/0909d8fc8a13848caf4297b98b7cdc805242ca8d))
* **records:** track physical copies and care actions ([#358](https://github.com/Public-Vinyl-Radio/groovenet/issues/358)) ([52f32fc](https://github.com/Public-Vinyl-Radio/groovenet/commit/52f32fcdd409c8a30c54392a1befb2df201af1a4))


### Bug Fixes

* **spins:** keep one play of a recording on two releases as one spin ([#366](https://github.com/Public-Vinyl-Radio/groovenet/issues/366)) ([ed314c6](https://github.com/Public-Vinyl-Radio/groovenet/commit/ed314c62acd414e3f97c02c35dd808ecbaf18e66))

## [0.2.9](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.2.8...v0.2.9) (2026-09-30)


### Features

* **analytics:** instrument spins, sets, recommendations and sync; IDs-only events ([#347](https://github.com/Public-Vinyl-Radio/groovenet/issues/347)) ([66ae6ca](https://github.com/Public-Vinyl-Radio/groovenet/commit/66ae6ca9a99cd774bb4c74efec7f59d6f3d6a22d))
* **analytics:** report download outcomes and instrument enrich, palette and recommendations ([#348](https://github.com/Public-Vinyl-Radio/groovenet/issues/348)) ([ccf654d](https://github.com/Public-Vinyl-Radio/groovenet/commit/ccf654de72767e81303289209401939aab792b38))
* **analytics:** wrap analytics behind a provider-agnostic module with an off switch ([#344](https://github.com/Public-Vinyl-Radio/groovenet/issues/344)) ([262d52b](https://github.com/Public-Vinyl-Radio/groovenet/commit/262d52b3d91042860806c78ba0bb55cdc3311931))


### Bug Fixes

* **spins:** stop the aggregation lookback splitting a play into duplicate spins ([#350](https://github.com/Public-Vinyl-Radio/groovenet/issues/350)) ([c7bcc35](https://github.com/Public-Vinyl-Radio/groovenet/commit/c7bcc350fb0b3e1f0c6b1f8706b4e2463b8513a4))

## [0.2.8](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.2.7...v0.2.8) (2026-09-28)


### Features

* **spins:** edit spins and move delete into an actions menu ([#341](https://github.com/Public-Vinyl-Radio/groovenet/issues/341)) ([8a1057d](https://github.com/Public-Vinyl-Radio/groovenet/commit/8a1057d29f256ba73cc6ec0b5e257830c68b486f))
* **spins:** show what was played on album spin rows ([#337](https://github.com/Public-Vinyl-Radio/groovenet/issues/337)) ([82ddb48](https://github.com/Public-Vinyl-Radio/groovenet/commit/82ddb4857e64bee7a73a94491f377ffadf21ee30))
* **spins:** show what was played on recent spin cards ([#340](https://github.com/Public-Vinyl-Radio/groovenet/issues/340)) ([abb90de](https://github.com/Public-Vinyl-Radio/groovenet/commit/abb90de1b1f36c79946b28d0318a5a7016756775))


### Bug Fixes

* **detections:** keep detections a spin points to when pruning ([#343](https://github.com/Public-Vinyl-Radio/groovenet/issues/343)) ([0298ed3](https://github.com/Public-Vinyl-Radio/groovenet/commit/0298ed3473d679a6ac27b7e638ecdb88bae61307))

## [0.2.7](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.2.6...v0.2.7) (2026-09-26)


### Features

* **cli:** derive a set's tracklist with groovenet sets ([#321](https://github.com/Public-Vinyl-Radio/groovenet/issues/321)) ([976db63](https://github.com/Public-Vinyl-Radio/groovenet/commit/976db63c4dfe91d62995f3fc3342842b9186ef4a))
* **cli:** review a set's differences and correct the playlist ([#326](https://github.com/Public-Vinyl-Radio/groovenet/issues/326)) ([61a0ca5](https://github.com/Public-Vinyl-Radio/groovenet/commit/61a0ca5cfb6d8ee07ae79fe6c4e52ee3056c485c))
* **fingerprint:** match every window of a set recording ([#319](https://github.com/Public-Vinyl-Radio/groovenet/issues/319)) ([56c9887](https://github.com/Public-Vinyl-Radio/groovenet/commit/56c988767c6989b318c0bf5c4a6ea0b3749d74ef))
* **fingerprint:** run set recordings on their own worker ([#316](https://github.com/Public-Vinyl-Radio/groovenet/issues/316)) ([68fbaed](https://github.com/Public-Vinyl-Radio/groovenet/commit/68fbaedb01ea556b2fcf94abc1904c4d7b0e3534))
* **obs:** structured logging and counters for the audio ingest pipeline ([#329](https://github.com/Public-Vinyl-Radio/groovenet/issues/329)) ([689ec77](https://github.com/Public-Vinyl-Radio/groovenet/commit/689ec77bbd726a86cf4e1cd90d533fe2c837b62f))
* **release:** deploy main's tested images as a release candidate ([#322](https://github.com/Public-Vinyl-Radio/groovenet/issues/322)) ([e66cc0f](https://github.com/Public-Vinyl-Radio/groovenet/commit/e66cc0fc08a8a579fcf19832e0c49ed789679f67))
* **sets:** derive a tracklist and a diff from a set recording ([#320](https://github.com/Public-Vinyl-Radio/groovenet/issues/320)) ([f0f47e4](https://github.com/Public-Vinyl-Radio/groovenet/commit/f0f47e4519b729c116339f657f3a5c0fc0d1d1a4))


### Bug Fixes

* **fingerprints:** re-fingerprint replaced audio, cheaply ([#327](https://github.com/Public-Vinyl-Radio/groovenet/issues/327)) ([d6c3b33](https://github.com/Public-Vinyl-Radio/groovenet/commit/d6c3b332a53dae53ab0dfbdb08d07744532b9b38))
* **release:** check out a release candidate's commit on the box ([#323](https://github.com/Public-Vinyl-Radio/groovenet/issues/323)) ([350bbbd](https://github.com/Public-Vinyl-Radio/groovenet/commit/350bbbd3ce934509379fb06ca67d01ecfb096a2c))
* **release:** tag release PRs that only bump the root package ([#314](https://github.com/Public-Vinyl-Radio/groovenet/issues/314)) ([045089d](https://github.com/Public-Vinyl-Radio/groovenet/commit/045089de16fb70262e686adf4d9466fcb7fb0837))
* **sets:** let the app write set recordings, and never hang an upload ([#324](https://github.com/Public-Vinyl-Radio/groovenet/issues/324)) ([68ec293](https://github.com/Public-Vinyl-Radio/groovenet/commit/68ec2936194e738c869090c8cfdd4375ed14dac7))
* **sets:** stop repetitive music splitting one play into several ([#325](https://github.com/Public-Vinyl-Radio/groovenet/issues/325)) ([9a429e3](https://github.com/Public-Vinyl-Radio/groovenet/commit/9a429e39820be205db4fa30cc008ed7d3c8b7ee2))
* **vinyl:** fewer false plays, and spins from buffered audio ([#328](https://github.com/Public-Vinyl-Radio/groovenet/issues/328)) ([52eeb1d](https://github.com/Public-Vinyl-Radio/groovenet/commit/52eeb1d6d6fbfe1f12ae29f4b69c5856281be0b7))


### Performance Improvements

* **fingerprint:** pack the reference index into numpy arrays ([#318](https://github.com/Public-Vinyl-Radio/groovenet/issues/318)) ([4e8e46d](https://github.com/Public-Vinyl-Radio/groovenet/commit/4e8e46d0376a1463b73ce626f9aba32b7f1e29ee))

## [0.2.6](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.2.5...v0.2.6) (2026-09-25)


### Features

* **obs:** add the vinyl pipeline debug page ([#309](https://github.com/Public-Vinyl-Radio/groovenet/issues/309)) ([d42c7ef](https://github.com/Public-Vinyl-Radio/groovenet/commit/d42c7ef2b6f412b5e82da5792fb628a4ddab884e))


### Bug Fixes

* **ingest:** chown the audio-ingest volume at startup ([#311](https://github.com/Public-Vinyl-Radio/groovenet/issues/311)) ([78b2ab4](https://github.com/Public-Vinyl-Radio/groovenet/commit/78b2ab48b11172819a305a3108add747dba60d8b))
* **restore:** stop using DROP OWNED on full restores ([#310](https://github.com/Public-Vinyl-Radio/groovenet/issues/310)) ([ee8dd8e](https://github.com/Public-Vinyl-Radio/groovenet/commit/ee8dd8e3bf15772803912ffe029da1445a649aef))

## [0.2.5](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.2.4...v0.2.5) (2026-09-22)


### Features

* **fingerprints:** index new audio automatically instead of by hand ([#305](https://github.com/Public-Vinyl-Radio/groovenet/issues/305)) ([299e42b](https://github.com/Public-Vinyl-Radio/groovenet/commit/299e42b561e169e827a1061e358bf11b3de64da6))


### Bug Fixes

* **ingest:** make the audio-ingest volume writable by the app ([#301](https://github.com/Public-Vinyl-Radio/groovenet/issues/301)) ([6ee2225](https://github.com/Public-Vinyl-Radio/groovenet/commit/6ee2225fb6699738558b4406a01c2ab2994c2739))
* **matcher:** refuse a query window with too little fingerprint variety ([#307](https://github.com/Public-Vinyl-Radio/groovenet/issues/307)) ([c40cfcf](https://github.com/Public-Vinyl-Radio/groovenet/commit/c40cfcf857fb14de1629c5e1e5c7caaaa2a9a8f8))
* **spins:** wire play aggregation into a trigger and a scheduler ([#308](https://github.com/Public-Vinyl-Radio/groovenet/issues/308)) ([d18bda6](https://github.com/Public-Vinyl-Radio/groovenet/commit/d18bda605fc0d56d5da4403ff0b273d7f9b26ccc))

## [0.2.4](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.2.3...v0.2.4) (2026-09-21)


### Features

* **obs:** read APIs and CLI for the vinyl ingest pipeline ([#300](https://github.com/Public-Vinyl-Radio/groovenet/issues/300)) ([7dc74cc](https://github.com/Public-Vinyl-Radio/groovenet/commit/7dc74cc8360cc341f604c0008b861d77ca1be846))
* **spins:** aggregate detections into automatic sessions ([#296](https://github.com/Public-Vinyl-Radio/groovenet/issues/296)) ([2045bc8](https://github.com/Public-Vinyl-Radio/groovenet/commit/2045bc8678c91faa18a78073da16d2b0f4029036))

## [0.2.3](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.2.2...v0.2.3) (2026-09-21)


### Bug Fixes

* **deploy:** default the fingerprint matcher to chromaprint ([#295](https://github.com/Public-Vinyl-Radio/groovenet/issues/295)) ([925324f](https://github.com/Public-Vinyl-Radio/groovenet/commit/925324f949b1dfa177dc9b6d6b74908cfd39b95c))

## [0.2.2](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.2.1...v0.2.2) (2026-09-21)


### Features

* **api:** POST /api/audio/ingest for vinyl listener audio chunks ([#293](https://github.com/Public-Vinyl-Radio/groovenet/issues/293)) ([4c51a39](https://github.com/Public-Vinyl-Radio/groovenet/commit/4c51a39173af8f1b6b1f325ba398bff85743ab4b))
* **api:** queue ingested audio and manage the ingest lifecycle ([#294](https://github.com/Public-Vinyl-Radio/groovenet/issues/294)) ([a96dbe0](https://github.com/Public-Vinyl-Radio/groovenet/commit/a96dbe0565a027d1b116edb5c61f9956db5de971))
* **cli:** groovenet fingerprint-library reference indexing command ([#288](https://github.com/Public-Vinyl-Radio/groovenet/issues/288)) ([a16cf63](https://github.com/Public-Vinyl-Radio/groovenet/commit/a16cf6351f8c70c4d37c47ff22dc62173133168d))
* **db:** add audio ingest records ([#286](https://github.com/Public-Vinyl-Radio/groovenet/issues/286)) ([5d5347f](https://github.com/Public-Vinyl-Radio/groovenet/commit/5d5347f919d941d78db25a20ad8b2b42ce635f88))
* **db:** add raw play detections ([#289](https://github.com/Public-Vinyl-Radio/groovenet/issues/289)) ([cb0c285](https://github.com/Public-Vinyl-Radio/groovenet/commit/cb0c2856cb0ef567694a02c5a5673e6873823e88))
* **db:** add reference fingerprint index schema ([#285](https://github.com/Public-Vinyl-Radio/groovenet/issues/285)) ([c9e1a03](https://github.com/Public-Vinyl-Radio/groovenet/commit/c9e1a03aa01548e0a399c2ef178739958d71affa))
* **infra:** sweep the audio ingest volume on a retention policy ([#290](https://github.com/Public-Vinyl-Radio/groovenet/issues/290)) ([dc38c55](https://github.com/Public-Vinyl-Radio/groovenet/commit/dc38c55353599ee432462f95a8631d463e1087a4))
* **service:** fingerprint-service skeleton with stubbed matcher ([#287](https://github.com/Public-Vinyl-Radio/groovenet/issues/287)) ([3c23983](https://github.com/Public-Vinyl-Radio/groovenet/commit/3c239835866b4d56751a9a11489c59d655165c31))
* **service:** match ingested audio against the reference fingerprint index ([#292](https://github.com/Public-Vinyl-Radio/groovenet/issues/292)) ([5a28ebc](https://github.com/Public-Vinyl-Radio/groovenet/commit/5a28ebc1472379d19394a0d0d06daf335b54e261))


### Bug Fixes

* **build:** silence runtime path tracing warnings ([#291](https://github.com/Public-Vinyl-Radio/groovenet/issues/291)) ([8b95cdc](https://github.com/Public-Vinyl-Radio/groovenet/commit/8b95cdc4981abf41846accbd8f9028c1b68ba0ad))
* **dev:** skip NFS mount when host is unset ([#283](https://github.com/Public-Vinyl-Radio/groovenet/issues/283)) ([7af6519](https://github.com/Public-Vinyl-Radio/groovenet/commit/7af65192e4c96674652babc9746a0dd17e09106c))

## [0.2.1](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.2.0...v0.2.1) (2026-09-20)


### Bug Fixes

* **release:** keep workspace dependency ranges in step with versions ([#263](https://github.com/Public-Vinyl-Radio/groovenet/issues/263)) ([1d68be2](https://github.com/Public-Vinyl-Radio/groovenet/commit/1d68be26a0586f9e12b3edcc55f7a40b6050bcf7))
* **release:** put every package in one release PR ([#267](https://github.com/Public-Vinyl-Radio/groovenet/issues/267)) ([a092b03](https://github.com/Public-Vinyl-Radio/groovenet/commit/a092b03098b67248c8cdc58484487af7ea0e90c7))
* **release:** release the client and CLI together ([#265](https://github.com/Public-Vinyl-Radio/groovenet/issues/265)) ([11a3be7](https://github.com/Public-Vinyl-Radio/groovenet/commit/11a3be7d81cec9dc5395f6ae54192af80fd3b104))

## [0.2.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.1.11...v0.2.0) (2026-09-20)


### ⚠ BREAKING CHANGES

* **cli:** remove the playback commands that never worked ([#261](https://github.com/Public-Vinyl-Radio/groovenet/issues/261))

### Features

* **cli:** remove the playback commands that never worked ([#261](https://github.com/Public-Vinyl-Radio/groovenet/issues/261)) ([75e5770](https://github.com/Public-Vinyl-Radio/groovenet/commit/75e5770dedd2f7f456ffaa5be940231800ffb5c3))
* **playlists:** add set metadata and history ([#257](https://github.com/Public-Vinyl-Radio/groovenet/issues/257)) ([f0e822c](https://github.com/Public-Vinyl-Radio/groovenet/commit/f0e822cce8abfb2aeb876f3c9e3225e5f914475b))


### Bug Fixes

* **albums:** correct vinyl side labels and identity hash mutation ([#245](https://github.com/Public-Vinyl-Radio/groovenet/issues/245)) ([fed0c13](https://github.com/Public-Vinyl-Radio/groovenet/commit/fed0c13d5d48308cd165479daec47d3a897f0224))
* **backup:** prevent concurrent Restic runs ([#241](https://github.com/Public-Vinyl-Radio/groovenet/issues/241)) ([5cfbb36](https://github.com/Public-Vinyl-Radio/groovenet/commit/5cfbb36cb2c2009f73d4e0aee8ab4b2909bdc241))
* **db:** keep the original error when a transaction rollback fails ([#243](https://github.com/Public-Vinyl-Radio/groovenet/issues/243)) ([58ad074](https://github.com/Public-Vinyl-Radio/groovenet/commit/58ad074c494e86f9ec5bed55cb00b3a0fa39526e))

## [0.1.11](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.1.10...v0.1.11) (2026-09-19)


### Bug Fixes

* **ci:** resolve CI warnings and pin Ubuntu runners ([#236](https://github.com/Public-Vinyl-Radio/groovenet/issues/236)) ([5c86a83](https://github.com/Public-Vinyl-Radio/groovenet/commit/5c86a83b5d04c2700bc0a2535838623fca7137d6))
* **release:** create separate Release Please PRs ([#234](https://github.com/Public-Vinyl-Radio/groovenet/issues/234)) ([c97e868](https://github.com/Public-Vinyl-Radio/groovenet/commit/c97e868ab98a2c501503b48635a8131e49ff472a))

## [0.1.10](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.1.9...v0.1.10) (2026-09-19)


### Features

* add optional developer tools nav and page ([#223](https://github.com/Public-Vinyl-Radio/groovenet/issues/223)) ([489b759](https://github.com/Public-Vinyl-Radio/groovenet/commit/489b7595199d42d7e29ab95ff387e9a22e780cea))
* **backup:** add repository monitoring ([#215](https://github.com/Public-Vinyl-Radio/groovenet/issues/215)) ([52ece6a](https://github.com/Public-Vinyl-Radio/groovenet/commit/52ece6aced72ae69996c933d32992168963796b9))
* **openapi:** document tracks/deleted and backup endpoints ([#233](https://github.com/Public-Vinyl-Radio/groovenet/issues/233)) ([d44330d](https://github.com/Public-Vinyl-Radio/groovenet/commit/d44330d382a1843d8064ac43e5ee9ee8c5492f43))

## [0.1.9](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.1.8...v0.1.9) (2026-09-13)


### Bug Fixes

* **worker:** use Python 3.13 for gamdl ([#209](https://github.com/Public-Vinyl-Radio/groovenet/issues/209)) ([01d9337](https://github.com/Public-Vinyl-Radio/groovenet/commit/01d9337db2db1bbe8a36165c5707e0a0e7bea259))

## [0.1.8](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.1.7...v0.1.8) (2026-09-13)


### Bug Fixes

* **client:** align track search with API ([#207](https://github.com/Public-Vinyl-Radio/groovenet/issues/207)) ([596d8c5](https://github.com/Public-Vinyl-Radio/groovenet/commit/596d8c5df7987559be50d2e5bbd2c8c8a3e5c5e7))

## [0.1.7](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.1.6...v0.1.7) (2026-09-13)


### Bug Fixes

* **cli:** publish from app releases only ([#205](https://github.com/Public-Vinyl-Radio/groovenet/issues/205)) ([db3225d](https://github.com/Public-Vinyl-Radio/groovenet/commit/db3225d4d7d1c24829428c59a19a641d6a3606f8))

## [0.1.6](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.1.5...v0.1.6) (2026-09-12)


### Features

* **albums:** enqueue album for enrichment ([#201](https://github.com/Public-Vinyl-Radio/groovenet/issues/201)) ([957354c](https://github.com/Public-Vinyl-Radio/groovenet/commit/957354c6966a948ee9c5b6408819749596644f00))


### Bug Fixes

* **albums:** sort recently added by Groovenet import time ([#196](https://github.com/Public-Vinyl-Radio/groovenet/issues/196)) ([d0bd652](https://github.com/Public-Vinyl-Radio/groovenet/commit/d0bd652e926b747d0ac8d8a3c3916f8a40e4055a))
* **build:** configure Node types for TypeScript 7 ([#194](https://github.com/Public-Vinyl-Radio/groovenet/issues/194)) ([79fd18f](https://github.com/Public-Vinyl-Radio/groovenet/commit/79fd18f89b61ae7474cc422c281e749f56c1c6fe))
* render env non-interactively with op inject --force ([#163](https://github.com/Public-Vinyl-Radio/groovenet/issues/163)) ([2e55f42](https://github.com/Public-Vinyl-Radio/groovenet/commit/2e55f42a3356ec9e2f584c8d015a8a85b58fff81))

## [0.1.5](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.1.4...v0.1.5) (2026-09-11)


### Features

* reorder playlist PDF export columns to #, ID, Pos ([#157](https://github.com/Public-Vinyl-Radio/groovenet/issues/157)) ([fde40a7](https://github.com/Public-Vinyl-Radio/groovenet/commit/fde40a7fd368ad47a485bd643b9b2fe41a44506b))
* unify track actions menu across card, view, and edit ([#162](https://github.com/Public-Vinyl-Radio/groovenet/issues/162)) ([1b3f888](https://github.com/Public-Vinyl-Radio/groovenet/commit/1b3f88844c1a946ac73ef04bc404df9fb9e85263))


### Bug Fixes

* keep myapp network alias so Caddy resolves the webapp ([#160](https://github.com/Public-Vinyl-Radio/groovenet/issues/160)) ([4bb805f](https://github.com/Public-Vinyl-Radio/groovenet/commit/4bb805f6011a13e95fc7dbbf5fcdd6de7ebf38f4))
* stop standalone build from tracing the whole project ([#159](https://github.com/Public-Vinyl-Radio/groovenet/issues/159)) ([befbe45](https://github.com/Public-Vinyl-Radio/groovenet/commit/befbe458ac07a5964a4e8be8be77b979a8e390ef))

## [0.1.4](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.1.3...v0.1.4) (2026-09-07)


### Features

* add update-available check to the About page ([#154](https://github.com/Public-Vinyl-Radio/groovenet/issues/154)) ([5bd9af7](https://github.com/Public-Vinyl-Radio/groovenet/commit/5bd9af7688fa8d98eeada8f2118d254cb4370948))

## [0.1.3](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.1.2...v0.1.3) (2026-09-07)


### Bug Fixes

* build webapp image from the runner stage (not migrator) ([#152](https://github.com/Public-Vinyl-Radio/groovenet/issues/152)) ([1657610](https://github.com/Public-Vinyl-Radio/groovenet/commit/16576107c39a29343a981f3b91f70fdc9fedbd38))

## [0.1.2](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.1.1...v0.1.2) (2026-09-06)


### Performance Improvements

* standalone webapp image, amd64-only builds, rename myapp to webapp ([#150](https://github.com/Public-Vinyl-Radio/groovenet/issues/150)) ([98c5d34](https://github.com/Public-Vinyl-Radio/groovenet/commit/98c5d34466a7edb4e3b6d57106cb9f60c6be3e7c))

## [0.1.1](https://github.com/Public-Vinyl-Radio/groovenet/compare/v0.1.0...v0.1.1) (2026-09-06)


### Features

* About page, GrooveNet favicon, and release versioning system ([#148](https://github.com/Public-Vinyl-Radio/groovenet/issues/148)) ([75cb5cd](https://github.com/Public-Vinyl-Radio/groovenet/commit/75cb5cd8f52505a9b98b10ecb5c8faa9b0227563))


### Bug Fixes

* cache pg Pool in production to prevent connection exhaustion ([78ea8d2](https://github.com/Public-Vinyl-Radio/groovenet/commit/78ea8d225e82378bc4de2fcb85076588ceb93738))
* **ci:** add yaml peer dep for npm ci lockfile sync ([875ba92](https://github.com/Public-Vinyl-Radio/groovenet/commit/875ba9227905a7ca4cab63e5ca451186aff6d143))
* stringify manifest releaseIds to prevent .replace() crash ([83394b9](https://github.com/Public-Vinyl-Radio/groovenet/commit/83394b991f09f1cdb7c98b5c04807c8ab2ae5d75))
* stringify manifest releaseIds to prevent .replace() crash ([1187758](https://github.com/Public-Vinyl-Radio/groovenet/commit/11877588b6dfab9f3718b157f7bf29d028c7fd55))
