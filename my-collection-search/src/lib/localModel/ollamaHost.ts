import { isIP } from "node:net";

/**
 * Where album text may be sent (#1334): only a local Ollama. #1170 ran on the
 * host and allowed loopback alone; the app runs in a container, where Ollama on
 * the same machine is `host.docker.internal` (a private address) and on a
 * homelab is another box on the LAN or a compose service. So the rule is
 * loopback or a private-network address, checked on the resolved addresses
 * (every one of them), never on the name: a public address is refused, and so
 * no text can reach a cloud model through this setting.
 */
export const DEFAULT_OLLAMA_MODEL = "qwen3.5:9b-q4_K_M";

export type OllamaUrlCheck =
  { ok: true; origin: string; hostname: string } | { ok: false; reason: string };

/** Syntax only: http(s), no credentials, no path beyond `/`. */
export function parseOllamaUrl(raw: string | undefined | null): OllamaUrlCheck {
  const value = raw?.trim();
  if (!value) return { ok: false, reason: "OLLAMA_URL is not set" };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, reason: "OLLAMA_URL is not a valid URL" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    return { ok: false, reason: "OLLAMA_URL must be http or https" };
  if (url.username || url.password)
    return { ok: false, reason: "OLLAMA_URL must not carry credentials" };
  if (url.pathname !== "/" || url.search || url.hash)
    return { ok: false, reason: "OLLAMA_URL must be the server's base URL, with no path" };
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  return { ok: true, origin: url.origin, hostname };
}

function ipv4Private(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 127 || // loopback
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT, which Tailscale uses
    (a === 198 && (b === 18 || b === 19)) // benchmarking range, never routed; some VMs' host address
  );
}

/**
 * Loopback, RFC 1918, CGNAT (Tailscale), 198.18.0.0/15, IPv6 loopback and
 * unique-local: none is reachable from the internet. 198.18.0.0/15 is IANA's
 * benchmarking block, which some container VMs (Kiri) give the host. Nothing else.
 */
export function isPrivateAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return ipv4Private(ip);
  if (kind !== 6) return false;
  const lower = ip.toLowerCase();
  if (lower === "::1") return true;
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return ipv4Private(mapped[1]);
  return /^f[cd][0-9a-f]{2}:/.test(lower); // fc00::/7
}

export type LookupAll = (hostname: string) => Promise<{ address: string }[]>;

/**
 * The origin to call, or why not. A literal IP is checked directly; a name is
 * resolved and every address must be private, so a name that resolves even
 * partly to the internet is refused.
 */
export async function checkOllamaUrl(
  raw: string | undefined | null,
  lookup: LookupAll,
): Promise<OllamaUrlCheck> {
  const parsed = parseOllamaUrl(raw);
  if (!parsed.ok) return parsed;
  const refused = {
    ok: false as const,
    reason: "OLLAMA_URL must be a loopback or private-network address",
  };
  if (isIP(parsed.hostname)) return isPrivateAddress(parsed.hostname) ? parsed : refused;
  let addresses: { address: string }[];
  try {
    addresses = await lookup(parsed.hostname);
  } catch {
    return { ok: false, reason: `OLLAMA_URL host ${parsed.hostname} does not resolve` };
  }
  if (addresses.length === 0 || !addresses.every((a) => isPrivateAddress(a.address)))
    return refused;
  return parsed;
}
