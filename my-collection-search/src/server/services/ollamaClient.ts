import { lookup } from "node:dns/promises";
import { outboundFetch, recordAiUsage } from "@/server/telemetry/outbound";
import { DEFAULT_OLLAMA_MODEL, checkOllamaUrl, type LookupAll } from "@/lib/localModel/ollamaHost";

/**
 * The one door to a local model (#1334), like `OpenDataHttp` is for open data:
 * it calls only the configured `OLLAMA_URL`, after checking that every address
 * it resolves to is loopback or private, and follows no redirects, so text can
 * never be bounced to another host. Unset means the feature is unavailable.
 */
export class LocalModelUnavailableError extends Error {}

export type OllamaModelInfo = {
  model: string;
  digest: string;
  quantization: string | null;
  parameter_size: string | null;
};
export type OllamaChatResult = {
  content: string;
  duration_ms: number;
  prompt_tokens: number | null;
  output_tokens: number | null;
};

export type OllamaEnv = Record<string, string | undefined>;

export function ollamaModel(env: OllamaEnv = process.env): string {
  return env.OLLAMA_MODEL?.trim() || DEFAULT_OLLAMA_MODEL;
}

const lookupAll: LookupAll = (hostname) => lookup(hostname, { all: true });

/** Why extraction cannot run with this environment, or null when it can. */
export async function ollamaUnavailableReason(
  env: OllamaEnv = process.env,
  resolve: LookupAll = lookupAll,
): Promise<string | null> {
  const check = await checkOllamaUrl(env.OLLAMA_URL, resolve);
  return check.ok ? null : check.reason;
}

export class OllamaClient {
  private origin: Promise<string>;
  constructor(
    private opts: {
      env?: OllamaEnv;
      fetchFn?: typeof fetch;
      lookup?: LookupAll;
      timeoutMs?: number;
    } = {},
  ) {
    this.origin = checkOllamaUrl(
      (opts.env ?? process.env).OLLAMA_URL,
      opts.lookup ?? lookupAll,
    ).then((check) => {
      if (!check.ok) throw new LocalModelUnavailableError(check.reason);
      return check.origin;
    });
    // Callers see the rejection when they call; don't let an unused client crash the process.
    this.origin.catch(() => undefined);
  }

  get model(): string {
    return ollamaModel(this.opts.env ?? process.env);
  }

  private async post(path: string, body: unknown, op: string) {
    const origin = await this.origin;
    let res: Response;
    try {
      res = await outboundFetch(
        { provider: "ollama", op },
        `${origin}${path}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          redirect: "error",
          signal: AbortSignal.timeout(this.opts.timeoutMs ?? 180_000),
        },
        this.opts.fetchFn,
      );
    } catch (error) {
      throw new LocalModelUnavailableError(
        `Ollama is not reachable: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || data.error)
      throw new Error(`Ollama error: ${String(data.error ?? `HTTP ${res.status}`)}`);
    return data;
  }

  /** The installed model's digest, from Ollama itself, as #1170 recorded it. */
  async modelInfo(): Promise<OllamaModelInfo> {
    const name = this.model.includes(":") ? this.model : `${this.model}:latest`;
    const origin = await this.origin;
    let tags: { models?: { name?: string; model?: string; digest?: string }[] };
    try {
      const res = await outboundFetch(
        { provider: "ollama", op: "tags" },
        `${origin}/api/tags`,
        { redirect: "error", signal: AbortSignal.timeout(10_000) },
        this.opts.fetchFn,
      );
      tags = await res.json();
    } catch (error) {
      throw new LocalModelUnavailableError(
        `Ollama is not reachable: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const entry = tags.models?.find((m) => m.name === name || m.model === name);
    if (!entry?.digest)
      throw new LocalModelUnavailableError(`Model ${name} is not installed in Ollama`);
    const show = (await this.post("/api/show", { model: name }, "show")) as {
      details?: { quantization_level?: string; parameter_size?: string };
    };
    return {
      model: name,
      digest: entry.digest,
      quantization: show.details?.quantization_level ?? null,
      parameter_size: show.details?.parameter_size ?? null,
    };
  }

  /** `op` names the feature for spend reporting; extraction is the only caller today. */
  async chat(body: Record<string, unknown>, op = "facts.extract"): Promise<OllamaChatResult> {
    const started = performance.now();
    const data = (await this.post("/api/chat", body, "chat")) as {
      message?: { content?: unknown };
      prompt_eval_count?: number;
      eval_count?: number;
    };
    recordAiUsage({
      provider: "ollama",
      model: this.model,
      op,
      tokensIn: data.prompt_eval_count ?? 0,
      tokensOut: data.eval_count ?? 0,
      ms: Math.round(performance.now() - started),
      outcome: "ok",
    });
    return {
      content: typeof data.message?.content === "string" ? data.message.content : "",
      duration_ms: Math.round(performance.now() - started),
      prompt_tokens: data.prompt_eval_count ?? null,
      output_tokens: data.eval_count ?? null,
    };
  }
}
