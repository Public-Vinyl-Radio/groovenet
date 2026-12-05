/**
 * #1390: per-track vs per-album AI enrichment. Pure helpers for run.mjs,
 * review.mjs and score.mjs, tested in lib.test.mjs.
 */

/**
 * USD prices. Defaults are OpenAI's list prices for gpt-5-mini and the
 * web_search tool when this was written; pass --price-* to run.mjs to override.
 */
export const DEFAULT_PRICES = {
  input_per_mtok: 0.25,
  output_per_mtok: 2.0,
  per_search_call: 0.01,
};

export function emptyUsage() {
  return { model_calls: 0, input_tokens: 0, output_tokens: 0, web_search_calls: 0 };
}

export function addUsage(total, usage) {
  const out = { ...total };
  for (const key of Object.keys(out)) out[key] += Number(usage?.[key] ?? 0);
  return out;
}

/** What a usage cost, split into tokens and searches. */
export function costOf(usage, prices = DEFAULT_PRICES) {
  const tokens =
    (usage.input_tokens / 1e6) * prices.input_per_mtok +
    (usage.output_tokens / 1e6) * prices.output_per_mtok;
  const searches = usage.web_search_calls * prices.per_search_call;
  return { tokens, searches, total: tokens + searches };
}

/** Deterministic PRNG so a review sheet can be rebuilt from its seed. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function describe(suggestion) {
  if (!suggestion) return { genres: [], descriptors: [], notes: "(no suggestion)" };
  return {
    genres: (suggestion.genres ?? []).map((genre) => genre.name ?? genre),
    descriptors: suggestion.descriptors ?? [],
    notes: suggestion.notes || "(no notes)",
  };
}

/**
 * The blind sample: `perAlbum` tracks from each album that both arms
 * answered, each with the two suggestions in a random order. The key says
 * which side was which and stays out of the sheet.
 */
export function buildReview(results, { perAlbum = 2, seed = 1390 } = {}) {
  const random = mulberry32(seed);
  const items = [];
  const key = {};
  for (const album of results.albums) {
    const candidates = album.tracks.filter((t) => t.per_track && t.per_album);
    const picked = [...candidates]
      .map((t) => ({ t, r: random() }))
      .sort((a, b) => a.r - b.r)
      .slice(0, perAlbum)
      .map(({ t }) => t);
    for (const track of picked) {
      const id = `${album.release_id}:${track.track_id}`;
      const albumFirst = random() < 0.5;
      key[id] = albumFirst
        ? { A: "per_album", B: "per_track" }
        : { A: "per_track", B: "per_album" };
      items.push({
        id,
        album: album.title,
        artist: album.artist,
        title: track.title,
        position: track.position,
        A: describe(albumFirst ? track.per_album : track.per_track),
        B: describe(albumFirst ? track.per_track : track.per_album),
      });
    }
  }
  return { items, key };
}

export function renderReviewMarkdown(items) {
  const lines = [
    "# #1390 blind review",
    "",
    "For each track, which suggestion would you rather save? Answer A, B or same in `judgments.json`",
    '(`{ "<id>": "A" }`). Judge accuracy and how specific it is to this track.',
    "",
  ];
  for (const item of items) {
    lines.push(
      `## ${item.id}`,
      "",
      `${item.artist} — ${item.album} · ${item.position ?? ""} ${item.title}`,
      "",
    );
    for (const side of ["A", "B"]) {
      const s = item[side];
      lines.push(
        `**${side}** · genres: ${s.genres.join(", ") || "—"} · descriptors: ${s.descriptors.join(", ") || "—"}`,
        "",
        `> ${s.notes}`,
        "",
      );
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

/** Two-sided exact sign test on wins, ignoring ties. */
export function signTest(a, b) {
  const n = a + b;
  if (n === 0) return 1;
  const k = Math.min(a, b);
  let p = 0;
  let c = 1;
  for (let i = 0; i <= n; i++) {
    if (i <= k) p += c;
    c = (c * (n - i)) / (i + 1);
  }
  return Math.min(1, (2 * p) / 2 ** n);
}

/** Preference counts from judgments and the key: per_album, per_track, same, unanswered. */
export function scoreJudgments(key, judgments) {
  const tally = { per_album: 0, per_track: 0, same: 0, unanswered: 0 };
  for (const [id, sides] of Object.entries(key)) {
    const answer = String(judgments[id] ?? "")
      .trim()
      .toUpperCase();
    if (answer === "A" || answer === "B") tally[sides[answer]] += 1;
    else if (answer === "SAME") tally.same += 1;
    else tally.unanswered += 1;
  }
  return { ...tally, p: signTest(tally.per_album, tally.per_track) };
}

/** Totals over every album for both arms: usage, cost and wall time. */
export function summarise(results, prices = DEFAULT_PRICES) {
  const arms = {};
  for (const arm of ["per_track", "per_album"]) {
    let usage = emptyUsage();
    let ms = 0;
    for (const album of results.albums) {
      usage = addUsage(usage, album[arm].usage);
      ms += album[arm].ms;
    }
    arms[arm] = { usage, cost: costOf(usage, prices), ms };
  }
  const tracks = results.albums.reduce((n, album) => n + album.tracks.length, 0);
  return { albums: results.albums.length, tracks, ...arms };
}

export function renderSummary(summary) {
  const row = (label, arm) =>
    `| ${label} | ${arm.usage.model_calls} | ${arm.usage.web_search_calls} | ${arm.usage.input_tokens} | ${arm.usage.output_tokens} | $${arm.cost.total.toFixed(3)} | ${(arm.ms / 1000).toFixed(1)} s |`;
  return [
    `${summary.albums} albums, ${summary.tracks} tracks`,
    "",
    "| Arm | Model calls | Web searches | Input tokens | Output tokens | Cost | Wall time |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    row("Per track (today)", summary.per_track),
    row("Per album (#1390)", summary.per_album),
    "",
  ].join("\n");
}
