"use client";

import React from "react";
import { Box, Flex, Text, chakra, type FlexProps } from "@chakra-ui/react";
import { filterChipText, pageHeader } from "@/app/houseStyle";
import { FilterChip as Chip, chipLabel } from "@/components/ui/FilterChip";

export interface FilterChip {
  key: string;
  label: string;
  active: boolean;
  /** Results the filter matches, shown in the label ("Missing audio · 41"). Omit where unknown. */
  count?: number;
}

interface FilterChipsProps {
  chips: FilterChip[];
  onToggle: (key: string) => void;
  onClearAll?: () => void;
  /** The result count ("81 albums"), in mono: right-aligned on the chip line from `md` up, its own line on phones. */
  summary?: React.ReactNode;
  /** False where the page shows its count elsewhere on phones. */
  summaryOnPhones?: boolean;
  /** False where the desktop shows the same thing elsewhere (Albums' active sort, which the header's ⋯ menu checks). */
  summaryOnDesktop?: boolean;
  /** Space above the row, which goes with it when it's hidden. */
  mt?: FlexProps["mt"];
}

export { chipLabel };

/** The chip for the page's search query (#1419): first on the line, × clears the query. */
export const QUERY_CHIP_KEY = "query";

/** "Search: monkey god", or nothing without a query. */
export function queryChips(query: string | null | undefined): FilterChip[] {
  const q = query?.trim();
  return q ? [{ key: QUERY_CHIP_KEY, label: `Search: ${q}`, active: true }] : [];
}

const { ruleToChips, chipsToList, ruleToList } = pageHeader.list;
// With no chip line, the list still sits `ruleToList` under the header's rule.
const emptyGap = `calc(${ruleToList} - ${ruleToChips})`;

export default function FilterChips({
  chips,
  onToggle,
  onClearAll,
  summary,
  summaryOnPhones = true,
  summaryOnDesktop = true,
  mt,
}: FilterChipsProps) {
  const anyActive = chips.some((c) => c.active);
  const hasChips = chips.length > 0;
  const phoneSummary = summary !== undefined && summaryOnPhones;
  // Nothing to show on the row means nothing is rendered: the count is in the page title,
  // and a reserved empty row was dead space. The first chip shifts the list down by a row.
  const hasContent = hasChips || (summary !== undefined && summaryOnDesktop);
  const phoneContent = hasChips || phoneSummary;

  return (
    <Box
      mt={mt}
      data-testid="filter-chip-line"
      data-empty={hasContent ? undefined : "true"}
      // The list-page rhythm (#1419): the line, then `chipsToList`; without a
      // line, only what keeps the list `ruleToList` under the header's rule.
      pb={{ base: phoneContent ? chipsToList : 0, md: hasContent ? chipsToList : 0 }}
      h={{ base: phoneContent ? "auto" : emptyGap, md: hasContent ? "auto" : emptyGap }}
    >
      {/*
        The chip line: active filters, Clear all, and the result count at the
        right end. With none of those it isn't rendered at all.
      */}
      <Flex
        data-testid="filter-row"
        // On phones there are only chips and the count, so with neither nothing shows.
        display={{ base: phoneContent ? "flex" : "none", md: hasContent ? "flex" : "none" }}
        direction={{ base: "column", md: "row" }}
        alignItems={{ base: "stretch", md: "center" }}
        gap={{ base: 2, md: 3 }}
        minH={{ md: "32px" }}
      >
        <Flex
          data-testid="filter-chips"
          gap={2}
          flex="1"
          minW={0}
          // Phones keep one line that scrolls sideways; md+ wraps.
          flexWrap={{ base: "nowrap", md: "wrap" }}
          overflowX={{ base: "auto", md: "visible" }}
          display={{ base: hasChips ? "flex" : "none", md: "flex" }}
          alignItems="center"
          css={{ scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" } }}
        >
          {chips.map((chip) => (
            <Chip
              key={chip.key}
              label={chip.label}
              count={chip.count}
              active={chip.active}
              onClick={() => onToggle(chip.key)}
            />
          ))}
          {anyActive && onClearAll && (
            <chakra.button
              type="button"
              onClick={onClearAll}
              flexShrink={0}
              minH={{ base: "44px", md: "32px" }}
              px={2}
              color="fg.muted"
              textDecoration="underline"
              textUnderlineOffset="3px"
              _hover={{ color: "fg" }}
              {...filterChipText}
            >
              Clear all
            </chakra.button>
          )}
        </Flex>
        {summary !== undefined && (
          <Text
            data-testid="filter-summary"
            display={{
              base: phoneSummary ? "block" : "none",
              md: summaryOnDesktop ? "block" : "none",
            }}
            fontFamily="mono"
            fontSize="12px"
            color="fg.muted"
            flexShrink={0}
            ml={{ md: "auto" }}
          >
            {summary}
          </Text>
        )}
      </Flex>
    </Box>
  );
}
