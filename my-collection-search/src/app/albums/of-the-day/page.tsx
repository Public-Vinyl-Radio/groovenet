"use client";

import React, { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Box, Spinner, Text } from "@chakra-ui/react";
import PageContainer from "@/components/layout/PageContainer";
import PageHeader from "@/components/layout/PageHeader";
import PicksContent from "@/components/albumOfTheDay/PicksContent";
import {
  buildPicksScreen,
  HISTORY_DAYS,
  type PickCardData,
} from "@/components/albumOfTheDay/picksScreen";
import { useAlbumOfTheDayQuery, useOpenAlbumOfTheDayPick } from "@/hooks/useAlbumOfTheDayQuery";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function PicksPageBody() {
  const params = useSearchParams();
  const raw = params.get("date");
  const date = raw && DATE.test(raw) ? raw : undefined;
  // The day asked about and the week before it.
  const { picks, isPending, error, refetch } = useAlbumOfTheDayQuery({
    date,
    days: HISTORY_DAYS + 1,
  });
  const open = useOpenAlbumOfTheDayPick();
  const reported = React.useRef(new Set<string>());
  const onOpen = React.useCallback(
    (day: string, card: PickCardData) => {
      const key = `${day}#${card.slot}`;
      if (reported.current.has(key)) return;
      reported.current.add(key);
      open({ date: day, slot: card.slot });
    },
    [open],
  );

  if (error) {
    return (
      <Text role="alert" fontSize="sm" color="fg.muted">
        Couldn&apos;t load today&apos;s picks · {error.message}{" "}
        <Box
          as="button"
          onClick={() => void refetch()}
          textDecoration="underline"
          color="fg"
          cursor="pointer"
        >
          Try again
        </Box>
      </Text>
    );
  }
  if (isPending || !picks) return <Spinner aria-label="Loading today’s picks" />;
  return <PicksContent screen={buildPicksScreen(picks, date)} onOpen={onOpen} />;
}

/** `/albums/of-the-day` (#1644): the day's three records to play, with their shelf IDs. */
export default function AlbumOfTheDayPage() {
  return (
    <PageContainer>
      <PageHeader
        title="Today’s picks"
        breadcrumbs={[{ label: "Albums", href: "/albums" }, { label: "Today’s picks" }]}
      />
      <Box pb={8}>
        <Suspense fallback={<Spinner aria-label="Loading today’s picks" />}>
          <PicksPageBody />
        </Suspense>
      </Box>
    </PageContainer>
  );
}
