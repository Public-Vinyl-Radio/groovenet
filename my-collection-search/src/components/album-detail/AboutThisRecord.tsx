"use client";

import React from "react";
import NextLink from "next/link";
import { Box, Button, Link, Stack, Text } from "@chakra-ui/react";
import type {
  AlbumAbout,
  AlbumCompanyGroup,
  AlbumCreditGroup,
  AlbumNoteSegment,
} from "@groovenet/contracts";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { artistPageHref } from "@/components/ArtistLink";
import { useAlbumAboutQuery } from "@/hooks/useAlbumAboutQuery";
import {
  CREDIT_CLASS_LABELS,
  CREDIT_PEOPLE_SHOWN,
  hasAboutContent,
  NOTES_CLAMP_CHARS,
  pressingSummary,
  roleLabel,
} from "./aboutFormat";

/** The anchor track pages link to: `/albums/<id>?friend_id=<n>#about`. */
export const ABOUT_ANCHOR = "about";

// Two columns from md: the name, then what they did. Phones stack them.
const rowGrid = {
  display: "grid",
  gridTemplateColumns: { base: "1fr", md: "minmax(160px, 240px) 1fr" },
  columnGap: 4,
  rowGap: { base: 0.5, md: 0 },
} as const;

function Block({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Box
      px={{ base: 3, md: 4 }}
      py={3}
      borderTopWidth="rule"
      borderColor="border"
      _first={{ borderTopWidth: 0 }}
    >
      <SectionLabel variant="overline" level={3} mb={2}>
        {label}
      </SectionLabel>
      {children}
    </Box>
  );
}

function CreditClass({ group }: { group: AlbumCreditGroup }) {
  const [expanded, setExpanded] = React.useState(false);
  const people = expanded ? group.people : group.people.slice(0, CREDIT_PEOPLE_SHOWN);
  const hidden = group.people.length - people.length;
  return (
    <Block label={CREDIT_CLASS_LABELS[group.class]}>
      <Stack gap={{ base: 2, md: 1 }} as="ul" listStyleType="none">
        {people.map((person) => {
          const key = `${person.discogs_artist_id ?? person.name}`;
          const name = person.credited_as || person.name;
          return (
            <Box as="li" key={key} {...rowGrid} fontSize="sm" lineHeight="20px">
              <Text fontWeight="semibold" minW={0}>
                {person.artist ? (
                  <Link asChild color="fg" textDecoration="underline">
                    <NextLink href={artistPageHref(person.artist.slug)}>{name}</NextLink>
                  </Link>
                ) : (
                  name
                )}
                {name !== person.name ? (
                  <Text as="span" fontWeight="normal" color="fg.muted" title={person.name}>
                    {" "}
                    ({person.name})
                  </Text>
                ) : null}
              </Text>
              <Text color="fg" minW={0}>
                {person.roles.map((role, i) => (
                  <React.Fragment key={`${role.role}-${role.detail ?? ""}`}>
                    {i > 0 ? ", " : null}
                    {roleLabel(role)}
                    {role.tracks ? (
                      <Text as="span" fontFamily="mono" fontSize="xs" color="fg.muted">
                        {" "}
                        {role.tracks.join(", ")}
                      </Text>
                    ) : null}
                  </React.Fragment>
                ))}
              </Text>
            </Box>
          );
        })}
      </Stack>
      {hidden > 0 || expanded ? (
        <Button
          size="xs"
          variant="ghost"
          color="fg.muted"
          mt={2}
          ms={-2}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Show fewer" : `Show all ${group.people.length}`}
        </Button>
      ) : null}
    </Block>
  );
}

function CompanyRows({ groups }: { groups: AlbumCompanyGroup[] }) {
  return (
    <Stack gap={{ base: 2, md: 1 }} as="ul" listStyleType="none">
      {groups.map((g) => (
        <Box as="li" key={g.type} {...rowGrid} fontSize="sm" lineHeight="20px">
          <Text color="fg.muted">{g.type}</Text>
          <Text>{g.companies.map((c) => c.name).join(", ")}</Text>
        </Box>
      ))}
    </Stack>
  );
}

function Companies({ groups }: { groups: AlbumCompanyGroup[] }) {
  const [showBusiness, setShowBusiness] = React.useState(false);
  const studio = groups.filter((g) => g.group === "studio");
  const business = groups.filter((g) => g.group === "business");
  return (
    <Block label="Companies">
      {studio.length > 0 ? <CompanyRows groups={studio} /> : null}
      {business.length > 0 && (showBusiness || studio.length === 0) ? (
        <Box mt={studio.length > 0 ? 2 : 0}>
          <CompanyRows groups={business} />
        </Box>
      ) : null}
      {business.length > 0 && studio.length > 0 ? (
        <Button
          size="xs"
          variant="ghost"
          color="fg.muted"
          mt={2}
          ms={-2}
          onClick={() => setShowBusiness((v) => !v)}
        >
          {showBusiness ? "Fewer companies" : `Distribution and licensing (${business.length})`}
        </Button>
      ) : null}
    </Block>
  );
}

function NoteSegment({ segment }: { segment: AlbumNoteSegment }) {
  if (!segment.href) return <>{segment.text}</>;
  if (segment.internal) {
    return (
      <Link asChild color="fg" textDecoration="underline">
        <NextLink href={segment.href}>{segment.text}</NextLink>
      </Link>
    );
  }
  return (
    <Link
      href={segment.href}
      target="_blank"
      rel="noopener noreferrer"
      color="fg"
      textDecoration="underline"
    >
      {segment.text}
    </Link>
  );
}

function Notes({ notes }: { notes: NonNullable<AlbumAbout["notes"]> }) {
  const long = notes.text.length > NOTES_CLAMP_CHARS;
  const [expanded, setExpanded] = React.useState(false);
  return (
    <Block label="Notes">
      <Text
        fontSize="sm"
        lineHeight="22px"
        whiteSpace="pre-wrap"
        overflowWrap="anywhere"
        lineClamp={long && !expanded ? 8 : undefined}
      >
        {notes.segments.map((segment, i) => (
          <NoteSegment key={i} segment={segment} />
        ))}
      </Text>
      {long ? (
        <Button
          size="xs"
          variant="ghost"
          color="fg.muted"
          mt={2}
          ms={-2}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Show less" : "Show all notes"}
        </Button>
      ) : null}
    </Block>
  );
}

/** The section itself, from loaded facts; renders nothing when there is nothing to say. */
export function AboutThisRecordView({ about }: { about: AlbumAbout | null | undefined }) {
  if (!hasAboutContent(about)) return null;
  const pressing = pressingSummary(about.pressing);
  const hasBody = about.credits.length > 0 || about.companies.length > 0 || about.notes !== null;
  return (
    <Stack
      as="section"
      gap={3}
      id={ABOUT_ANCHOR}
      scrollMarginTop="calc(var(--header-h, 52px) + 16px)"
      aria-labelledby="about-heading"
    >
      <SectionHeading id="about-heading" minH="36px" meta={pressing ?? undefined}>
        About this record
      </SectionHeading>
      {hasBody ? (
        <Box
          borderWidth="outline"
          borderColor="border.ink"
          boxShadow="md"
          borderRadius="md"
          overflow="clip"
        >
          {about.credits.map((group) => (
            <CreditClass key={group.class} group={group} />
          ))}
          {about.companies.length > 0 ? <Companies groups={about.companies} /> : null}
          {about.notes ? <Notes notes={about.notes} /> : null}
        </Box>
      ) : null}
      <Text fontSize="xs" color="fg.muted">
        From the Discogs release.
      </Text>
    </Stack>
  );
}

/** "About this record" on the album page (#1331). */
export default function AboutThisRecord({
  releaseId,
  friendId,
}: {
  releaseId: string;
  friendId: number;
}) {
  const { data } = useAlbumAboutQuery(releaseId, friendId);
  return <AboutThisRecordView about={data} />;
}
