#!/usr/bin/env node
import { Command } from "commander";
import { createRequire } from "module";
import { addConfigCommands } from "../commands/config.js";
import { addTracksCommands } from "../commands/tracks.js";
import { addAlbumsCommands } from "../commands/albums.js";
import { addPlaylistsCommands } from "../commands/playlists.js";
import { addFriendsCommands } from "../commands/friends.js";
import { addFilesCommands } from "../commands/files.js";
import { addFingerprintLibraryCommand } from "../commands/fingerprintLibrary.js";
import { addEmbeddingsCommands } from "../commands/embeddings.js";
import { addSystemCommands } from "../commands/system.js";
import { addUsageCommand } from "../commands/usage.js";
import { addArtistsCommands } from "../commands/artists.js";
import { addOpenDataCommand } from "../commands/artistsContext.js";
import { addLocalModelCommand } from "../commands/albumsFacts.js";
import { addVinylCommands } from "../commands/vinyl.js";
import { addSpinsCommands } from "../commands/spins.js";
import { addNotifyCommands } from "../commands/notify.js";
import { addProvidersCommands } from "../commands/providers.js";
import { addSetsCommands } from "../commands/sets.js";
import { addRecordsCommands } from "../commands/records.js";
import { addGenresCommands } from "../commands/genres.js";
import { addNowPlayingCommands } from "../commands/nowPlaying.js";
import { addPlayerCommands } from "../commands/player.js";
import { addStatusCommand } from "../commands/status.js";
import { addProfilesCommands } from "../commands/profiles.js";
import { addDiscogsCommands } from "../commands/discogs.js";
import { addExploreCommands } from "../commands/explore.js";
import { addBandcampCommands } from "../commands/bandcamp.js";

const require = createRequire(import.meta.url);
const { version } = require("../../package.json") as { version: string };

const program = new Command();

program.name("groovenet").description("CLI for your Groovenet DJ collection").version(version);

addConfigCommands(program);
addTracksCommands(program);
addAlbumsCommands(program);
addPlaylistsCommands(program);
addFriendsCommands(program);
addFingerprintLibraryCommand(program);
addFilesCommands(program);
addEmbeddingsCommands(program);
addSystemCommands(program);
addUsageCommand(program);
addArtistsCommands(program);
addOpenDataCommand(program);
addLocalModelCommand(program);
addVinylCommands(program);
addSpinsCommands(program);
addNotifyCommands(program);
addProvidersCommands(program);
addSetsCommands(program);
addRecordsCommands(program);
addGenresCommands(program);
addPlayerCommands(program);
addNowPlayingCommands(program);
addStatusCommand(program);
addProfilesCommands(program);
addDiscogsCommands(program);
addExploreCommands(program);
addBandcampCommands(program);

program.parseAsync(process.argv).catch((err: unknown) => {
  process.stderr.write(`Fatal: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
