"use client";

import React from "react";
import { Flex, Popover, Portal, Text } from "@chakra-ui/react";
import { CountTag, type TagSize } from "@/components/ui/RoleTags";
import { overline } from "@/components/ui/RetroModalParts";

export type OverflowTagsProps<T> = {
  /** What the row or card couldn't fit, in order. */
  items: readonly T[];
  /** One hidden item, as the row draws it (a genre tag stays a link). */
  renderItem: (item: T) => React.ReactNode;
  /** A stable key per item. */
  itemKey: (item: T) => string;
  /** The noun for the count: ["genre", "genres"] reads "2 more genres". */
  noun: readonly [singular: string, plural: string];
  size?: TagSize | { base?: TagSize; md?: TagSize };
  "data-testid"?: string;
};

const stop = (event: React.SyntheticEvent) => event.stopPropagation();

/** "1 more genre", "17 more genres". */
export function moreLabel(count: number, noun: readonly [string, string]): string {
  return `${count} more ${count === 1 ? noun[0] : noun[1]}`;
}

/**
 * The "+N" after a truncated tag line (#1419): a button the size of a
 * `CountTag` that opens a small popover with the hidden tags, drawn as in the
 * row. Click or tap opens it; Esc or a click outside closes it and focus goes
 * back to "+N". Nothing inside reaches the row or card under it: clicks stop
 * here, so the row's own click or navigation never fires. Not a modal, even for
 * many tags: the list scrolls past 240px.
 */
export default function OverflowTags<T>({
  items,
  renderItem,
  itemKey,
  noun,
  size = "sm",
  "data-testid": testId,
}: OverflowTagsProps<T>) {
  const [open, setOpen] = React.useState(false);
  if (items.length === 0) return null;
  const label = moreLabel(items.length, noun);
  return (
    // React events bubble through the portal to here, so this one wrapper keeps
    // the trigger's and the popover's clicks off the row.
    <Flex as="span" data-overflow="" display="inline-flex" flexShrink={0} onClick={stop}>
      <Popover.Root
        open={open}
        onOpenChange={(details) => setOpen(details.open)}
        positioning={{ placement: "bottom-start", offset: { mainAxis: 6 } }}
        lazyMount
        unmountOnExit
      >
        <Popover.Trigger asChild>
          <CountTag
            asChild
            size={size}
            flexShrink={0}
            cursor="pointer"
            data-overflow=""
            data-testid={testId}
            _hover={{ color: "fg", borderColor: "border.ink" }}
          >
            <button type="button" aria-label={label}>
              +{items.length}
            </button>
          </CountTag>
        </Popover.Trigger>
        <Portal>
          <Popover.Positioner>
            <Popover.Content
              data-testid="overflow-tags-popover"
              aria-label={label}
              w="max-content"
              maxW="280px"
              bg="bg"
              p={3}
            >
              <Text {...overline} fontSize="11px" lineHeight="14px" color="fg.muted" mb={2}>
                {label}
              </Text>
              <Flex
                as="ul"
                listStyleType="none"
                gap={1.5}
                flexWrap="wrap"
                maxH="240px"
                overflowY="auto"
                // Room for the focus ring on the first and last tags.
                p="2px"
                m="-2px"
              >
                {items.map((item) => (
                  <Flex as="li" key={itemKey(item)} minW={0}>
                    {renderItem(item)}
                  </Flex>
                ))}
              </Flex>
            </Popover.Content>
          </Popover.Positioner>
        </Portal>
      </Popover.Root>
    </Flex>
  );
}
