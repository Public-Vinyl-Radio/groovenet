import { describe, expect, it, vi } from "vitest";
import { checkOllamaUrl, isPrivateAddress, parseOllamaUrl } from "../ollamaHost";

describe("Ollama host rule (#1334)", () => {
  it("accepts only a base http(s) URL without credentials", () => {
    expect(parseOllamaUrl(undefined)).toEqual({ ok: false, reason: "OLLAMA_URL is not set" });
    expect(parseOllamaUrl("  ")).toMatchObject({ ok: false });
    expect(parseOllamaUrl("not a url")).toMatchObject({ reason: "OLLAMA_URL is not a valid URL" });
    expect(parseOllamaUrl("ftp://127.0.0.1")).toMatchObject({
      reason: "OLLAMA_URL must be http or https",
    });
    expect(parseOllamaUrl("http://u:p@127.0.0.1")).toMatchObject({ ok: false });
    expect(parseOllamaUrl("http://127.0.0.1:11434/api")).toMatchObject({ ok: false });
    expect(parseOllamaUrl("http://127.0.0.1:11434/")).toEqual({
      ok: true,
      origin: "http://127.0.0.1:11434",
      hostname: "127.0.0.1",
    });
    expect(parseOllamaUrl("http://[::1]:11434")).toMatchObject({ hostname: "::1" });
  });

  it("knows loopback and private ranges from public ones", () => {
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "172.31.9.9",
      "192.168.65.254",
      "100.64.0.1",
      "198.19.248.254",
      "::1",
      "fd12:3456::1",
      "::ffff:192.168.1.2",
    ])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of [
      "8.8.8.8",
      "172.32.0.1",
      "100.128.0.1",
      "198.20.0.1",
      "2606:4700::1",
      "::ffff:1.1.1.1",
      "localhost",
    ])
      expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it("refuses a non-local address without resolving, and a name that resolves outside", async () => {
    const lookup = vi.fn();
    expect(await checkOllamaUrl("http://1.2.3.4:11434", lookup)).toEqual({
      ok: false,
      reason: "OLLAMA_URL must be a loopback or private-network address",
    });
    expect(lookup).not.toHaveBeenCalled();
    expect(await checkOllamaUrl("http://127.0.0.1:11434", lookup)).toMatchObject({ ok: true });
    lookup.mockResolvedValueOnce([{ address: "192.168.65.254" }, { address: "52.1.1.1" }]);
    expect(await checkOllamaUrl("http://ollama.example:11434", lookup)).toMatchObject({
      ok: false,
    });
    lookup.mockResolvedValueOnce([]);
    expect(await checkOllamaUrl("http://ollama:11434", lookup)).toMatchObject({ ok: false });
    lookup.mockRejectedValueOnce(new Error("ENOTFOUND"));
    expect(await checkOllamaUrl("http://nowhere:11434", lookup)).toEqual({
      ok: false,
      reason: "OLLAMA_URL host nowhere does not resolve",
    });
    lookup.mockResolvedValueOnce([{ address: "198.19.248.254" }]);
    expect(await checkOllamaUrl("http://host.docker.internal:11434", lookup)).toMatchObject({
      ok: true,
      origin: "http://host.docker.internal:11434",
    });
    expect(await checkOllamaUrl(undefined, lookup)).toMatchObject({ ok: false });
  });
});
