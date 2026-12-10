/**
 * A pick's reason (#1438): one sentence, templated from the evidence a build
 * stored and nothing else. No model writes these; a template with no evidence
 * to fill it says nothing rather than guess.
 */
import type { ExploreLink, ExplorePickKind } from "@groovenet/contracts";

/** What a reason may cite. Every field is optional; a template uses what is there. */
export type ReasonEvidence = {
  /** The link's albums in the library: how many, owned, wanted, rated 5★. */
  records?: number;
  owned?: number;
  wanted?: number;
  rated5?: number;
  /** A credited person's most common role on those records. */
  role?: string | null;
  /** A scene: style, country and decade. */
  style?: string;
  country?: string;
  decade?: number;
};

const n = (value: number) => value.toLocaleString("en-US");
const plural = (count: number, one: string, many = `${one}s`) =>
  `${n(count)} ${count === 1 ? one : many}`;

function wantSentence(want: number | null | undefined): string {
  return want && want > 0 ? ` Wanted by ${n(want)} on Discogs.` : "";
}

function artistReason(
  link: ExploreLink,
  e: ReasonEvidence,
  mostWanted: boolean,
  want: number | null,
) {
  const where = link.scope === "library" ? " (outside this genre)" : "";
  let head: string;
  if (e.owned) {
    const rated = e.rated5 ? ` (${n(e.rated5)} rated 5★)` : "";
    head = `You own ${plural(e.owned, `${link.name} record`)}${where}${rated}.`;
  } else if (e.wanted) {
    head = `You want ${plural(e.wanted, `${link.name} record`)}${where}.`;
  } else {
    head = `${link.name} is on ${plural(e.records ?? 0, "of your records", "of your records")}${where}.`;
  }
  return mostWanted
    ? `${head} This is the most-wanted one you don't have.`
    : `${head}${wantSentence(want)}`;
}

/** The sentence for one candidate. */
export function reasonFor(
  c: {
    kind: ExplorePickKind;
    link: ExploreLink;
    evidence: Record<string, unknown>;
    community: { want: number | null };
  },
  { mostWanted = false }: { mostWanted?: boolean } = {},
): string {
  const e = c.evidence as ReasonEvidence;
  const records = e.records ?? 0;
  const want = c.community.want;
  switch (c.kind) {
    case "artist":
      return artistReason(c.link, e, mostWanted, want);
    case "label":
      return `On ${c.link.name}, like ${plural(records, "of your records", "of your records")}.${wantSentence(want)}`;
    case "people": {
      const role = e.role ? ` (${e.role.toLowerCase()})` : "";
      return `${c.link.name}${role} is on ${plural(records, "of your records", "of your records")}. This is their own record.${wantSentence(want)}`;
    }
    case "scene": {
      const where = [
        e.style,
        e.country ? `from ${e.country}` : null,
        e.decade ? `in the ${e.decade}s` : null,
      ]
        .filter(Boolean)
        .join(" ");
      return `${where}, like ${plural(records, "of your favourites", "of your favourites")}.${wantSentence(want)}`;
    }
  }
}
