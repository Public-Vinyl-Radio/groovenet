import type {
  AlbumExtractedFacts,
  ExtractedFactUpdate,
  LocalModelSettings,
} from "@groovenet/contracts";
import {
  MODEL_OPTIONS,
  PROMPT_HASH,
  chatRequest,
  hasNoText,
  inputHash,
} from "@/lib/localModel/albumFactPrompt";
import { MalformedModelOutputError, checkFacts } from "@/lib/localModel/albumFactChecks";
import {
  albumExtractedFactsRepository,
  type AlbumFactCandidate,
} from "@/server/repositories/albumExtractedFactsRepository";
import {
  OllamaClient,
  ollamaModel,
  ollamaUnavailableReason,
  type OllamaModelInfo,
} from "./ollamaClient";

/**
 * Album facts from a local model (#1334): reading, the owner's edits, and the
 * extraction of one album. Models extract, they don't recall: the checks in
 * `albumFactChecks.ts` keep only facts whose passage is in the cited source and
 * that say something Discogs doesn't.
 */
export class AlbumFactsError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export const LOCAL_MODEL_OFF_MESSAGE =
  "Local-model extraction is off. Turn it on in Settings → Local model first.";

/** Options recorded with each result: the decoding options and `think: false`. */
export const RECORDED_OPTIONS = { ...MODEL_OPTIONS, think: false };

export type ExtractOutcome =
  | { kind: "unchanged" }
  | { kind: "no_input" }
  | { kind: "extracted"; facts: number; dropped: number; duration_ms: number }
  | { kind: "failed"; error: string; duration_ms: number };

type Repo = Pick<
  typeof albumExtractedFactsRepository,
  "isEnabled" | "setEnabled" | "keyFor" | "extraction" | "facts" | "update" | "save"
>;

/** Same inputs, model digest and prompt as a stored success (or empty result): nothing to do. */
export function isUnchanged(
  candidate: AlbumFactCandidate,
  info: Pick<OllamaModelInfo, "digest">,
): boolean {
  const p = candidate.previous;
  if (!p || p.input_hash !== inputHash(candidate.inputs)) return false;
  if (p.status === "no_input") return true;
  return (
    p.status === "extracted" && p.model_digest === info.digest && p.prompt_hash === PROMPT_HASH
  );
}

/** Extract one album and save the result. Ollama being unreachable throws; a bad reply is a stored failure. */
export async function extractAlbumFacts(
  candidate: AlbumFactCandidate,
  client: Pick<OllamaClient, "chat">,
  info: OllamaModelInfo,
  repo: Pick<Repo, "save"> = albumExtractedFactsRepository,
  force = false,
): Promise<ExtractOutcome> {
  const { inputs } = candidate;
  const hash = inputHash(inputs);
  if (hasNoText(inputs)) {
    if (candidate.previous?.status === "no_input" && candidate.previous.input_hash === hash)
      return { kind: "unchanged" };
    await repo.save(
      candidate.release_id,
      {
        status: "no_input",
        input_hash: hash,
        model: null,
        model_digest: null,
        prompt_hash: null,
        options: null,
        dropped: 0,
        duration_ms: null,
        error: null,
      },
      [],
    );
    return { kind: "no_input" };
  }
  if (!force && isUnchanged(candidate, info)) return { kind: "unchanged" };
  const recorded = {
    input_hash: hash,
    model: info.model,
    model_digest: info.digest,
    prompt_hash: PROMPT_HASH,
    options: RECORDED_OPTIONS,
  };
  const reply = await client.chat(chatRequest(info.model, inputs));
  try {
    const checked = checkFacts(reply.content, inputs);
    await repo.save(
      candidate.release_id,
      {
        ...recorded,
        status: "extracted",
        dropped: checked.dropped.length,
        duration_ms: reply.duration_ms,
        error: null,
      },
      checked.facts,
    );
    return {
      kind: "extracted",
      facts: checked.facts.length,
      dropped: checked.dropped.length,
      duration_ms: reply.duration_ms,
    };
  } catch (error) {
    if (!(error instanceof MalformedModelOutputError)) throw error;
    await repo.save(
      candidate.release_id,
      {
        ...recorded,
        status: "failed",
        dropped: 0,
        duration_ms: reply.duration_ms,
        error: error.message,
      },
      [],
    );
    return { kind: "failed", error: error.message, duration_ms: reply.duration_ms };
  }
}

export class AlbumExtractedFactsService {
  constructor(
    private repo: Repo = albumExtractedFactsRepository,
    private unavailable: () => Promise<string | null> = () => ollamaUnavailableReason(),
    private model: () => string = () => ollamaModel(),
  ) {}

  async settings(): Promise<LocalModelSettings> {
    const [enabled, reason] = await Promise.all([this.repo.isEnabled(), this.unavailable()]);
    return {
      enabled,
      model: this.model(),
      configured: reason === null,
      unavailable_reason: reason ?? (enabled ? null : "Off in Settings → Local model"),
    };
  }
  async setEnabled(enabled: boolean): Promise<LocalModelSettings> {
    await this.repo.setEnabled(enabled);
    return this.settings();
  }

  /** Stored facts, shown whether or not extraction is on now (like open-data context). */
  async read(releaseId: string, friendId: number): Promise<AlbumExtractedFacts> {
    const key = await this.repo.keyFor(releaseId, friendId);
    if (key === undefined) throw new AlbumFactsError("Album not found", 404);
    const settings = await this.settings();
    const base = {
      release_id: releaseId,
      friend_id: friendId,
      extraction_available: settings.enabled && settings.configured,
    };
    if (key === null) return { ...base, extraction: null, facts: [] };
    const [extraction, facts] = await Promise.all([
      this.repo.extraction(key),
      this.repo.facts(key),
    ]);
    return {
      ...base,
      extraction: extraction
        ? { ...extraction, extracted_at: new Date(extraction.extracted_at).toISOString() }
        : null,
      facts,
    };
  }

  async update(
    releaseId: string,
    friendId: number,
    factId: number,
    change: ExtractedFactUpdate,
  ): Promise<AlbumExtractedFacts> {
    const key = await this.repo.keyFor(releaseId, friendId);
    if (key === undefined || key === null) throw new AlbumFactsError("Album not found", 404);
    if (!(await this.repo.update(key, factId, change)))
      throw new AlbumFactsError("Fact not found", 404);
    return this.read(releaseId, friendId);
  }
}
export const albumExtractedFactsService = new AlbumExtractedFactsService();
