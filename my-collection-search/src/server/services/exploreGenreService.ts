/**
 * Explore on genre and style pages (#1438, epic #584): albums the owner does
 * not have, by artists they like or by new artists linked to records they love,
 * ranked by their taste within the genre. The genre page's Explore tab, MCP
 * `explore_genre` and `groovenet explore genre` all call this.
 *
 * - **Reading never fetches.** `readExplore` re-ranks the stored pool against
 *   the library and the exploration log as they are now (`rankCandidates`).
 * - **A build fetches**, only on an explicit call (first open with no cache,
 *   Refresh, a tool call): through #1418's functions and their cache and pacer,
 *   with a request cap (default 60) counted around #1418's client calls. A
 *   source the cap leaves is reported, and the next build reaches it: what was
 *   fetched before is cached by #1418, so it costs nothing the second time.
 * - **Candidates** come from four sources: discographies of the artists you
 *   like, catalogues of the labels you collect, own records of the people
 *   credited on your favourites, and a style search in the era and country
 *   your favourites cluster in. Then the masters still unsettled (formatless,
 *   or with no styles) are fetched, best first, while the cap allows.
 * - **Logging** (#1437): `shown` per page in one batch (the tab posts it; MCP
 *   and the CLI through `wait`), with the link and score parts as evidence.
 */
import type {
  DiscogsLibraryStatus,
  ExploreBuild,
  ExplorationEventInput,
  ExplorationSource,
  ExplorationSubjectState,
  ExploreLink,
  ExploreProgress,
  ExploreResponse,
  ExploreWeights,
} from "@groovenet/contracts";
import {
  SHARED_ARTIST_IDS,
  cachedListingUsable,
  discogsSearchQuery,
  exploreCacheDays,
  exploreSearchCacheDays,
  isFresh,
  mainReleaseFormat,
  isAlbumFormat,
  searchQueryKey,
} from "@/lib/discogs/explore";
import {
  DEFAULT_EXPLORE_WEIGHTS,
  rankCandidates,
  type CandidateState,
  type ExploreCandidate,
} from "@/lib/explore/scoring";
import { pickEvent, shownEvents } from "@/lib/explore/events";
import {
  buildTaste,
  favouriteStyles,
  inTopicStyles,
  styleFit,
  type Affinity,
  type SceneCluster,
  type Taste,
  type TasteAlbum,
} from "@/lib/explore/taste";
import { normalizeGenreName } from "@/lib/genres/normalization";
import type { GenreFilter } from "@/lib/trackFilterSpec";
import { exploreRepository } from "@/server/repositories/exploreRepository";
import { genreRepository } from "@/server/repositories/genreRepository";
import {
  ExploreError,
  NO_TOKEN_MESSAGE,
  defaultExploreDeps,
  discogsStylesForGenre,
  getArtistDiscography,
  getLabelReleases,
  getMasterDetail,
  libraryStatusFor,
  resolveLabelRef,
  searchDiscogsMasters,
  type ExploreDeps,
  type LibraryRef,
} from "@/server/services/discogsExploreService";
import { explorationSubjects, logExplorations } from "@/server/services/explorationService";

// ---------------------------------------------------------------------------
// Settings

export const DEFAULT_REQUEST_CAP = 60;
export const DEFAULT_PAGE_SIZE = 24;
/** Links fetched per build. */
export const SOURCE_LIMITS = { artists: 6, labels: 4, people: 4, scenes: 2, sceneStyles: 2 };
/** Pages of 100 per listing: enough for a discography, and a bounded cost. */
const LISTING_PAGES = { artist: 2, label: 1, people: 1, scene: 1 } as const;

// ---------------------------------------------------------------------------
// The request cap

/** Thrown by a counted request once the cap is spent; the build stops that source. */
export class RequestCapReached extends Error {
  constructor() {
    super("Discogs request cap reached");
    this.name = "RequestCapReached";
  }
}

export class RequestBudget {
  used = 0;
  constructor(readonly cap: number) {}
  get remaining() {
    return this.cap - this.used;
  }
  take() {
    if (this.used >= this.cap) throw new RequestCapReached();
    this.used += 1;
  }
}

/** #1418's deps with every Discogs request counted against the budget. */
export function countedDeps(base: ExploreDeps, budget: RequestBudget): ExploreDeps {
  const count =
    <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      budget.take();
      return fn(...args);
    };
  return {
    ...base,
    getArtistReleasesPage: count(base.getArtistReleasesPage),
    getLabelReleasesPage: count(base.getLabelReleasesPage),
    getArtistProfile: count(base.getArtistProfile),
    getLabelProfile: count(base.getLabelProfile),
    getMaster: count(base.getMaster),
    getMasterVersions: count(base.getMasterVersions),
    searchPage: count(base.searchPage),
  };
}

// ---------------------------------------------------------------------------
// Dependencies

export type ExploreServiceDeps = {
  repo: Pick<typeof exploreRepository, "tasteAlbums" | "getResult" | "saveResult" | "linkPasses">;
  discogs: ExploreDeps;
  stylesForGenre: typeof discogsStylesForGenre;
  expandToFilter: (ids: string[]) => Promise<GenreFilter>;
  subjects: (profileId: string, refs: string[]) => Promise<ExplorationSubjectState[]>;
  logEvents: (
    profileId: string,
    events: ExplorationEventInput[],
    source: ExplorationSource,
  ) => Promise<number>;
  /** A library label's Discogs id from its saved release files (no request); null when unknown. */
  resolveLabel: (name: string, friendId: number) => Promise<number | null>;
  weights: () => ExploreWeights;
};

export const defaultExploreServiceDeps: ExploreServiceDeps = {
  repo: exploreRepository,
  discogs: defaultExploreDeps,
  stylesForGenre: discogsStylesForGenre,
  expandToFilter: (ids) => genreRepository.expandToFilter(ids),
  subjects: explorationSubjects,
  logEvents: logExplorations,
  resolveLabel: async (name, friendId) => {
    try {
      return await resolveLabelRef(name, friendId);
    } catch (error) {
      if (error instanceof ExploreError) return null;
      throw error;
    }
  },
  weights: () => DEFAULT_EXPLORE_WEIGHTS,
};

// ---------------------------------------------------------------------------
// Topics

export type ExploreTopicInput = { genre?: string; style?: string };

export type ExploreTopic = {
  /** The name the log and the cache key on: the genre's name, or the style as given. */
  topic: string;
  genre: { id: string; slug: string; name: string } | null;
  /** Discogs styles to search, else the Discogs genres (a root genre). */
  styles: string[];
  genres: string[];
  filter: GenreFilter;
};

/** A genre (slug or id) or a free-text Discogs style. 404 for an unknown genre. */
export async function resolveTopic(
  input: ExploreTopicInput,
  deps: Pick<ExploreServiceDeps, "stylesForGenre" | "expandToFilter"> = defaultExploreServiceDeps,
): Promise<ExploreTopic> {
  if (input.style) {
    const style = input.style.trim();
    return {
      topic: style,
      genre: null,
      styles: [style],
      genres: [],
      filter: { ids: [], keys: [normalizeGenreName(style)] },
    };
  }
  const names = await deps.stylesForGenre(input.genre ?? "");
  if (!names) throw new ExploreError("not_found", `No genre "${input.genre}"`);
  const { id, slug, name } = names.genre;
  return {
    topic: name,
    genre: { id, slug, name },
    styles: names.discogs_styles,
    genres: names.discogs_genres,
    filter: await deps.expandToFilter([id]),
  };
}

const topicNames = (t: Pick<ExploreTopic, "styles" | "genres">) => [...t.styles, ...t.genres];

// ---------------------------------------------------------------------------
// Progress (one process; a restart loses only the status line)

type InFlight = { progress: ExploreProgress; promise: Promise<void> };
const inFlight = new Map<string, InFlight>();
const flightKey = (profileId: string, topic: string) =>
  `${profileId}|${topic.trim().toLowerCase()}`;

/** The build running for this profile and topic, if any. */
export function buildProgress(profileId: string, topic: string): ExploreProgress | null {
  return inFlight.get(flightKey(profileId, topic))?.progress ?? null;
}

// ---------------------------------------------------------------------------
// Building

type Skipped = ExploreBuild["skipped"];

type BuildContext = {
  profileId: string;
  friendId: number;
  topic: ExploreTopic;
  taste: Taste;
  budget: RequestBudget;
  discogs: ExploreDeps;
  base: ExploreDeps;
  skipped: Skipped;
  pool: Map<string, ExploreCandidate>;
  libraryArtistIds: Set<number>;
  libraryArtistNames: Set<string>;
  favourites: string[];
  resolveLabel: (name: string) => Promise<number | null>;
  setProgress: (phase: ExploreProgress["phase"], message: string) => void;
  save: (complete: boolean) => Promise<void>;
};

const linkOf = (a: Affinity): ExploreLink => ({
  type: a.type,
  id: a.id,
  name: a.name,
  scope: a.scope,
});
const affinityEvidence = (a: Affinity) => ({
  records: a.records,
  owned: a.owned,
  wanted: a.wanted,
  rated5: a.rated5,
  ...(a.role ? { role: a.role } : {}),
});
const norm = (value: number, max: number) => (max > 0 ? Math.min(1, value / max) : 0);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Keep the better-linked candidate for a subject; remember the other link. */
function addCandidate(pool: Map<string, ExploreCandidate>, c: ExploreCandidate) {
  const existing = pool.get(c.subject);
  if (!existing) {
    pool.set(c.subject, c);
    return;
  }
  const [keep, other] = c.affinity > existing.affinity ? [c, existing] : [existing, c];
  const also = (keep.evidence.also as ExploreLink[] | undefined) ?? [];
  pool.set(c.subject, {
    ...keep,
    styles: keep.styles ?? other.styles,
    community: {
      have: keep.community.have ?? other.community.have,
      want: keep.community.want ?? other.community.want,
    },
    evidence: { ...keep.evidence, also: [...also, other.link] },
  });
}

/** Whether a listing would cost nothing (fresh in #1418's cache). */
async function artistCached(ctx: BuildContext, id: number, pages: number) {
  const row = await ctx.base.repo.getArtist(id);
  return (
    row?.items != null &&
    cachedListingUsable(row, { days: exploreCacheDays(), now: ctx.base.now(), maxPages: pages })
  );
}

/** Run one source unit if the cap allows; false when the cap left it. */
export async function withinCap(
  ctx: Pick<BuildContext, "budget">,
  cost: number,
  cached: () => Promise<boolean>,
  run: () => Promise<void>,
): Promise<boolean> {
  if (ctx.budget.remaining < cost && !(await cached())) return false;
  try {
    await run();
    return true;
  } catch (error) {
    if (error instanceof RequestCapReached) return false;
    throw error;
  }
}

async function artistSource(ctx: BuildContext) {
  const artists = ctx.taste.artists
    .filter((a) => a.id !== null && !SHARED_ARTIST_IDS.has(a.id))
    .slice(0, SOURCE_LIMITS.artists);
  let done = 0;
  for (const a of artists) {
    ctx.setProgress(
      "artists",
      `Fetching ${plural(artists.length, "artist")} from Discogs (${done + 1} of ${artists.length})`,
    );
    const pages = LISTING_PAGES.artist;
    const ok = await withinCap(
      ctx,
      pages + 1,
      () => artistCached(ctx, a.id!, pages),
      async () => {
        const result = await getArtistDiscography(
          a.id!,
          { friendId: ctx.friendId, maxPages: pages },
          ctx.discogs,
        );
        for (const item of result.items) {
          addCandidate(ctx.pool, {
            subject: `${item.kind}:${item.id}`,
            master_id: item.master_id,
            release_id: item.release_id,
            title: item.title,
            artist: item.artist || a.name,
            artist_id: a.id,
            year: item.year,
            styles: null,
            label: item.label,
            label_id: null,
            thumb: item.thumb,
            community: item.community,
            kind: "artist",
            link: linkOf(a),
            affinity: norm(a.value, ctx.taste.max_affinity),
            fit: null,
            new_artist: false,
            evidence: {
              ...affinityEvidence(a),
              needs_format: item.kind === "master" && !item.format,
            },
          });
        }
      },
    );
    if (!ok) ctx.skipped.artists += 1;
    done += 1;
    await ctx.save(false);
  }
}

async function labelSource(ctx: BuildContext) {
  const labels: (Affinity & { id: number })[] = [];
  for (const l of ctx.taste.labels) {
    if (labels.length >= SOURCE_LIMITS.labels) break;
    const id = l.id ?? (await ctx.resolveLabel(l.name));
    if (id !== null) labels.push({ ...l, id });
  }
  let done = 0;
  for (const l of labels) {
    ctx.setProgress(
      "labels",
      `Fetching ${plural(labels.length, "label")} from Discogs (${done + 1} of ${labels.length})`,
    );
    const pages = LISTING_PAGES.label;
    const ok = await withinCap(
      ctx,
      pages + 1,
      async () => {
        const row = await ctx.base.repo.getLabel(l.id);
        return (
          row?.items != null &&
          cachedListingUsable(row, {
            days: exploreCacheDays(),
            now: ctx.base.now(),
            maxPages: pages,
          })
        );
      },
      async () => {
        const result = await getLabelReleases(
          l.id,
          { friendId: ctx.friendId, maxPages: pages },
          ctx.discogs,
        );
        // Weighted by the share of the label you own: owning a tenth of its albums is full weight.
        const share = result.items.length > 0 ? l.owned / result.items.length : 0;
        const weight = 0.5 + 0.5 * Math.min(1, share * 10);
        for (const item of result.items) {
          if (ctx.libraryArtistNames.has(item.artist.trim().toLowerCase())) continue;
          addCandidate(ctx.pool, {
            subject: `${item.kind}:${item.id}`,
            master_id: item.master_id,
            release_id: item.releases[0]?.release_id ?? null,
            title: item.title,
            artist: item.artist,
            artist_id: null,
            year: item.year,
            styles: null,
            label: result.label.name ?? l.name,
            label_id: l.id,
            thumb: item.thumb,
            community: item.community,
            kind: "label",
            link: { ...linkOf(l), id: l.id, name: result.label.name ?? l.name },
            affinity: norm(l.value, ctx.taste.max_affinity) * weight,
            fit: null,
            new_artist: true,
            evidence: { ...affinityEvidence(l), owned_share: Math.round(share * 1000) / 1000 },
          });
        }
      },
    );
    if (!ok) ctx.skipped.labels += 1;
    done += 1;
    await ctx.save(false);
  }
}

async function peopleSource(ctx: BuildContext) {
  const people = ctx.taste.people
    .filter((p) => p.id !== null && !SHARED_ARTIST_IDS.has(p.id) && !ctx.libraryArtistIds.has(p.id))
    .slice(0, SOURCE_LIMITS.people);
  let done = 0;
  for (const p of people) {
    ctx.setProgress(
      "people",
      `Fetching ${people.length} credited people from Discogs (${done + 1} of ${people.length})`,
    );
    const pages = LISTING_PAGES.people;
    const ok = await withinCap(
      ctx,
      pages + 1,
      () => artistCached(ctx, p.id!, pages),
      async () => {
        const result = await getArtistDiscography(
          p.id!,
          { friendId: ctx.friendId, maxPages: pages },
          ctx.discogs,
        );
        for (const item of result.items) {
          addCandidate(ctx.pool, {
            subject: `${item.kind}:${item.id}`,
            master_id: item.master_id,
            release_id: item.release_id,
            title: item.title,
            artist: item.artist || p.name,
            artist_id: p.id,
            year: item.year,
            styles: null,
            label: item.label,
            label_id: null,
            thumb: item.thumb,
            community: item.community,
            kind: "people",
            link: linkOf(p),
            affinity: norm(p.value, ctx.taste.max_affinity),
            fit: null,
            new_artist: true,
            evidence: {
              ...affinityEvidence(p),
              needs_format: item.kind === "master" && !item.format,
            },
          });
        }
      },
    );
    if (!ok) ctx.skipped.people += 1;
    done += 1;
    await ctx.save(false);
  }
}

/** The style searches for the scenes: favourite styles of the topic first, else its Discogs genres. */
export function sceneQueries(
  topic: Pick<ExploreTopic, "styles" | "genres">,
  taste: Pick<Taste, "scenes" | "styles">,
): { style: string | null; genre: string | null; scene: SceneCluster }[] {
  const share = new Map(taste.styles.map((s) => [s.style.toLowerCase(), s.share]));
  const styles = [...topic.styles]
    .sort((a, b) => (share.get(b.toLowerCase()) ?? 0) - (share.get(a.toLowerCase()) ?? 0))
    .slice(0, SOURCE_LIMITS.sceneStyles);
  const names: { style: string | null; genre: string | null }[] =
    styles.length > 0
      ? styles.map((style) => ({ style, genre: null }))
      : topic.genres.slice(0, 1).map((genre) => ({ style: null, genre }));
  return taste.scenes
    .slice(0, SOURCE_LIMITS.scenes)
    .flatMap((scene) => names.map((n) => ({ ...n, scene })));
}

async function sceneSource(ctx: BuildContext) {
  const queries = sceneQueries(ctx.topic, ctx.taste);
  let done = 0;
  for (const q of queries) {
    ctx.setProgress(
      "scene",
      `Searching Discogs for ${q.style ?? q.genre} from ${q.scene.country}, ${q.scene.decade}s`,
    );
    const input = {
      style: q.style,
      genre: q.genre,
      country: q.scene.country,
      year_from: q.scene.decade,
      year_to: q.scene.decade + 9,
      sort: "want" as const,
    };
    const pages = LISTING_PAGES.scene;
    const ok = await withinCap(
      ctx,
      pages,
      async () => {
        const row = await ctx.base.repo.getSearch(searchQueryKey(discogsSearchQuery(input)));
        return cachedListingUsable(row, {
          days: exploreSearchCacheDays(),
          now: ctx.base.now(),
          maxPages: pages,
        });
      },
      async () => {
        const result = await searchDiscogsMasters(
          input,
          { friendId: ctx.friendId, maxPages: pages },
          ctx.discogs,
        );
        // A scene query names a style or, failing that, the Discogs genre.
        const name = (q.style ?? q.genre) as string;
        for (const item of result.items) {
          if (ctx.libraryArtistNames.has(item.artist.trim().toLowerCase())) continue;
          addCandidate(ctx.pool, {
            subject: `master:${item.master_id}`,
            master_id: item.master_id,
            release_id: null,
            title: item.title,
            artist: item.artist,
            artist_id: null,
            year: item.year,
            styles: item.styles,
            label: item.label,
            label_id: null,
            thumb: item.thumb,
            community: item.community,
            kind: "scene",
            link: {
              type: "scene",
              id: null,
              name: `${name} · ${q.scene.country} · ${q.scene.decade}s`,
              scope: "genre",
            },
            affinity: norm(q.scene.value, ctx.taste.max_affinity),
            fit: styleFit(item.styles, ctx.favourites),
            new_artist: true,
            evidence: {
              records: q.scene.records,
              style: name,
              country: q.scene.country,
              decade: q.scene.decade,
              genres: item.genres,
            },
          });
        }
      },
    );
    if (!ok) ctx.skipped.scene += 1;
    done += 1;
    await ctx.save(false);
  }
  return done;
}

/**
 * Settle the masters a listing left open, best first, while the cap allows:
 * a formatless master's main release (singles out), and styles where none are
 * known (for fit, and for the label and people sources' genre check). Each
 * master is cached by #1418, so it is paid once.
 */
async function settleMasters(ctx: BuildContext, rankNow: () => ExploreCandidate[]) {
  const open = rankNow().filter(
    (c) => c.master_id !== null && (c.styles === null || c.evidence.needs_format === true),
  );
  let done = 0;
  for (const c of open) {
    ctx.setProgress(
      "masters",
      `Checking ${plural(open.length, "record")} on Discogs (${done + 1} of ${open.length})`,
    );
    const needsFormat = c.evidence.needs_format === true;
    const ok = await withinCap(
      ctx,
      needsFormat ? 2 : 1,
      async () => {
        const row = await ctx.base.repo.getMaster(c.master_id!);
        const days = exploreCacheDays();
        const now = ctx.base.now();
        return (
          isFresh(row?.detail_fetched_at, days, now) &&
          (!needsFormat || isFresh(row?.versions_fetched_at, days, now))
        );
      },
      async () => {
        const detail = await getMasterDetail(
          c.master_id!,
          { friendId: ctx.friendId, includeVersions: needsFormat },
          ctx.discogs,
        );
        // Only this iteration ever removes the subject, so it is still in the pool.
        const current = ctx.pool.get(c.subject)!;
        if (needsFormat) {
          const format = mainReleaseFormat({
            main_release_id: detail.main_release_id,
            versions: (detail.versions ?? []).map((v) => ({ id: v.release_id, format: v.format })),
          });
          if (format && !isAlbumFormat(format)) {
            ctx.pool.delete(c.subject);
            return;
          }
        }
        const named = [...detail.styles, ...detail.genres];
        if (current.kind !== "artist" && !inTopicStyles(named, topicNames(ctx.topic))) {
          ctx.pool.delete(c.subject);
          return;
        }
        ctx.pool.set(c.subject, {
          ...current,
          styles: detail.styles,
          year: current.year ?? detail.year,
          release_id: current.release_id ?? detail.main_release_id,
          thumb: current.thumb ?? detail.thumb,
          fit: styleFit(detail.styles, ctx.favourites),
          evidence: { ...current.evidence, needs_format: false },
        });
      },
    );
    if (!ok) {
      ctx.skipped.masters = open.length - done;
      break;
    }
    done += 1;
  }
  await ctx.save(false);
}

export type BuildOptions = {
  profileId: string;
  requestCap?: number;
};

const emptySkipped = (): Skipped => ({ artists: 0, labels: 0, people: 0, scene: 0, masters: 0 });

/** The taste summary stored with a result (and shown to the blind review). */
function tasteSummary(taste: Taste) {
  return {
    favourites: taste.favourites,
    max_affinity: taste.max_affinity,
    styles: taste.styles.slice(0, 12),
    artists: taste.artists.slice(0, SOURCE_LIMITS.artists),
    labels: taste.labels.slice(0, SOURCE_LIMITS.labels),
    people: taste.people.slice(0, SOURCE_LIMITS.people),
    scenes: taste.scenes.slice(0, SOURCE_LIMITS.scenes),
  };
}

async function runBuild(
  topic: ExploreTopic,
  friendId: number,
  opts: Required<BuildOptions>,
  deps: ExploreServiceDeps,
  setProgress: BuildContext["setProgress"],
): Promise<void> {
  setProgress("taste", "Reading your records in this genre");
  const albums: TasteAlbum[] = await deps.repo.tasteAlbums(friendId, topic.filter, opts.profileId);
  const taste = buildTaste(albums);
  const budget = new RequestBudget(opts.requestCap);
  const skipped = emptySkipped();
  const builtAt = deps.discogs.now();
  const base = {
    profile_id: opts.profileId,
    topic: topic.topic,
    genre_id: topic.genre?.id ?? null,
    styles: topicNames(topic),
    taste: tasteSummary(taste),
    built_at: builtAt,
  };
  if (taste.favourites === 0) {
    await deps.repo.saveResult({
      ...base,
      candidates: [],
      build: {
        state: "no_taste",
        requests: 0,
        request_cap: budget.cap,
        skipped,
        complete: true,
        candidates: 0,
      },
    });
    return;
  }
  const libraryArtistIds = new Set(albums.flatMap((a) => a.artists.map((x) => x.id)));
  const ctx: BuildContext = {
    profileId: opts.profileId,
    friendId,
    topic,
    taste,
    budget,
    discogs: countedDeps(deps.discogs, budget),
    base: deps.discogs,
    skipped,
    pool: new Map(),
    libraryArtistIds,
    libraryArtistNames: new Set(
      albums.flatMap((a) => a.artists.map((x) => x.name.trim().toLowerCase())),
    ),
    favourites: favouriteStyles(taste),
    resolveLabel: (name) => deps.resolveLabel(name, friendId),
    setProgress,
    save: async (complete) => {
      const candidates = [...ctx.pool.values()];
      await deps.repo.saveResult({
        ...base,
        candidates,
        build: {
          state: "ready",
          requests: budget.used,
          request_cap: budget.cap,
          skipped,
          complete,
          candidates: candidates.length,
        },
      });
    },
  };
  await artistSource(ctx);
  await labelSource(ctx);
  await peopleSource(ctx);
  await sceneSource(ctx);
  const weights = deps.weights();
  await settleMasters(ctx, () => provisionalOrder([...ctx.pool.values()], weights));
  setProgress("saving", "Saving");
  const complete = Object.values(skipped).every((n) => n === 0);
  await ctx.save(complete);
}

/** The pool in score order with nothing known about it yet: what to settle first. */
export function provisionalOrder(
  pool: ExploreCandidate[],
  weights: ExploreWeights,
): ExploreCandidate[] {
  const { picks } = rankCandidates(
    pool,
    { weights, states: new Map(), linkPasses: new Map(), now: new Date(0) },
    pool.length || 1,
  );
  const bySubject = new Map(pool.map((c) => [c.subject, c]));
  return picks.map((p) => bySubject.get(p.subject)!);
}

function requireToken(deps: ExploreServiceDeps) {
  if (!deps.discogs.hasToken()) throw new ExploreError("no_token", NO_TOKEN_MESSAGE);
}

async function ownerLibrary(deps: ExploreServiceDeps): Promise<number> {
  const friendId = await deps.discogs.ownerFriendId();
  if (friendId === null) {
    throw new ExploreError("invalid", "Explore needs the owner's library: set DISCOGS_USERNAME");
  }
  return friendId;
}

/**
 * Start (or join) a build for this profile and topic. Resolves when it is
 * done; a second call while one runs gets the same promise.
 */
export async function startBuild(
  input: ExploreTopicInput,
  opts: BuildOptions,
  deps: ExploreServiceDeps = defaultExploreServiceDeps,
): Promise<{ topic: ExploreTopic; done: Promise<void> }> {
  requireToken(deps);
  const topic = await resolveTopic(input, deps);
  const key = flightKey(opts.profileId, topic.topic);
  const running = inFlight.get(key);
  if (running) return { topic, done: running.promise };
  if (topicNames(topic).length === 0) return { topic, done: Promise.resolve() };
  const friendId = await ownerLibrary(deps);
  const progress: ExploreProgress = {
    phase: "taste",
    message: "Starting",
    started_at: deps.discogs.now().toISOString(),
  };
  const entry: InFlight = { progress, promise: Promise.resolve() };
  entry.promise = runBuild(
    topic,
    friendId,
    { profileId: opts.profileId, requestCap: opts.requestCap ?? DEFAULT_REQUEST_CAP },
    deps,
    (phase, message) => {
      entry.progress = { ...entry.progress, phase, message };
    },
  ).finally(() => inFlight.delete(key));
  inFlight.set(key, entry);
  return { topic, done: entry.promise };
}

// ---------------------------------------------------------------------------
// Reading: re-rank the stored pool now

const refsOf = (c: ExploreCandidate): string[] =>
  [
    c.master_id ? `master:${c.master_id}` : null,
    c.release_id ? `release:${c.release_id}` : null,
  ].filter((r): r is string => r !== null);

/** The latest of a candidate's master and release states in the exploration log. */
export function mergeStates(
  refs: string[],
  bySubject: Map<string, ExplorationSubjectState>,
): Pick<CandidateState, "last_action" | "shown" | "last_shown_at"> {
  const states = refs.map((r) => bySubject.get(r)).filter((s): s is ExplorationSubjectState => !!s);
  const shown = states.reduce((n, s) => n + (s.counts.shown ?? 0), 0);
  const acted = states
    .filter((s) => s.last_action)
    .sort((a, b) => (b.last_action_at ?? "").localeCompare(a.last_action_at ?? ""))[0];
  const lastShown = states
    .filter((s) => s.last_kind === "shown")
    .map((s) => s.last_at)
    .sort()
    .at(-1);
  return { last_action: acted?.last_action ?? null, shown, last_shown_at: lastShown ?? null };
}

/** Each candidate's library status and log state, in two batched reads. */
async function statesFor(
  candidates: ExploreCandidate[],
  profileId: string,
  friendId: number | null,
  deps: ExploreServiceDeps,
): Promise<Map<string, CandidateState>> {
  const refs: LibraryRef[] = candidates.map((c) => ({
    master_id: c.master_id,
    release_ids: c.release_id ? [c.release_id] : [],
  }));
  const library: DiscogsLibraryStatus[] = await libraryStatusFor(refs, friendId, deps.discogs);
  const asked = [...new Set(candidates.flatMap(refsOf))];
  const logged = asked.length > 0 ? await deps.subjects(profileId, asked) : [];
  const bySubject = new Map(logged.map((s) => [s.subject, s]));
  return new Map(
    candidates.map((c, i) => [
      c.subject,
      { library: library[i].status, ...mergeStates(refsOf(c), bySubject) },
    ]),
  );
}

export type ReadOptions = { profileId: string; limit?: number; offset?: number };

const noneExcluded = () => ({
  owned: 0,
  wanted: 0,
  passed: 0,
  dismissed: 0,
  already_have: 0,
  ignored: 0,
});

/** The stored result for a topic, re-ranked now. Never fetches. */
export async function readExplore(
  input: ExploreTopicInput,
  opts: ReadOptions,
  deps: ExploreServiceDeps = defaultExploreServiceDeps,
): Promise<ExploreResponse> {
  requireToken(deps);
  const topic = await resolveTopic(input, deps);
  const limit = opts.limit ?? DEFAULT_PAGE_SIZE;
  const offset = opts.offset ?? 0;
  const weights = deps.weights();
  const building = buildProgress(opts.profileId, topic.topic);
  const base: ExploreResponse = {
    topic: topic.topic,
    genre: topic.genre,
    styles: topicNames(topic),
    state: "ready",
    picks: [],
    total: 0,
    offset,
    limit,
    has_more: false,
    excluded: noneExcluded(),
    build: null,
    building,
    weights,
  };
  if (topicNames(topic).length === 0) return { ...base, state: "no_style" };
  const row = await deps.repo.getResult(opts.profileId, topic.topic);
  if (!row) return { ...base, state: "not_built" };
  const stored = row.build as Partial<ExploreBuild> & { state?: string };
  const build: ExploreBuild = {
    built_at: new Date(row.built_at).toISOString(),
    requests: stored.requests ?? 0,
    request_cap: stored.request_cap ?? DEFAULT_REQUEST_CAP,
    skipped: { ...emptySkipped(), ...stored.skipped },
    complete: stored.complete ?? false,
    candidates: row.candidates.length,
  };
  if (stored.state === "no_taste") return { ...base, state: "no_taste", build };
  const friendId = await deps.discogs.ownerFriendId();
  const [states, linkPasses] = await Promise.all([
    statesFor(row.candidates, opts.profileId, friendId, deps),
    deps.repo.linkPasses(opts.profileId, topic.topic),
  ]);
  const { picks, excluded } = rankCandidates(
    row.candidates,
    { weights, states, linkPasses, now: deps.discogs.now() },
    limit,
  );
  return {
    ...base,
    picks: picks.slice(offset, offset + limit),
    total: picks.length,
    has_more: offset + limit < picks.length,
    excluded,
    build,
  };
}

export { pickEvent, shownEvents };

export type ExploreNowOptions = ReadOptions & {
  refresh?: boolean;
  requestCap?: number;
  source: ExplorationSource;
};

/**
 * MCP and the CLI: build when there is no result yet or `refresh` asks, wait
 * for it, then read a page and log it as shown (one batch, `source`).
 */
export async function exploreNow(
  input: ExploreTopicInput,
  opts: ExploreNowOptions,
  deps: ExploreServiceDeps = defaultExploreServiceDeps,
): Promise<ExploreResponse> {
  const first = await readExplore(input, opts, deps);
  if (first.state === "no_style") return first;
  if (opts.refresh || first.state === "not_built" || first.building) {
    const { done } = await startBuild(input, opts, deps);
    await done;
  } else {
    await logShown(first, opts, deps);
    return first;
  }
  const result = await readExplore(input, opts, deps);
  await logShown(result, opts, deps);
  return result;
}

async function logShown(
  result: ExploreResponse,
  opts: ExploreNowOptions,
  deps: ExploreServiceDeps,
) {
  if (result.picks.length === 0) return;
  await deps.logEvents(opts.profileId, shownEvents(result.topic, result.picks), opts.source);
}

/** The release Want puts on the wantlist: the pick's, else its master's main release. */
export async function wantReleaseFor(
  pick: { master_id?: number; release_id?: number },
  deps: ExploreServiceDeps = defaultExploreServiceDeps,
): Promise<number> {
  if (pick.release_id) return pick.release_id;
  requireToken(deps);
  const detail = await getMasterDetail(pick.master_id!, {}, deps.discogs);
  if (!detail.main_release_id) {
    throw new ExploreError("not_found", `Discogs master ${pick.master_id} has no main release`);
  }
  return detail.main_release_id;
}
