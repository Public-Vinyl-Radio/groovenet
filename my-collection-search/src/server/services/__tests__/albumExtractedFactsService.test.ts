import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/server/repositories/albumExtractedFactsRepository", () => ({
  albumExtractedFactsRepository: {},
}));
import abraxas from "@/lib/localModel/__tests__/fixtures/release_1065960.json";
import { PROMPT_HASH, inputHash, type AlbumFactInputs } from "@/lib/localModel/albumFactPrompt";
import type { AlbumFactCandidate } from "@/server/repositories/albumExtractedFactsRepository";
import {
  AlbumExtractedFactsService,
  AlbumFactsError,
  RECORDED_OPTIONS,
  extractAlbumFacts,
  isUnchanged,
} from "../albumExtractedFactsService";

const inputs = abraxas.inputs as AlbumFactInputs;
const info = {
  model: "qwen3.5:9b-q4_K_M",
  digest: abraxas.digest,
  quantization: null,
  parameter_size: null,
};
const candidate = (
  previous: AlbumFactCandidate["previous"] = null,
  i = inputs,
): AlbumFactCandidate => ({
  release_id: 1065960,
  inputs: i,
  previous,
});
const chat = vi.fn();
const save = vi.fn();
beforeEach(() => {
  chat.mockReset().mockResolvedValue({
    content: abraxas.content,
    duration_ms: 11792,
    prompt_tokens: 1,
    output_tokens: 1,
  });
  save.mockReset().mockResolvedValue(undefined);
});

describe("extractAlbumFacts (#1334)", () => {
  it("extracts and records model, digest, prompt hash, options and input hash", async () => {
    const outcome = await extractAlbumFacts(candidate(), { chat }, info, { save });
    expect(outcome).toEqual({ kind: "extracted", facts: 4, dropped: 1, duration_ms: 11792 });
    expect(chat).toHaveBeenCalledTimes(1);
    const [id, recorded, facts] = save.mock.calls[0];
    expect(id).toBe(1065960);
    expect(recorded).toEqual({
      status: "extracted",
      input_hash: abraxas.input_hash,
      model: info.model,
      model_digest: abraxas.digest,
      prompt_hash: PROMPT_HASH,
      options: RECORDED_OPTIONS,
      dropped: 1,
      duration_ms: 11792,
      error: null,
    });
    expect(facts).toHaveLength(4);
  });

  it("is a no-op for the same inputs, model and prompt, unless forced", async () => {
    const prev = {
      status: "extracted" as const,
      input_hash: abraxas.input_hash,
      model_digest: abraxas.digest,
      prompt_hash: PROMPT_HASH,
    };
    expect(await extractAlbumFacts(candidate(prev), { chat }, info, { save })).toEqual({
      kind: "unchanged",
    });
    expect(chat).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    await extractAlbumFacts(candidate(prev), { chat }, info, { save }, true);
    expect(chat).toHaveBeenCalledTimes(1);
  });

  it("runs again when the model, prompt or inputs changed, or the last run failed", () => {
    const prev = {
      status: "extracted" as const,
      input_hash: inputHash(inputs),
      model_digest: "d",
      prompt_hash: PROMPT_HASH,
    };
    expect(isUnchanged(candidate(prev), { digest: "d" })).toBe(true);
    expect(isUnchanged(candidate(prev), { digest: "other" })).toBe(false);
    expect(isUnchanged(candidate({ ...prev, prompt_hash: "old" }), { digest: "d" })).toBe(false);
    expect(isUnchanged(candidate({ ...prev, input_hash: "old" }), { digest: "d" })).toBe(false);
    expect(isUnchanged(candidate({ ...prev, status: "failed" }), { digest: "d" })).toBe(false);
    expect(isUnchanged(candidate(null), { digest: "d" })).toBe(false);
  });

  it("makes no call for an album without text, and stores the empty result once", async () => {
    const empty = { ...inputs, sources: [] };
    expect(await extractAlbumFacts(candidate(null, empty), { chat }, info, { save })).toEqual({
      kind: "no_input",
    });
    expect(chat).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledWith(
      1065960,
      expect.objectContaining({ status: "no_input", model: null }),
      [],
    );
    const prev = {
      status: "no_input" as const,
      input_hash: inputHash(empty),
      model_digest: null,
      prompt_hash: null,
    };
    expect(await extractAlbumFacts(candidate(prev, empty), { chat }, info, { save })).toEqual({
      kind: "unchanged",
    });
    expect(isUnchanged(candidate(prev, empty), info)).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("stores malformed JSON as a failure with no facts", async () => {
    chat.mockResolvedValue({
      content: '{"facts": [',
      duration_ms: 900,
      prompt_tokens: null,
      output_tokens: null,
    });
    expect(await extractAlbumFacts(candidate(), { chat }, info, { save })).toEqual({
      kind: "failed",
      error: "The model's reply is not JSON",
      duration_ms: 900,
    });
    expect(save).toHaveBeenCalledWith(
      1065960,
      expect.objectContaining({ status: "failed", error: "The model's reply is not JSON" }),
      [],
    );
  });

  it("lets other errors through", async () => {
    save.mockRejectedValue(new Error("db down"));
    await expect(extractAlbumFacts(candidate(), { chat }, info, { save })).rejects.toThrow(
      "db down",
    );
  });
});

describe("AlbumExtractedFactsService", () => {
  const repo = {
    isEnabled: vi.fn(),
    setEnabled: vi.fn(),
    keyFor: vi.fn(),
    extraction: vi.fn(),
    facts: vi.fn(),
    update: vi.fn(),
    save: vi.fn(),
  };
  const unavailable = vi.fn();
  const service = new AlbumExtractedFactsService(repo, unavailable, () => "qwen3.5:9b-q4_K_M");
  beforeEach(() => {
    Object.values(repo).forEach((f) => f.mockReset());
    repo.isEnabled.mockResolvedValue(true);
    unavailable.mockReset().mockResolvedValue(null);
  });

  it("reads OLLAMA_URL and OLLAMA_MODEL from the environment by default", async () => {
    vi.stubEnv("OLLAMA_URL", "");
    vi.stubEnv("OLLAMA_MODEL", "");
    const settings = await new AlbumExtractedFactsService(repo).settings();
    expect(settings).toMatchObject({ model: "qwen3.5:9b-q4_K_M", configured: false });
    expect(settings.unavailable_reason).toBe("OLLAMA_URL is not set");
    vi.unstubAllEnvs();
  });

  it("reports the setting and why extraction can't run", async () => {
    expect(await service.settings()).toEqual({
      enabled: true,
      model: "qwen3.5:9b-q4_K_M",
      configured: true,
      unavailable_reason: null,
    });
    repo.isEnabled.mockResolvedValue(false);
    expect((await service.settings()).unavailable_reason).toBe("Off in Settings → Local model");
    unavailable.mockResolvedValue("OLLAMA_URL is not set");
    expect(await service.settings()).toMatchObject({
      configured: false,
      unavailable_reason: "OLLAMA_URL is not set",
    });
    repo.setEnabled.mockResolvedValue(true);
    await service.setEnabled(true);
    expect(repo.setEnabled).toHaveBeenCalledWith(true);
  });

  it("reads stored facts, even with extraction unavailable", async () => {
    unavailable.mockResolvedValue("OLLAMA_URL is not set");
    repo.keyFor.mockResolvedValue(1065960);
    repo.extraction.mockResolvedValue({
      status: "extracted",
      extracted_at: new Date("2026-12-04T05:23:33Z"),
      input_hash: "h",
    });
    repo.facts.mockResolvedValue([{ id: 1 }]);
    expect(await service.read("1065960", 6)).toMatchObject({
      release_id: "1065960",
      friend_id: 6,
      extraction_available: false,
      extraction: { extracted_at: "2026-12-04T05:23:33.000Z" },
      facts: [{ id: 1 }],
    });
    repo.extraction.mockResolvedValue(null);
    expect((await service.read("1065960", 6)).extraction).toBeNull();
    repo.keyFor.mockResolvedValue(null);
    expect(await service.read("manual-1", 6)).toMatchObject({
      extraction: null,
      facts: [],
      extraction_available: false,
    });
    repo.keyFor.mockResolvedValue(undefined);
    await expect(service.read("x", 6)).rejects.toEqual(new AlbumFactsError("Album not found", 404));
  });

  it("updates a fact of this release only", async () => {
    repo.keyFor.mockResolvedValue(1065960);
    repo.update.mockResolvedValue(true);
    repo.extraction.mockResolvedValue(null);
    repo.facts.mockResolvedValue([]);
    await service.update("1065960", 6, 3, { hidden: true });
    expect(repo.update).toHaveBeenCalledWith(1065960, 3, { hidden: true });
    repo.update.mockResolvedValue(false);
    await expect(service.update("1065960", 6, 99, { hidden: true })).rejects.toThrow(
      "Fact not found",
    );
    repo.keyFor.mockResolvedValue(null);
    await expect(service.update("x", 6, 1, { hidden: true })).rejects.toThrow("Album not found");
  });
});
