# Changelog

## [4.13.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v4.12.0...groovenet-client-v4.13.0) (2027-01-01)


### Features

* **system:** list passed albums' audio in the orphan scan, and move orphans to trash ([#1720](https://github.com/Public-Vinyl-Radio/groovenet/issues/1720)) ([048caa6](https://github.com/Public-Vinyl-Radio/groovenet/commit/048caa6e959d9e6ed945f5ca55de8bf5c4ca8b44))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.23.0 to 1.24.0

## [4.12.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v4.11.0...groovenet-client-v4.12.0) (2026-12-26)


### Features

* **ios:** App Store readiness: offline wording, typed pairing, ATS and local network keys, push gating ([#1672](https://github.com/Public-Vinyl-Radio/groovenet/issues/1672)) ([c9916e7](https://github.com/Public-Vinyl-Radio/groovenet/commit/c9916e7bbcb95dfd5a1d5bc7279b9cf98841578f))
* **providers:** provider registry, health on /api/status and System, provider token scope ([#1683](https://github.com/Public-Vinyl-Radio/groovenet/issues/1683)) ([d10ffc6](https://github.com/Public-Vinyl-Radio/groovenet/commit/d10ffc66ca1035f67672d0e67210790815549a80))


### Bug Fixes

* **push:** validate APNs settings at startup, back off on refused provider tokens, and surface Apple's reason ([#1670](https://github.com/Public-Vinyl-Radio/groovenet/issues/1670)) ([8dba7b7](https://github.com/Public-Vinyl-Radio/groovenet/commit/8dba7b7611e1ab5f14604f4f54e239587c28e52d))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.22.0 to 1.23.0

## [4.11.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v4.10.0...groovenet-client-v4.11.0) (2026-12-23)


### Features

* **albums:** album of the day with swappable engines and side-level cooldown ([#1631](https://github.com/Public-Vinyl-Radio/groovenet/issues/1631)) ([01ef42f](https://github.com/Public-Vinyl-Radio/groovenet/commit/01ef42fc44c6823cb05e91a797d4c246b8f74ac4))
* **albums:** Ollama shortlist engine and per-engine stats for album of the day ([#1641](https://github.com/Public-Vinyl-Radio/groovenet/issues/1641)) ([23a5505](https://github.com/Public-Vinyl-Radio/groovenet/commit/23a5505b8f8335b086430c6ae35e38636de88aa7))
* **albums:** Today's picks screen for album of the day, with the physical identifier ([#1645](https://github.com/Public-Vinyl-Radio/groovenet/issues/1645)) ([5cf342c](https://github.com/Public-Vinyl-Radio/groovenet/commit/5cf342c07ea55fffa5c2a5439621ef63cd68a7b5))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.21.0 to 1.22.0

## [4.10.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v4.9.0...groovenet-client-v4.10.0) (2026-12-22)


### Features

* **notifications:** per-category preferences and iOS grouping ([#1617](https://github.com/Public-Vinyl-Radio/groovenet/issues/1617)) ([fef1ef1](https://github.com/Public-Vinyl-Radio/groovenet/commit/fef1ef1b982ed89b054326f12deca79619b71f5b))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.20.0 to 1.21.0

## [4.9.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v4.8.0...groovenet-client-v4.9.0) (2026-12-21)


### Features

* **appearance:** split Labels into Labels and Data fonts, and shorter font lists ([#1607](https://github.com/Public-Vinyl-Radio/groovenet/issues/1607)) ([140af97](https://github.com/Public-Vinyl-Radio/groovenet/commit/140af97e5b29edc6b46952a295fc6a0641f61cbd))
* **notifications:** banner notification plumbing and test command ([#1606](https://github.com/Public-Vinyl-Radio/groovenet/issues/1606)) ([02d956d](https://github.com/Public-Vinyl-Radio/groovenet/commit/02d956d2ff1938306050e9fd6efc64dd969261af))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.19.0 to 1.20.0

## [4.8.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v4.7.0...groovenet-client-v4.8.0) (2026-12-21)


### Features

* **appearance:** a Shadows setting to turn the offset shadows off ([#1602](https://github.com/Public-Vinyl-Radio/groovenet/issues/1602)) ([788e94a](https://github.com/Public-Vinyl-Radio/groovenet/commit/788e94a189893fc800eaf96479dc6caabbf33a4b))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.18.0 to 1.19.0

## [4.7.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v4.6.0...groovenet-client-v4.7.0) (2026-12-18)


### Features

* **system:** API usage and AI spend card, and groovenet usage ([#1529](https://github.com/Public-Vinyl-Radio/groovenet/issues/1529)) ([49f6a5e](https://github.com/Public-Vinyl-Radio/groovenet/commit/49f6a5e061e140b66327ec66cf6aa26ee62748d5))
* **telemetry:** Postgres hourly usage rollup and read API ([#1528](https://github.com/Public-Vinyl-Radio/groovenet/issues/1528)) ([29411c6](https://github.com/Public-Vinyl-Radio/groovenet/commit/29411c640607e6a370e5df0a7dfae1abde60d4f8))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.17.0 to 1.18.0

## [4.6.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v4.5.0...groovenet-client-v4.6.0) (2026-12-15)


### Features

* **fingerprint:** run the set worker on demand instead of always-on ([#1486](https://github.com/Public-Vinyl-Radio/groovenet/issues/1486)) ([7f4d720](https://github.com/Public-Vinyl-Radio/groovenet/commit/7f4d72079a04d0b8925791e31f52ef1288084cd1))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.16.0 to 1.17.0

## [4.5.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v4.4.0...groovenet-client-v4.5.0) (2026-12-11)


### Features

* **albums:** add to and remove from the Discogs wantlist from Groovenet ([#1417](https://github.com/Public-Vinyl-Radio/groovenet/issues/1417)) ([010cd83](https://github.com/Public-Vinyl-Radio/groovenet/commit/010cd832c0daac68b762286fff20a1c61be5b2c0))
* **albums:** opt-in Bandcamp lookup for wanted albums ([#1414](https://github.com/Public-Vinyl-Radio/groovenet/issues/1414)) ([6159d58](https://github.com/Public-Vinyl-Radio/groovenet/commit/6159d585641ac04e58a2a9ea5ec9e04f8b19df73))
* **explore:** Bandcamp discography tool for digs ([#1449](https://github.com/Public-Vinyl-Radio/groovenet/issues/1449)) ([9295a23](https://github.com/Public-Vinyl-Radio/groovenet/commit/9295a23ede629c98bcd3360775f99298a5083e26))
* **explore:** Discogs discographies, labels, style search and masters with library status ([#1439](https://github.com/Public-Vinyl-Radio/groovenet/issues/1439)) ([cb3d62a](https://github.com/Public-Vinyl-Radio/groovenet/commit/cb3d62ae62e6df8bd545790817e735d0f605c339))
* **explore:** exploration log and taste signals ([#1447](https://github.com/Public-Vinyl-Radio/groovenet/issues/1447)) ([d9165a0](https://github.com/Public-Vinyl-Radio/groovenet/commit/d9165a08a257d039aee0900d70b9047137fec0b5))
* **explore:** Explore tab on genre pages, ranked by your taste ([#1451](https://github.com/Public-Vinyl-Radio/groovenet/issues/1451)) ([96f05dd](https://github.com/Public-Vinyl-Radio/groovenet/commit/96f05dd2053bdff611e8ea741f8b19d6c5eb2b71))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.15.0 to 1.16.0

## [4.4.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v4.3.0...groovenet-client-v4.4.0) (2026-12-06)


### Features

* **albums:** apply ownership to shelf workflows and suggestions ([#1389](https://github.com/Public-Vinyl-Radio/groovenet/issues/1389)) ([f398a47](https://github.com/Public-Vinyl-Radio/groovenet/commit/f398a47e0815d1e829ca4b4416acc1838a78622e))
* **albums:** Discogs marketplace prices and represses for wanted albums ([#1398](https://github.com/Public-Vinyl-Radio/groovenet/issues/1398)) ([6bcfd7a](https://github.com/Public-Vinyl-Radio/groovenet/commit/6bcfd7aaa198f0b949a1f7eb8367f6dc6c5d403f))
* **albums:** local-model fact extraction with cited sources, opt-in ([#1379](https://github.com/Public-Vinyl-Radio/groovenet/issues/1379)) ([ceaa0f8](https://github.com/Public-Vinyl-Radio/groovenet/commit/ceaa0f8802ea670f602fb850d4b8d55ba7391e48))
* **albums:** ownership status and Discogs wantlist import ([#1388](https://github.com/Public-Vinyl-Radio/groovenet/issues/1388)) ([7e0778f](https://github.com/Public-Vinyl-Radio/groovenet/commit/7e0778f35f812321ecb7b8c8937a68117b0e8285))
* **albums:** promote a wanted album when you buy a different pressing ([#1413](https://github.com/Public-Vinyl-Radio/groovenet/issues/1413)) ([d07cc7e](https://github.com/Public-Vinyl-Radio/groovenet/commit/d07cc7edf3d23bbe41a71b9e00c28f418ce37c04))
* **albums:** show and sort by the original year from Discogs masters ([#1354](https://github.com/Public-Vinyl-Radio/groovenet/issues/1354)) ([a998d0b](https://github.com/Public-Vinyl-Radio/groovenet/commit/a998d0bca42dbeb40dcb4e30e8e70bb935e90bb7))
* **artists:** artist image and bio from Discogs, with manual edits ([#1355](https://github.com/Public-Vinyl-Radio/groovenet/issues/1355)) ([074fddf](https://github.com/Public-Vinyl-Radio/groovenet/commit/074fddf253d9e19ff9ca9403211895fcbf073e76))
* **chores:** swap a record out of a stack and log past care with an estimated date ([#1378](https://github.com/Public-Vinyl-Radio/groovenet/issues/1378)) ([6a74bbd](https://github.com/Public-Vinyl-Radio/groovenet/commit/6a74bbd963bec5e01a312e46c781a3ff7ffb1ac7))
* **library:** album context from Wikipedia and Wikidata, opt-in ([#1377](https://github.com/Public-Vinyl-Radio/groovenet/issues/1377)) ([0ef4793](https://github.com/Public-Vinyl-Radio/groovenet/commit/0ef47936dfbfe27b645db682d2fef2a8c0239007))
* **library:** artist context from Wikipedia, Wikidata and Commons, opt-in ([#1372](https://github.com/Public-Vinyl-Radio/groovenet/issues/1372)) ([a2abcd1](https://github.com/Public-Vinyl-Radio/groovenet/commit/a2abcd1cf0fc548ccb92913b4e573babb319da2e))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.14.0 to 1.15.0

## [4.3.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v4.2.0...groovenet-client-v4.3.0) (2026-11-28)


### Features

* **albums:** "About this record" from saved Discogs data ([#1337](https://github.com/Public-Vinyl-Radio/groovenet/issues/1337)) ([912446f](https://github.com/Public-Vinyl-Radio/groovenet/commit/912446f1e2fe1431dbb299ae4da249f5bc7dfd93))
* **backup:** keep lossless out of the remote, add an optional local backup disk ([#1320](https://github.com/Public-Vinyl-Radio/groovenet/issues/1320)) ([4c5f38d](https://github.com/Public-Vinyl-Radio/groovenet/commit/4c5f38d98a9bbeace20517770d7d6a8935fe8d89))
* **cli:** single-match queue add, replace help, friend and audio filters on search ([#1328](https://github.com/Public-Vinyl-Radio/groovenet/issues/1328)) ([9e51fba](https://github.com/Public-Vinyl-Radio/groovenet/commit/9e51fba4b5e49486007ca6e785f202d2f2e34c00))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.13.0 to 1.14.0

## [4.2.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v4.1.0...groovenet-client-v4.2.0) (2026-11-26)


### Features

* **audio:** keep the AAC file alongside the lossless FLAC ([#1312](https://github.com/Public-Vinyl-Radio/groovenet/issues/1312)) ([fe7463e](https://github.com/Public-Vinyl-Radio/groovenet/commit/fe7463e427a2747262e86073921af6b61643ba32))
* **playlists:** playlist owners and private playlists ([#1313](https://github.com/Public-Vinyl-Radio/groovenet/issues/1313)) ([18d5ac6](https://github.com/Public-Vinyl-Radio/groovenet/commit/18d5ac6e83851efd99955528b4ddf68569be9051))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.12.0 to 1.13.0

## [4.1.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v4.0.0...groovenet-client-v4.1.0) (2026-11-26)


### Features

* **auth:** household profiles with a profile picker and API tokens ([#1286](https://github.com/Public-Vinyl-Radio/groovenet/issues/1286)) ([2f3f674](https://github.com/Public-Vinyl-Radio/groovenet/commit/2f3f674f7be954473227d4074fb7cd9f6cc93417))
* **ratings:** per-profile star ratings ([#1303](https://github.com/Public-Vinyl-Radio/groovenet/issues/1303)) ([5ddc3f5](https://github.com/Public-Vinyl-Radio/groovenet/commit/5ddc3f50740cc53221a7eca0c6d8b65ce1b95e38))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.11.0 to 1.12.0

## [4.0.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.14.1...groovenet-client-v4.0.0) (2026-11-25)


### ⚠ BREAKING CHANGES

* **client:** trust a custom CA with ca_cert instead of disabling TLS verification ([#1287](https://github.com/Public-Vinyl-Radio/groovenet/issues/1287))

### Features

* **client:** trust a custom CA with ca_cert instead of disabling TLS verification ([#1287](https://github.com/Public-Vinyl-Radio/groovenet/issues/1287)) ([660adab](https://github.com/Public-Vinyl-Radio/groovenet/commit/660adabdbcc239ed6f9370d2ecd485fba7ca5486))


### Bug Fixes

* **player:** explain a lost speaker, say when it's back, and reclaim it on play ([#1277](https://github.com/Public-Vinyl-Radio/groovenet/issues/1277)) ([7996797](https://github.com/Public-Vinyl-Radio/groovenet/commit/799679767cdd544901a4fff796fe7615168990fd))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.10.1 to 1.11.0

## [3.14.1](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.14.0...groovenet-client-v3.14.1) (2026-11-22)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.10.0 to 1.10.1

## [3.14.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.13.0...groovenet-client-v3.14.0) (2026-11-19)


### Features

* **ga-service:** order playlists by the active ranking profile ([#1207](https://github.com/Public-Vinyl-Radio/groovenet/issues/1207)) ([32e2e3a](https://github.com/Public-Vinyl-Radio/groovenet/commit/32e2e3af4c46bc82d674001bf495242864c1c872))
* **ranking:** export, import and share ranking profiles ([#1208](https://github.com/Public-Vinyl-Radio/groovenet/issues/1208)) ([2e71761](https://github.com/Public-Vinyl-Radio/groovenet/commit/2e71761d05f53a626cb884d51a8d9d1d95aef28d))
* **ranking:** normalise similarity signals within the candidate pool ([#1221](https://github.com/Public-Vinyl-Radio/groovenet/issues/1221)) ([ec2e50a](https://github.com/Public-Vinyl-Radio/groovenet/commit/ec2e50a91906e6a1f5545b0a20b7bd082f0338bf))
* **ranking:** one ranker contract with per-signal score breakdown ([#1198](https://github.com/Public-Vinyl-Radio/groovenet/issues/1198)) ([ac5132a](https://github.com/Public-Vinyl-Radio/groovenet/commit/ac5132a6e6cf683ccf245e2f3e59b6a5af480518))
* **ranking:** ranking profiles with Beatmatcher and Selector presets ([#1199](https://github.com/Public-Vinyl-Radio/groovenet/issues/1199)) ([81b68f5](https://github.com/Public-Vinyl-Radio/groovenet/commit/81b68f541f40fa0e6b82ce8897ccbdd0749a098b))
* **tracks:** show file genre and an owner-only lyrics panel ([#1176](https://github.com/Public-Vinyl-Radio/groovenet/issues/1176)) ([b305cd6](https://github.com/Public-Vinyl-Radio/groovenet/commit/b305cd6addc2e8028416ce6f2d882a43183cff3a))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.9.0 to 1.10.0

## [3.13.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.12.0...groovenet-client-v3.13.0) (2026-11-11)


### Features

* **cli:** guided split in artists review ([#1159](https://github.com/Public-Vinyl-Radio/groovenet/issues/1159)) ([a03ed77](https://github.com/Public-Vinyl-Radio/groovenet/commit/a03ed77ca65215b82447f60d0c60ed2f49f922f7))
* **tracks:** backfill and store ISRC for tracks with an Apple Music link ([#1166](https://github.com/Public-Vinyl-Radio/groovenet/issues/1166)) ([43e83ec](https://github.com/Public-Vinyl-Radio/groovenet/commit/43e83ec22e1a7e9df9ee4385d5b7c3aea51fadec))
* **tracks:** import composer, genre and lyrics from embedded tags ([#1164](https://github.com/Public-Vinyl-Radio/groovenet/issues/1164)) ([0b6d57c](https://github.com/Public-Vinyl-Radio/groovenet/commit/0b6d57c982026d39276913d3c3594395f5a1f956))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.8.0 to 1.9.0

## [3.12.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.11.0...groovenet-client-v3.12.0) (2026-11-09)


### Features

* **artists:** artists in the API, client, CLI and MCP ([#1071](https://github.com/Public-Vinyl-Radio/groovenet/issues/1071)) ([3464d5c](https://github.com/Public-Vinyl-Radio/groovenet/commit/3464d5cfc0f39b1f4128bc06f3c59d2a0ea754f5))
* **artists:** reconcile and backfill existing albums and tracks ([#1067](https://github.com/Public-Vinyl-Radio/groovenet/issues/1067)) ([8290241](https://github.com/Public-Vinyl-Radio/groovenet/commit/8290241e27abb5833f8c97e083b6d0a51b52425f))
* **artists:** review, merge and split artists from the CLI ([#1069](https://github.com/Public-Vinyl-Radio/groovenet/issues/1069)) ([08a30bc](https://github.com/Public-Vinyl-Radio/groovenet/commit/08a30bc63abba387b3ca37ddfad44aba56422b43))
* **system:** orphan scan for audio files without tracks and tracks with missing files ([#1055](https://github.com/Public-Vinyl-Radio/groovenet/issues/1055)) ([440321e](https://github.com/Public-Vinyl-Radio/groovenet/commit/440321e3a5586ac93661f34c14f4f58903ade6da))
* **system:** Storage section with file totals, breakdown by source and codec, and free space ([#1060](https://github.com/Public-Vinyl-Radio/groovenet/issues/1060)) ([2a4a0ae](https://github.com/Public-Vinyl-Radio/groovenet/commit/2a4a0ae6c6924e1a89695bcd3cc21d5f0a10d20b))
* **tracks:** backfill audio file metadata and source for existing files ([#1058](https://github.com/Public-Vinyl-Radio/groovenet/issues/1058)) ([f4f2ecf](https://github.com/Public-Vinyl-Radio/groovenet/commit/f4f2ecf88214174caec2436c6deaa2fb733ca63b))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.7.0 to 1.8.0

## [3.11.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.10.0...groovenet-client-v3.11.0) (2026-11-05)


### Features

* **appearance:** Appearance section and rounded corners option ([#977](https://github.com/Public-Vinyl-Radio/groovenet/issues/977)) ([3041375](https://github.com/Public-Vinyl-Radio/groovenet/commit/30413755076601b6b6bb3bfcfb984e8166278c72))
* **player:** read the Now Playing target from the CLI config ([#1005](https://github.com/Public-Vinyl-Radio/groovenet/issues/1005)) ([d529884](https://github.com/Public-Vinyl-Radio/groovenet/commit/d5298841225a9de28321adf39811e1788502e707))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.6.0 to 1.7.0

## [3.10.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.9.0...groovenet-client-v3.10.0) (2026-11-03)


### Features

* **record-care:** care stacks, batch logging, source and undo ([#947](https://github.com/Public-Vinyl-Radio/groovenet/issues/947)) ([f758153](https://github.com/Public-Vinyl-Radio/groovenet/commit/f7581536fc6afc856dc58c86a384564a50d8dea1))
* **record-care:** chores queue and cleaning progress API ([#949](https://github.com/Public-Vinyl-Radio/groovenet/issues/949)) ([2b88b05](https://github.com/Public-Vinyl-Radio/groovenet/commit/2b88b052e4ba6ee82118b10a0c5f1ef3f1b1a979))


### Bug Fixes

* **player:** re-adopt Groovenet's own OwnTone sessions after a restart or lost output ([#927](https://github.com/Public-Vinyl-Radio/groovenet/issues/927)) ([4db958b](https://github.com/Public-Vinyl-Radio/groovenet/commit/4db958bb9cf0a70d223f4ccfcaff0fdeab084d48))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.5.0 to 1.6.0

## [3.9.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.8.1...groovenet-client-v3.9.0) (2026-10-31)


### Features

* **api:** home summary endpoint ([#886](https://github.com/Public-Vinyl-Radio/groovenet/issues/886)) ([9db0b84](https://github.com/Public-Vinyl-Radio/groovenet/commit/9db0b84143463be75640c7ef850fdcac7b1a3d27))
* **spins:** medium filter and cursor paging on the spin list API ([#872](https://github.com/Public-Vinyl-Radio/groovenet/issues/872)) ([c108156](https://github.com/Public-Vinyl-Radio/groovenet/commit/c108156cfcc5dc0e46cc8157c34f84da25a89289))
* **spins:** monthly recap endpoint ([#873](https://github.com/Public-Vinyl-Radio/groovenet/issues/873)) ([3a3c2ef](https://github.com/Public-Vinyl-Radio/groovenet/commit/3a3c2ef35bc88c40b841eb6146cb63e382156361))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.4.1 to 1.5.0

## [3.8.1](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.8.0...groovenet-client-v3.8.1) (2026-10-30)


### Bug Fixes

* **dev:** single TypeScript version and a clean bootstrap ([#857](https://github.com/Public-Vinyl-Radio/groovenet/issues/857)) ([4d2f63f](https://github.com/Public-Vinyl-Radio/groovenet/commit/4d2f63f5715b57b19f5e0250ea832196586ed917))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.4.0 to 1.4.1

## [3.8.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.7.0...groovenet-client-v3.8.0) (2026-10-29)


### Features

* **cli:** show album art in the player TUI ([#851](https://github.com/Public-Vinyl-Radio/groovenet/issues/851)) ([85aa553](https://github.com/Public-Vinyl-Radio/groovenet/commit/85aa5532ad16d8e0cbc28652ff53fdef122790ca))

## [3.7.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.6.0...groovenet-client-v3.7.0) (2026-10-28)


### Features

* **cli:** configurable keymap for the player TUI ([#835](https://github.com/Public-Vinyl-Radio/groovenet/issues/835)) ([972a865](https://github.com/Public-Vinyl-Radio/groovenet/commit/972a865b15cceef85bcf547a6ad9fd1e63498f08))
* **player:** add atomic session joins and all-player events ([#836](https://github.com/Public-Vinyl-Radio/groovenet/issues/836)) ([156f0eb](https://github.com/Public-Vinyl-Radio/groovenet/commit/156f0eb5ab542145f0a90c40a9565d22e1d70771))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.3.0 to 1.4.0

## [3.6.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.5.0...groovenet-client-v3.6.0) (2026-10-26)


### Features

* **player:** allow commands without expected revision ([#810](https://github.com/Public-Vinyl-Radio/groovenet/issues/810)) ([f2fe8ef](https://github.com/Public-Vinyl-Radio/groovenet/commit/f2fe8ef5b59a0b27b08d5969b4d67c2a35126679))
* **player:** atomic queue replacement and HA sender recognition ([#807](https://github.com/Public-Vinyl-Radio/groovenet/issues/807)) ([2e20762](https://github.com/Public-Vinyl-Radio/groovenet/commit/2e20762575314edccc73adb0a93182b0d901c00b))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.2.0 to 1.3.0

## [3.5.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.4.0...groovenet-client-v3.5.0) (2026-10-25)


### Features

* **cli:** control persistent named server players ([#726](https://github.com/Public-Vinyl-Radio/groovenet/issues/726)) ([657c93f](https://github.com/Public-Vinyl-Radio/groovenet/commit/657c93fca77eb8079e50c123e46389258731aea3))
* **player:** add opt-in OwnTone backend with explicit EOF events ([#701](https://github.com/Public-Vinyl-Radio/groovenet/issues/701)) ([12b6b0a](https://github.com/Public-Vinyl-Radio/groovenet/commit/12b6b0a31016e7c9b67a7d559e9dcd9e6267934a))
* **player:** persist named server players and independent queues ([#725](https://github.com/Public-Vinyl-Radio/groovenet/issues/725)) ([9f82664](https://github.com/Public-Vinyl-Radio/groovenet/commit/9f82664b2450a71747427593007906facabf9949))
* **settings:** appearance — palette and light/dark/system picker ([#677](https://github.com/Public-Vinyl-Radio/groovenet/issues/677)) ([3c43663](https://github.com/Public-Vinyl-Radio/groovenet/commit/3c436631b761ed362d5eabfa94ca283b8b3eb0fd))
* **settings:** choose display, body and label fonts ([#686](https://github.com/Public-Vinyl-Radio/groovenet/issues/686)) ([c3ac994](https://github.com/Public-Vinyl-Radio/groovenet/commit/c3ac99409b6e042ab3fa07b22d92d9b850d32255))
* **settings:** custom colour palette with contrast checks ([#696](https://github.com/Public-Vinyl-Radio/groovenet/issues/696)) ([ad232ba](https://github.com/Public-Vinyl-Radio/groovenet/commit/ad232bac162881250e815d21f1457af22ab667b2))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.1.0 to 1.2.0

## [3.4.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.3.0...groovenet-client-v3.4.0) (2026-10-23)


### Features

* **player:** hide the cover-art window by default, add player_artwork option ([#648](https://github.com/Public-Vinyl-Radio/groovenet/issues/648)) ([acb2a4c](https://github.com/Public-Vinyl-Radio/groovenet/commit/acb2a4c7312c437809b3b67d8c83651cf39a0dfe))
* **player:** log plays from track-change events ([#658](https://github.com/Public-Vinyl-Radio/groovenet/issues/658)) ([df14f14](https://github.com/Public-Vinyl-Radio/groovenet/commit/df14f1422d0884f7a176304583adcb0064a9f572))


### Bug Fixes

* **mcp:** document and validate generate_ai_playlist payload ([#638](https://github.com/Public-Vinyl-Radio/groovenet/issues/638)) ([bea4942](https://github.com/Public-Vinyl-Radio/groovenet/commit/bea4942e5ad2caefca0f6d5635fbc966d66a1069))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.0.1 to 1.1.0

## [3.3.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.2.1...groovenet-client-v3.3.0) (2026-10-21)


### Features

* **cli:** add local player daemon and TUI ([#628](https://github.com/Public-Vinyl-Radio/groovenet/issues/628)) ([2adaaa2](https://github.com/Public-Vinyl-Radio/groovenet/commit/2adaaa28c0ee6493be255f8068a2cef42251db7d))


### Bug Fixes

* **mcp:** send track objects when creating a playlist ([#629](https://github.com/Public-Vinyl-Radio/groovenet/issues/629)) ([ae4003f](https://github.com/Public-Vinyl-Radio/groovenet/commit/ae4003f40144c216a125cd1010f519efdea91f19))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from 1.0.0 to 1.0.1

## [3.2.1](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.2.0...groovenet-client-v3.2.1) (2026-10-18)


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @groovenet/contracts bumped from * to 1.0.0

## [3.2.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.1.1...groovenet-client-v3.2.0) (2026-10-17)


### Features

* **albums:** add ability to delete an album ([#542](https://github.com/Public-Vinyl-Radio/groovenet/issues/542)) ([414c9b6](https://github.com/Public-Vinyl-Radio/groovenet/commit/414c9b6f04ec30c4ab0579cfbc821779ba2e4a33))
* **albums:** preserve taxonomy overrides through Discogs sync ([#516](https://github.com/Public-Vinyl-Radio/groovenet/issues/516)) ([5da280a](https://github.com/Public-Vinyl-Radio/groovenet/commit/5da280affa665e8293ee8feb0f25928a4be0c39d))
* **cli,mcp:** expose similar genres with scores and signals ([#543](https://github.com/Public-Vinyl-Radio/groovenet/issues/543)) ([63a27b7](https://github.com/Public-Vinyl-Radio/groovenet/commit/63a27b7c967c8b6de7d0d0a7da45edec5f9fc271))


### Bug Fixes

* **essentia:** surface key confidence and profile disagreement ([#527](https://github.com/Public-Vinyl-Radio/groovenet/issues/527)) ([a41e9dd](https://github.com/Public-Vinyl-Radio/groovenet/commit/a41e9dd2cc4ad6e6bc105c3d52c4bd1a4fab496c))

## [3.1.1](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.1.0...groovenet-client-v3.1.1) (2026-10-10)


### Bug Fixes

* **genres:** accept nullable album metadata ([#479](https://github.com/Public-Vinyl-Radio/groovenet/issues/479)) ([86c9a3b](https://github.com/Public-Vinyl-Radio/groovenet/commit/86c9a3b468cf01dd0060083d28fc2441e87465db))

## [3.1.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v3.0.0...groovenet-client-v3.1.0) (2026-10-06)


### Features

* **cli:** groovenet genres review for fast reconciliation decisions ([#442](https://github.com/Public-Vinyl-Radio/groovenet/issues/442)) ([4c2205b](https://github.com/Public-Vinyl-Radio/groovenet/commit/4c2205b1d5ff5eb34281d470299912c5777d1760))
* **embeddings:** add a context embedding for natural-language retrieval ([#411](https://github.com/Public-Vinyl-Radio/groovenet/issues/411)) ([805820b](https://github.com/Public-Vinyl-Radio/groovenet/commit/805820b4aa6b91cf4717e05727dcbe2ee248b4bd))
* **genres:** add canonical taxonomy and admin API ([#414](https://github.com/Public-Vinyl-Radio/groovenet/issues/414)) ([2a72ae6](https://github.com/Public-Vinyl-Radio/groovenet/commit/2a72ae6f9a3f1fa7ff75b0d31b55d6a26d5bde43))
* **genres:** clickable genre badges ([#376](https://github.com/Public-Vinyl-Radio/groovenet/issues/376)) ([#453](https://github.com/Public-Vinyl-Radio/groovenet/issues/453)) ([fc4c2c2](https://github.com/Public-Vinyl-Radio/groovenet/commit/fc4c2c2e557ecf87842f6859a9c6e4fc6e759fd2))
* **genres:** reconcile local_tags onto the taxonomy via reviewed proposals ([#438](https://github.com/Public-Vinyl-Radio/groovenet/issues/438)) ([a8e658f](https://github.com/Public-Vinyl-Radio/groovenet/commit/a8e658f356b780bb4514c46301d3de849e7eff33))
* **genres:** scope local_tags reconciliation to one friend ([#439](https://github.com/Public-Vinyl-Radio/groovenet/issues/439)) ([dd19ee6](https://github.com/Public-Vinyl-Radio/groovenet/commit/dd19ee6627e3472cc74d29ea11a4e6d9c440078b))
* **genres:** store track genres as taxonomy links, with descriptors ([#431](https://github.com/Public-Vinyl-Radio/groovenet/issues/431)) ([1454744](https://github.com/Public-Vinyl-Radio/groovenet/commit/14547442fbbe130d7b757efdcb15fdeb1555cefb))
* **search:** filter tracks and albums by genre, including subgenres ([#375](https://github.com/Public-Vinyl-Radio/groovenet/issues/375)) ([#444](https://github.com/Public-Vinyl-Radio/groovenet/issues/444)) ([1f18c6f](https://github.com/Public-Vinyl-Radio/groovenet/commit/1f18c6f926627374fe89b555be3f6b1ddec7fc51))
* **search:** natural-language track search over context embeddings ([#413](https://github.com/Public-Vinyl-Radio/groovenet/issues/413)) ([11eaa54](https://github.com/Public-Vinyl-Radio/groovenet/commit/11eaa54d5f5110ee4ccbfcbeef391e222d06fa31))


### Bug Fixes

* **genres:** fewer new-genre proposals, and skip empty array local_tags ([#441](https://github.com/Public-Vinyl-Radio/groovenet/issues/441)) ([3d8db71](https://github.com/Public-Vinyl-Radio/groovenet/commit/3d8db7187713cb7f908c06c8ea65db45f6613bb6))
* **search:** apply BPM, key and rating filters in every search mode ([#422](https://github.com/Public-Vinyl-Radio/groovenet/issues/422)) ([96a05e3](https://github.com/Public-Vinyl-Radio/groovenet/commit/96a05e3db201d0a12c839d71eb6a28d11b49f86e))

## [3.0.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v2.7.0...groovenet-client-v3.0.0) (2026-10-04)


### ⚠ BREAKING CHANGES

* **embeddings:** remove the legacy tracks.embedding prompt embedding ([#402](https://github.com/Public-Vinyl-Radio/groovenet/issues/402))

### Features

* **embeddings:** backfill API, CLI and status ([#392](https://github.com/Public-Vinyl-Radio/groovenet/issues/392)) ([a7ff8f9](https://github.com/Public-Vinyl-Radio/groovenet/commit/a7ff8f9094f51b3677d1c57f0128830cded0c7be))
* **embeddings:** remove the legacy tracks.embedding prompt embedding ([#402](https://github.com/Public-Vinyl-Radio/groovenet/issues/402)) ([079dc1b](https://github.com/Public-Vinyl-Radio/groovenet/commit/079dc1bf6973e1be7a65301689e461533327d868))
* **spins:** log a playlist as spins ([#395](https://github.com/Public-Vinyl-Radio/groovenet/issues/395)) ([db091a1](https://github.com/Public-Vinyl-Radio/groovenet/commit/db091a184ffa4e453926a4753db1c44dd7f1e3bd))

## [2.7.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v2.6.0...groovenet-client-v2.7.0) (2026-10-02)


### Features

* **records:** record care UI — log care, copies on album detail, chores view ([#367](https://github.com/Public-Vinyl-Radio/groovenet/issues/367)) ([0909d8f](https://github.com/Public-Vinyl-Radio/groovenet/commit/0909d8fc8a13848caf4297b98b7cdc805242ca8d))
* **records:** track physical copies and care actions ([#358](https://github.com/Public-Vinyl-Radio/groovenet/issues/358)) ([52f32fc](https://github.com/Public-Vinyl-Radio/groovenet/commit/52f32fcdd409c8a30c54392a1befb2df201af1a4))

## [2.6.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v2.5.0...groovenet-client-v2.6.0) (2026-09-30)


### Features

* **analytics:** instrument spins, sets, recommendations and sync; IDs-only events ([#347](https://github.com/Public-Vinyl-Radio/groovenet/issues/347)) ([66ae6ca](https://github.com/Public-Vinyl-Radio/groovenet/commit/66ae6ca9a99cd774bb4c74efec7f59d6f3d6a22d))

## [2.5.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v2.4.0...groovenet-client-v2.5.0) (2026-09-28)


### Features

* **spins:** edit spins and move delete into an actions menu ([#341](https://github.com/Public-Vinyl-Radio/groovenet/issues/341)) ([8a1057d](https://github.com/Public-Vinyl-Radio/groovenet/commit/8a1057d29f256ba73cc6ec0b5e257830c68b486f))
* **spins:** show what was played on recent spin cards ([#340](https://github.com/Public-Vinyl-Radio/groovenet/issues/340)) ([abb90de](https://github.com/Public-Vinyl-Radio/groovenet/commit/abb90de1b1f36c79946b28d0318a5a7016756775))

## [2.4.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v2.3.0...groovenet-client-v2.4.0) (2026-09-26)


### Features

* **cli:** derive a set's tracklist with groovenet sets ([#321](https://github.com/Public-Vinyl-Radio/groovenet/issues/321)) ([976db63](https://github.com/Public-Vinyl-Radio/groovenet/commit/976db63c4dfe91d62995f3fc3342842b9186ef4a))
* **cli:** review a set's differences and correct the playlist ([#326](https://github.com/Public-Vinyl-Radio/groovenet/issues/326)) ([61a0ca5](https://github.com/Public-Vinyl-Radio/groovenet/commit/61a0ca5cfb6d8ee07ae79fe6c4e52ee3056c485c))
* **obs:** structured logging and counters for the audio ingest pipeline ([#329](https://github.com/Public-Vinyl-Radio/groovenet/issues/329)) ([689ec77](https://github.com/Public-Vinyl-Radio/groovenet/commit/689ec77bbd726a86cf4e1cd90d533fe2c837b62f))


### Bug Fixes

* **vinyl:** fewer false plays, and spins from buffered audio ([#328](https://github.com/Public-Vinyl-Radio/groovenet/issues/328)) ([52eeb1d](https://github.com/Public-Vinyl-Radio/groovenet/commit/52eeb1d6d6fbfe1f12ae29f4b69c5856281be0b7))

## [2.3.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v2.2.0...groovenet-client-v2.3.0) (2026-09-22)


### Features

* **fingerprints:** index new audio automatically instead of by hand ([#305](https://github.com/Public-Vinyl-Radio/groovenet/issues/305)) ([299e42b](https://github.com/Public-Vinyl-Radio/groovenet/commit/299e42b561e169e827a1061e358bf11b3de64da6))


### Bug Fixes

* **ingest:** make the audio-ingest volume writable by the app ([#301](https://github.com/Public-Vinyl-Radio/groovenet/issues/301)) ([6ee2225](https://github.com/Public-Vinyl-Radio/groovenet/commit/6ee2225fb6699738558b4406a01c2ab2994c2739))
* **spins:** wire play aggregation into a trigger and a scheduler ([#308](https://github.com/Public-Vinyl-Radio/groovenet/issues/308)) ([d18bda6](https://github.com/Public-Vinyl-Radio/groovenet/commit/d18bda605fc0d56d5da4403ff0b273d7f9b26ccc))

## [2.2.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v2.1.0...groovenet-client-v2.2.0) (2026-09-21)


### Features

* **obs:** read APIs and CLI for the vinyl ingest pipeline ([#300](https://github.com/Public-Vinyl-Radio/groovenet/issues/300)) ([7dc74cc](https://github.com/Public-Vinyl-Radio/groovenet/commit/7dc74cc8360cc341f604c0008b861d77ca1be846))

## [2.1.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v2.0.0...groovenet-client-v2.1.0) (2026-09-21)


### Features

* **cli:** groovenet fingerprint-library reference indexing command ([#288](https://github.com/Public-Vinyl-Radio/groovenet/issues/288)) ([a16cf63](https://github.com/Public-Vinyl-Radio/groovenet/commit/a16cf6351f8c70c4d37c47ff22dc62173133168d))

## [2.0.0](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v1.0.3...groovenet-client-v2.0.0) (2026-09-20)


### ⚠ BREAKING CHANGES

* **cli:** remove the playback commands that never worked ([#261](https://github.com/Public-Vinyl-Radio/groovenet/issues/261))

### Features

* **cli:** remove the playback commands that never worked ([#261](https://github.com/Public-Vinyl-Radio/groovenet/issues/261)) ([75e5770](https://github.com/Public-Vinyl-Radio/groovenet/commit/75e5770dedd2f7f456ffaa5be940231800ffb5c3))
* **playlists:** add set metadata and history ([#257](https://github.com/Public-Vinyl-Radio/groovenet/issues/257)) ([f0e822c](https://github.com/Public-Vinyl-Radio/groovenet/commit/f0e822cce8abfb2aeb876f3c9e3225e5f914475b))


### Bug Fixes

* **db:** keep the original error when a transaction rollback fails ([#243](https://github.com/Public-Vinyl-Radio/groovenet/issues/243)) ([58ad074](https://github.com/Public-Vinyl-Radio/groovenet/commit/58ad074c494e86f9ec5bed55cb00b3a0fa39526e))

## [1.0.3](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v1.0.2...groovenet-client-v1.0.3) (2026-09-13)


### Bug Fixes

* **client:** align track search with API ([#207](https://github.com/Public-Vinyl-Radio/groovenet/issues/207)) ([596d8c5](https://github.com/Public-Vinyl-Radio/groovenet/commit/596d8c5df7987559be50d2e5bbd2c8c8a3e5c5e7))

## [1.0.2](https://github.com/Public-Vinyl-Radio/groovenet/compare/groovenet-client-v1.0.1...groovenet-client-v1.0.2) (2026-09-12)


### Bug Fixes

* **albums:** sort recently added by Groovenet import time ([#196](https://github.com/Public-Vinyl-Radio/groovenet/issues/196)) ([d0bd652](https://github.com/Public-Vinyl-Radio/groovenet/commit/d0bd652e926b747d0ac8d8a3c3916f8a40e4055a))
* **build:** configure Node types for TypeScript 7 ([#194](https://github.com/Public-Vinyl-Radio/groovenet/issues/194)) ([79fd18f](https://github.com/Public-Vinyl-Radio/groovenet/commit/79fd18f89b61ae7474cc422c281e749f56c1c6fe))
