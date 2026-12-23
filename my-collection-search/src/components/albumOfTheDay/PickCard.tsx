"use client";

import React from "react";
import NextLink from "next/link";
import { Box, Flex, Link, Text } from "@chakra-ui/react";
import Cover from "@/components/Cover";
import { StatusTag, MetaTag } from "@/components/ui/RoleTags";
import { arrivalHref } from "@/components/home/arrivalWording";
import type { PickCardData } from "./picksScreen";

/** The physical identifier, big enough to read across the room; a quiet "No ID" without one. */
export function PickIdentifier({
  identifier,
  size = "lg",
}: {
  identifier: string | null;
  size?: "lg" | "sm";
}) {
  if (!identifier) {
    return (
      <Text as="span" fontSize="xs" color="fg.muted" data-testid="pick-no-id">
        No ID · add one on the album page
      </Text>
    );
  }
  return (
    <Text
      as="span"
      data-testid="pick-identifier"
      fontFamily="data"
      fontVariantNumeric="tabular-nums"
      fontWeight="bold"
      letterSpacing="0.05em"
      color="accent.fg"
      whiteSpace="nowrap"
      fontSize={size === "lg" ? "20px" : "13px"}
      lineHeight={size === "lg" ? "26px" : "18px"}
    >
      {identifier}
    </Text>
  );
}

/**
 * One of the day's three picks (#1644): the identifier first, then cover, title
 * and artist, a side chip, the reason, and Played ✓ once play tracking has seen
 * the record. The whole card opens the album page, where a missing ID is set.
 */
export default function PickCard({
  card,
  onOpen,
}: {
  card: PickCardData;
  onOpen?: (card: PickCardData) => void;
}) {
  return (
    <Link
      asChild
      display="block"
      color="fg"
      textDecoration="none"
      _hover={{ textDecoration: "none", bg: "bg.muted" }}
    >
      <NextLink
        href={arrivalHref(card.releaseId, card.friendId)}
        onClick={() => onOpen?.(card)}
        aria-label={`${card.title} by ${card.artist}${card.played ? ", played" : ""}`}
        data-testid="pick-card"
      >
        <Flex gap="14px" px="14px" py="12px" align="flex-start">
          <Cover src={card.coverUrl} alt="" size="88px" />
          <Flex direction="column" flex="1" minW={0} gap="4px">
            <PickIdentifier identifier={card.identifier} />
            <Text as="span" fontSize="16px" lineHeight="21px" fontWeight="semibold" truncate>
              {card.title}
            </Text>
            <Text as="span" fontSize="13px" lineHeight="18px" color="fg.muted" truncate>
              {card.artist}
            </Text>
            <Flex gap="6px" mt="2px" wrap="wrap">
              <MetaTag size="xs">{card.sideChip}</MetaTag>
              {card.played ? (
                <StatusTag tone="success" size="xs">
                  Played ✓
                </StatusTag>
              ) : null}
            </Flex>
            <Text as="span" fontSize="13px" lineHeight="18px" mt="4px">
              {card.reason}
            </Text>
            {card.engineLabel ? (
              <Box as="span" fontSize="11px" color="fg.muted">
                {card.engineLabel}
              </Box>
            ) : null}
          </Flex>
        </Flex>
      </NextLink>
    </Link>
  );
}
