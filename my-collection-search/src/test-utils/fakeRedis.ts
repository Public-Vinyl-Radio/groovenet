/**
 * The slice of ioredis the provider queue uses, held in memory (#1677). Lists are
 * ordered head-first like Redis: LPUSH adds at the head, LMOVE RIGHT takes the tail.
 */
export class FakeRedis {
  strings = new Map<string, string>();
  lists = new Map<string, string[]>();
  zsets = new Map<string, Map<string, number>>();

  private list(key: string): string[] {
    let list = this.lists.get(key);
    if (!list) this.lists.set(key, (list = []));
    return list;
  }

  private tidy(key: string) {
    if (this.lists.get(key)?.length === 0) this.lists.delete(key);
  }

  async get(key: string) {
    return this.strings.get(key) ?? null;
  }

  async set(key: string, value: string) {
    this.strings.set(key, value);
    return "OK";
  }

  async exists(key: string) {
    return this.strings.has(key) || this.lists.has(key) ? 1 : 0;
  }

  async del(...keys: string[]) {
    let n = 0;
    for (const key of keys) {
      n += Number(this.strings.delete(key) || this.lists.delete(key) || this.zsets.delete(key));
    }
    return n;
  }

  async lpush(key: string, ...values: string[]) {
    this.list(key).unshift(...values);
    return this.list(key).length;
  }

  async rpush(key: string, ...values: string[]) {
    this.list(key).push(...values);
    return this.list(key).length;
  }

  async llen(key: string) {
    return this.lists.get(key)?.length ?? 0;
  }

  async lrange(key: string, start: number, stop: number) {
    const list = this.lists.get(key) ?? [];
    return list.slice(start, stop === -1 ? undefined : stop + 1);
  }

  async lrem(key: string, count: number, value: string) {
    const list = this.lists.get(key);
    if (!list) return 0;
    const at = list.indexOf(value);
    if (at === -1 || count !== 1) return 0;
    list.splice(at, 1);
    this.tidy(key);
    return 1;
  }

  async lmove(source: string, destination: string, from: "LEFT" | "RIGHT", to: "LEFT" | "RIGHT") {
    const src = this.lists.get(source);
    if (!src?.length) return null;
    const value = from === "LEFT" ? src.shift()! : src.pop()!;
    this.tidy(source);
    if (to === "LEFT") this.list(destination).unshift(value);
    else this.list(destination).push(value);
    return value;
  }

  async zadd(key: string, ...args: (string | number)[]) {
    const flags = args.filter((a): a is string => typeof a === "string" && /^(XX|NX|CH)$/.test(a));
    const [score, member] = args.filter((a) => !flags.includes(a as string)) as [number, string];
    let zset = this.zsets.get(key);
    if (!zset) this.zsets.set(key, (zset = new Map()));
    const existing = zset.get(member);
    if (flags.includes("XX") && existing === undefined) return 0;
    zset.set(member, score);
    if (flags.includes("CH")) return existing === score ? 0 : 1;
    return existing === undefined ? 1 : 0;
  }

  async zscore(key: string, member: string) {
    const score = this.zsets.get(key)?.get(member);
    return score === undefined ? null : String(score);
  }

  async zrem(key: string, member: string) {
    return this.zsets.get(key)?.delete(member) ? 1 : 0;
  }

  async scan(_cursor: string, _match: string, pattern: string) {
    const prefix = pattern.replace(/\*$/, "");
    return ["0", [...this.lists.keys()].filter((k) => k.startsWith(prefix))] as [string, string[]];
  }
}
