"use client";

import React from "react";
import { Box, Stack } from "@chakra-ui/react";
import { SectionLabel } from "@/components/ui/SectionLabel";
import PickCard from "@/components/albumOfTheDay/PickCard";
import PicksNoticeRow from "@/components/albumOfTheDay/PicksNoticeRow";
import {
  buildPicksScreen,
  dayTitle,
  PICKS_HREF,
  type PickCardData,
} from "@/components/albumOfTheDay/picksScreen";
import { useAlbumOfTheDayQuery, useOpenAlbumOfTheDayPick } from "@/hooks/useAlbumOfTheDayQuery";

/**
 * Home's "Today's picks" card (#1644): the day's three records with their shelf
 * IDs, the header linking to the full screen. Before the push time it shows
 * yesterday's picks and says when today's arrive. With the banner category off
 * and no history it renders nothing, so Home stays as it was for anyone who
 * never turned the feature on.
 */
export default function TodaysPicks({ enabled }: { enabled: boolean }) {
  // Today and, before the push, yesterday.
  const { picks } = useAlbumOfTheDayQuery({ days: 2 }, { enabled });
  const open = useOpenAlbumOfTheDayPick();
  const reported = React.useRef(new Set<string>());
  if (!picks) return null;
  const screen = buildPicksScreen(picks);
  if (screen.notice?.kind === "category_off" && !screen.focus) return null;

  const onOpen = (date: string, card: PickCardData) => {
    const key = `${date}#${card.slot}`;
    if (reported.current.has(key)) return;
    reported.current.add(key);
    open({ date, slot: card.slot });
  };

  return (
    <Box
      as="section"
      aria-labelledby="home-picks-heading"
      data-slot="todays-picks"
      mr={{ md: "var(--gn-shadow-room)" }}
      borderWidth="outline"
      borderRadius="md"
      borderColor="border.ink"
      boxShadow="md"
      overflow="clip"
    >
      <SectionLabel
        variant="header"
        id="home-picks-heading"
        link={{ href: PICKS_HREF, label: "All →" }}
        meta={screen.focus && !screen.showsToday ? dayTitle(screen.focus.date) : undefined}
      >
        Today’s picks
      </SectionLabel>
      {screen.notice ? <PicksNoticeRow notice={screen.notice} /> : null}
      {screen.focus ? (
        <Stack as="ul" role="list" listStyleType="none" m={0} p={0} gap={0}>
          {screen.focus.cards.map((card, i) => (
            <Box
              as="li"
              key={card.slot}
              borderTopWidth={i === 0 && !screen.notice ? 0 : "outline"}
              borderColor="border.ink"
            >
              <PickCard card={card} onOpen={(c) => onOpen(screen.focus!.date, c)} />
            </Box>
          ))}
        </Stack>
      ) : null}
    </Box>
  );
}
