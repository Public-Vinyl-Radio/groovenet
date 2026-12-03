"use client";
import React from "react";
import { Button, Link, Stack, Text } from "@chakra-ui/react";
import type { ArtistWikipedia } from "@groovenet/contracts";

const external = { target: "_blank", rel: "noopener noreferrer" } as const;

/** Long text starts clamped to five lines, with a "More" toggle. */
export function Clamped({ text, children }: { text: string; children: React.ReactNode }) {
  const [expanded, setExpanded] = React.useState(false);
  const long = text.length > 500;
  return (
    <>
      <Text
        whiteSpace="pre-wrap"
        overflowWrap="anywhere"
        lineHeight="24px"
        lineClamp={long && !expanded ? 5 : undefined}
      >
        {children}
      </Text>
      {long && (
        <Button alignSelf="start" variant="ghost" size="sm" onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show less" : "More"}
        </Button>
      )}
    </>
  );
}

/**
 * A Wikipedia page summary with its CC BY-SA attribution: the article, a link
 * to the exact revision and the licence always travel with the text. Artist
 * (#1333) and album (#1371) pages share it.
 */
export default function WikipediaSummary({
  wikipedia,
  testId,
}: {
  wikipedia: Pick<
    ArtistWikipedia,
    "lang" | "title" | "extract" | "article_url" | "revision_id" | "license" | "license_url"
  >;
  testId?: string;
}) {
  const revision = `https://${wikipedia.lang}.wikipedia.org/w/index.php?oldid=${wikipedia.revision_id}`;
  return (
    <Stack gap={2} data-testid={testId}>
      <Clamped text={wikipedia.extract}>{wikipedia.extract}</Clamped>
      <Text fontSize="xs" color="fg.muted" overflowWrap="anywhere">
        From Wikipedia:{" "}
        <Link href={wikipedia.article_url} {...external}>
          {wikipedia.title}
        </Link>{" "}
        <Text as="span" whiteSpace="nowrap">
          (
          <Link href={revision} {...external}>
            this revision
          </Link>
          )
        </Text>{" "}
        ·{" "}
        <Link href={wikipedia.license_url} {...external}>
          {wikipedia.license}
        </Link>
      </Text>
    </Stack>
  );
}
