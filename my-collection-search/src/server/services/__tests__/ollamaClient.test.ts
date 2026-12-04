import { describe, expect, it, vi } from "vitest";
import {
  LocalModelUnavailableError,
  OllamaClient,
  ollamaModel,
  ollamaUnavailableReason,
} from "../ollamaClient";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const local = { OLLAMA_URL: "http://127.0.0.1:11434" };
const tags = {
  models: [{ name: "qwen3.5:9b-q4_K_M", model: "qwen3.5:9b-q4_K_M", digest: "56671c2a" }],
};

describe("OllamaClient (#1334)", () => {
  it("is unavailable without OLLAMA_URL, and refuses a public host without calling it", async () => {
    const fetchFn = vi.fn();
    for (const env of [
      {},
      { OLLAMA_URL: "https://api.example.com" },
      { OLLAMA_URL: "http://8.8.8.8:11434" },
    ]) {
      const client = new OllamaClient({
        env,
        fetchFn,
        lookup: async () => [{ address: "93.184.216.34" }],
      });
      await expect(client.modelInfo()).rejects.toBeInstanceOf(LocalModelUnavailableError);
      await expect(client.chat({})).rejects.toBeInstanceOf(LocalModelUnavailableError);
    }
    expect(fetchFn).not.toHaveBeenCalled();
    expect(await ollamaUnavailableReason({}, async () => [])).toBe("OLLAMA_URL is not set");
    expect(await ollamaUnavailableReason(local)).toBeNull();
  });

  it("uses OLLAMA_MODEL or the GGUF default", () => {
    expect(ollamaModel({})).toBe("qwen3.5:9b-q4_K_M");
    expect(ollamaModel({ OLLAMA_MODEL: " llama3:8b " })).toBe("llama3:8b");
    expect(new OllamaClient({ env: { ...local, OLLAMA_MODEL: "x" } }).model).toBe("x");
  });

  it("reads the installed model's digest, refusing redirects", async () => {
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      expect(init?.redirect).toBe("error");
      return url.endsWith("/api/tags")
        ? json(tags)
        : json({ details: { quantization_level: "Q4_K_M", parameter_size: "9.0B" } });
    });
    const info = await new OllamaClient({
      env: local,
      fetchFn: fetchFn as typeof fetch,
    }).modelInfo();
    expect(info).toEqual({
      model: "qwen3.5:9b-q4_K_M",
      digest: "56671c2a",
      quantization: "Q4_K_M",
      parameter_size: "9.0B",
    });
    expect(fetchFn.mock.calls.map((c) => c[0])).toEqual([
      "http://127.0.0.1:11434/api/tags",
      "http://127.0.0.1:11434/api/show",
    ]);
  });

  it("says when the model is missing, Ollama is down or answers with an error", async () => {
    const missing = new OllamaClient({
      env: { ...local, OLLAMA_MODEL: "nope" },
      fetchFn: (async () => json(tags)) as typeof fetch,
    });
    await expect(missing.modelInfo()).rejects.toThrow(
      "Model nope:latest is not installed in Ollama",
    );
    const down = new OllamaClient({
      env: local,
      fetchFn: (async () => {
        throw new Error("ECONNREFUSED");
      }) as typeof fetch,
    });
    await expect(down.modelInfo()).rejects.toThrow("Ollama is not reachable: ECONNREFUSED");
    await expect(down.chat({})).rejects.toBeInstanceOf(LocalModelUnavailableError);
    const failing = new OllamaClient({
      env: local,
      fetchFn: (async () => json({ error: "model failed to load" }, 500)) as typeof fetch,
    });
    await expect(failing.chat({})).rejects.toThrow("Ollama error: model failed to load");
    const bare = new OllamaClient({
      env: local,
      fetchFn: (async () => new Response("oops", { status: 502 })) as typeof fetch,
    });
    await expect(bare.chat({})).rejects.toThrow("Ollama error: HTTP 502");
  });

  it("uses the environment and the real fetch by default", async () => {
    vi.stubEnv("OLLAMA_URL", "");
    vi.stubEnv("OLLAMA_MODEL", "");
    expect(new OllamaClient().model).toBe("qwen3.5:9b-q4_K_M");
    await expect(new OllamaClient().modelInfo()).rejects.toThrow("OLLAMA_URL is not set");
    vi.stubEnv("OLLAMA_URL", "http://127.0.0.1:1"); // nothing listens on port 1
    await expect(new OllamaClient().modelInfo()).rejects.toThrow(/^Ollama is not reachable/);
    await expect(new OllamaClient().chat({})).rejects.toThrow(/^Ollama is not reachable/);
    vi.unstubAllEnvs();
  });

  it("reports a non-Error failure, and a model without details", async () => {
    const odd = new OllamaClient({
      env: local,
      fetchFn: (async () => {
        throw "socket";
      }) as typeof fetch,
    });
    await expect(odd.modelInfo()).rejects.toThrow("Ollama is not reachable: socket");
    await expect(odd.chat({})).rejects.toThrow("Ollama is not reachable: socket");
    const bare = new OllamaClient({
      env: local,
      fetchFn: (async (url: string) => json(url.endsWith("/api/tags") ? tags : {})) as typeof fetch,
    });
    expect(await bare.modelInfo()).toMatchObject({ quantization: null, parameter_size: null });
  });

  it("returns the reply and its timing", async () => {
    const fetchFn = vi.fn(async () =>
      json({ message: { content: '{"facts":[]}' }, prompt_eval_count: 900, eval_count: 12 }),
    );
    const reply = await new OllamaClient({
      env: local,
      fetchFn: fetchFn as unknown as typeof fetch,
    }).chat({ model: "m" });
    expect(reply).toMatchObject({ content: '{"facts":[]}', prompt_tokens: 900, output_tokens: 12 });
    expect(reply.duration_ms).toBeGreaterThanOrEqual(0);
    const empty = await new OllamaClient({
      env: local,
      fetchFn: (async () => json({})) as typeof fetch,
    }).chat({});
    expect(empty).toMatchObject({ content: "", prompt_tokens: null, output_tokens: null });
  });
});
