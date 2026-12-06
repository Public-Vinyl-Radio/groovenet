"use client";

import React, { useState } from "react";
import { Box, Button, Text } from "@chakra-ui/react";
import type { AlbumPromotion } from "@groovenet/contracts";
import AlbumLink from "@/components/AlbumLink";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { useAlbumPromotionsQuery } from "@/hooks/useAlbumPromotions";
import AlbumPromotionDialog, { pressingLine } from "./AlbumPromotionDialog";

/** "Bought another pressing of 2 wanted albums". */
export function noticeTitle(count: number): string {
  return count === 1
    ? "You bought another pressing of a wanted album"
    : `You bought another pressing of ${count} wanted albums`;
}

function PromotionRow({
  promotion,
  onReview,
}: {
  promotion: AlbumPromotion;
  onReview: () => void;
}) {
  const { wanted, owned } = promotion;
  return (
    <Box
      display="flex"
      alignItems={{ base: "flex-start", md: "center" }}
      flexDirection={{ base: "column", md: "row" }}
      gap={{ base: 2, md: 4 }}
      px={{ base: 3, md: 4 }}
      py={3}
      borderTopWidth="rule"
      borderColor="border"
      data-testid="promotion-notice-row"
    >
      <Box flex="1" minW={0} fontSize="sm">
        <Text fontWeight="semibold" truncate>
          <AlbumLink releaseId={wanted.release_id} friendId={promotion.friend_id}>
            {wanted.artist} – {wanted.title}
          </AlbumLink>
        </Text>
        <Text color="fg.muted">
          Wanted {pressingLine(wanted) || `release ${wanted.release_id}`} · bought{" "}
          <AlbumLink releaseId={owned.release_id} friendId={promotion.friend_id}>
            {pressingLine(owned) || `release ${owned.release_id}`}
          </AlbumLink>
        </Text>
      </Box>
      <Button size="xs" variant="outline" onClick={onReview}>
        Review
      </Button>
    </Box>
  );
}

/**
 * The notice (#1387): pending promotions for a library (Albums), or for one
 * album (its page, either side). Renders nothing when there are none.
 */
export default function AlbumPromotionNotice({
  friendId,
  releaseId,
}: {
  friendId: number | null | undefined;
  releaseId?: string;
}) {
  const { data } = useAlbumPromotionsQuery(friendId, releaseId);
  const [openId, setOpenId] = useState<number | null>(null);
  if (!data || data.length === 0) return null;
  return (
    <>
      <Box
        as="section"
        aria-label="Wanted albums you bought"
        borderWidth="outline"
        borderColor="border.ink"
        boxShadow="md"
        borderRadius="md"
        overflow="clip"
        data-testid="promotion-notice"
      >
        <SectionLabel variant="strip" level={2} lineHeight="20px">
          {noticeTitle(data.length)}
        </SectionLabel>
        {data.map((promotion) => (
          <PromotionRow
            key={promotion.id}
            promotion={promotion}
            onReview={() => setOpenId(promotion.id)}
          />
        ))}
      </Box>
      <AlbumPromotionDialog promotionId={openId} onClose={() => setOpenId(null)} />
    </>
  );
}
