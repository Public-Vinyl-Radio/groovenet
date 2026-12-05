import { create } from "zustand";

export interface EnrichmentQueueItem {
  trackId: string;
  friendId: number;
  /** The track's album; a queue that is one whole album opens album mode (#1390). */
  releaseId?: string | null;
}

/**
 * The release when the queue is several tracks of one album in one library,
 * which the wizard enriches on one screen (#1390); null for anything else.
 */
export function albumReleaseOf(queue: EnrichmentQueueItem[]): string | null {
  if (queue.length < 2) return null;
  const { releaseId, friendId } = queue[0];
  if (!releaseId) return null;
  return queue.every((item) => item.releaseId === releaseId && item.friendId === friendId)
    ? releaseId
    : null;
}

export interface EnrichmentTypes {
  llm: boolean;
  appleMusic: boolean;
  youtube: boolean;
  fetchAudio: boolean;
}

interface EnrichmentResult {
  saved?: boolean;
  skipped?: boolean;
  error?: string;
}

interface EnrichmentStore {
  queue: EnrichmentQueueItem[];
  enrichmentTypes: EnrichmentTypes;
  results: Record<string, EnrichmentResult>;
  setQueue: (queue: EnrichmentQueueItem[]) => void;
  setEnrichmentTypes: (types: Partial<EnrichmentTypes>) => void;
  markResult: (key: string, result: EnrichmentResult) => void;
  reset: () => void;
}

export const useEnrichmentStore = create<EnrichmentStore>((set) => ({
  queue: [],
  // AI metadata is opt-in (#380): it runs a web-search model call per track
  // (about $0.02), and #379 found its notes make search worse, not better.
  enrichmentTypes: { llm: false, appleMusic: true, youtube: true, fetchAudio: false },
  results: {},
  setQueue: (queue) => set({ queue, results: {} }),
  setEnrichmentTypes: (types) =>
    set((state) => ({ enrichmentTypes: { ...state.enrichmentTypes, ...types } })),
  markResult: (key, result) => set((state) => ({ results: { ...state.results, [key]: result } })),
  reset: () => set({ queue: [], results: {} }),
}));
