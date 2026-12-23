"use client";

import React from "react";
import NextLink from "next/link";
import { Box, Flex, Link, Stack, Text } from "@chakra-ui/react";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { arrivalHref } from "@/components/home/arrivalWording";
import PickCard, { PickIdentifier } from "./PickCard";
import PicksNoticeRow from "./PicksNoticeRow";
import {
  dayTitle,
  type PickCardData,
  type PicksDayData,
  type PicksScreenData,
} from "./picksScreen";

const panel = {
  borderWidth: "outline",
  borderRadius: "md",
  borderColor: "border.ink",
  boxShadow: "md",
  overflow: "clip",
  mr: { md: "var(--gn-shadow-room)" },
} as const;

type OpenHandler = (date: string, card: PickCardData) => void;

function HistoryDay({ day, onOpen }: { day: PicksDayData; onOpen: OpenHandler }) {
  return (
    <Box as="li" px="14px" py="10px" data-testid="picks-history-day">
      <Flex justify="space-between" align="baseline" gap={3} mb="6px">
        <Text as="span" fontWeight="semibold" fontSize="sm">
          {dayTitle(day.date)}
        </Text>
        <Text
          as="span"
          fontSize="xs"
          color={day.playedCount ? "fg" : "fg.muted"}
          data-testid="picks-history-summary"
        >
          {day.playedSummary}
        </Text>
      </Flex>
      <Stack as="ul" role="list" listStyleType="none" m={0} p={0} gap="4px">
        {day.cards.map((card) => (
          <Box as="li" key={card.slot}>
            <Link
              asChild
              display="flex"
              gap={2}
              alignItems="baseline"
              color="fg"
              textDecoration="none"
              _hover={{ textDecoration: "underline" }}
            >
              <NextLink
                href={arrivalHref(card.releaseId, card.friendId)}
                onClick={() => onOpen(day.date, card)}
              >
                <Text as="span" aria-hidden="true" color={card.played ? "fg" : "fg.muted"}>
                  {card.played ? "✓" : "○"}
                </Text>
                <Text as="span" fontSize="13px" flex="1" minW={0} truncate>
                  {card.title} · {card.artist}
                  {card.played ? <Box srOnly> (played)</Box> : null}
                </Text>
                {card.identifier ? <PickIdentifier identifier={card.identifier} size="sm" /> : null}
              </NextLink>
            </Link>
          </Box>
        ))}
      </Stack>
    </Box>
  );
}

/**
 * Today's picks (#1644): the focused day's cards in slot order, a notice when
 * there is nothing to show, and the last 7 days below.
 */
export default function PicksContent({
  screen,
  onOpen,
}: {
  screen: PicksScreenData;
  onOpen: OpenHandler;
}) {
  const { focus, notice, history, showsToday } = screen;
  return (
    <Stack gap={{ base: "22px", md: "28px" }}>
      {notice ? (
        <Box as="section" aria-label="Status" {...panel}>
          <PicksNoticeRow notice={notice} />
        </Box>
      ) : null}
      {focus ? (
        <Box as="section" aria-labelledby="picks-focus-heading" {...panel}>
          <SectionLabel variant="header" id="picks-focus-heading">
            {showsToday ? "Today’s picks" : `Picks for ${dayTitle(focus.date)}`}
          </SectionLabel>
          <Stack as="ul" role="list" listStyleType="none" m={0} p={0} gap={0}>
            {focus.cards.map((card, i) => (
              <Box
                as="li"
                key={card.slot}
                borderTopWidth={i === 0 ? 0 : "outline"}
                borderColor="border.ink"
              >
                <PickCard card={card} onOpen={(c) => onOpen(focus.date, c)} />
              </Box>
            ))}
          </Stack>
        </Box>
      ) : null}
      {history.length ? (
        <Box as="section" aria-labelledby="picks-history-heading" {...panel}>
          <SectionLabel
            variant="header"
            id="picks-history-heading"
            meta="Played = a spin was heard"
          >
            Last 7 days
          </SectionLabel>
          <Stack as="ul" role="list" listStyleType="none" m={0} p={0} gap={0}>
            {history.map((day, i) => (
              <Box key={day.date} borderTopWidth={i === 0 ? 0 : "outline"} borderColor="border.ink">
                <HistoryDay day={day} onOpen={onOpen} />
              </Box>
            ))}
          </Stack>
        </Box>
      ) : null}
    </Stack>
  );
}
