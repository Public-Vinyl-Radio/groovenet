import type { ServerPlayer } from "@groovenet/contracts";
import type { NowPlayingTokenRow } from "@/server/repositories/nowPlayingPushRepository";

export const ENTRY_A = "00000000-0000-4000-8000-00000000000a";
export const ENTRY_B = "00000000-0000-4000-8000-00000000000b";

type StateOverrides = Partial<ServerPlayer["state"]>;

export function player(state: StateOverrides = {}, over: Partial<ServerPlayer> = {}): ServerPlayer {
  return {
    id: "lounge",
    name: "Lounge",
    engine_id: "owntone",
    availability_policy: "ask",
    revision: 7,
    assigned_output: null,
    ...over,
    state: {
      queue: [
        { id: ENTRY_A, track_id: "t1", friend_id: 1, title: "First", artist: "A" },
        { id: ENTRY_B, track_id: "t2", friend_id: 1, title: "Second", artist: "B" },
      ],
      current_entry_id: ENTRY_A,
      status: "playing",
      position: 10,
      duration: 200,
      volume: 40,
      desired_output: null,
      checkpoint: false,
      error: null,
      ...state,
    },
  };
}

export function tokenRow(over: Partial<NowPlayingTokenRow> = {}): NowPlayingTokenRow {
  return {
    id: "row-1",
    api_token_id: "device-1",
    kind: "session",
    token: "aa".repeat(32),
    player_id: "lounge",
    session_id: "player-lounge",
    server_url: "https://groovenet.example.ts.net",
    environment: null,
    ...over,
  };
}
