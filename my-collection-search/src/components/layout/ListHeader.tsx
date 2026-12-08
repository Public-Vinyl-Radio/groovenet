"use client";

import React from "react";
import { Button, SegmentGroup, type ButtonProps } from "@chakra-ui/react";
import { LuSlidersHorizontal } from "react-icons/lu";
import type { TrackViewMode } from "@/hooks/useTrackViewMode";

// The desktop list header (#794, compacted in #1419) is two rows in one style:
// the page row (PageHeader: the palette's search button, FILTERS, the ⋯ menu),
// then the chip row (`FilterChips`). Every control has a 2px outline and a mono
// capital label; nothing sits in a toolbar box.

const controlLabel = {
  fontFamily: "label",
  fontSize: "12px",
  fontWeight: "semibold",
  letterSpacing: "0.06em",
  textTransform: "uppercase",
} as const;

type HeaderButtonProps = Omit<ButtonProps, "size"> & {
  /** Quiet grey outline instead of ink, for a secondary page-row action. */
  quiet?: boolean;
};

/**
 * A labelled 40px header control: mono capitals, 2px outline. `variant="solid"`
 * marks the one primary action or an active state (FILTERS · 4).
 */
export function HeaderButton({ quiet = false, variant = "outline", ...rest }: HeaderButtonProps) {
  return (
    <Button
      variant={variant}
      h="40px"
      px="14px"
      gap={2}
      flexShrink={0}
      borderWidth="outline"
      borderRadius="md"
      borderColor={quiet ? "border" : "border.ink"}
      {...controlLabel}
      {...rest}
    />
  );
}

/**
 * FILTERS, in the page row after the search button: an outline while nothing
 * is on, solid with the count (`FILTERS · 4`) once anything is.
 */
export function FiltersButton({
  activeCount,
  ...rest
}: Omit<HeaderButtonProps, "children"> & { activeCount: number }) {
  return (
    <HeaderButton variant={activeCount > 0 ? "solid" : "outline"} {...rest}>
      <LuSlidersHorizontal aria-hidden="true" />
      {activeCount > 0 ? `Filters · ${activeCount}` : "Filters"}
    </HeaderButton>
  );
}

const VIEW_ITEMS: { value: TrackViewMode; label: string }[] = [
  { value: "row", label: "List" },
  { value: "card", label: "Grid" },
];

/** The labelled LIST / GRID switch in the page row; the selection is an ink fill. */
export function ViewModeSwitch({
  value,
  onChange,
}: {
  value: TrackViewMode;
  onChange: (mode: TrackViewMode) => void;
}) {
  return (
    <SegmentGroup.Root
      value={value}
      aria-label="View"
      h="40px"
      flexShrink={0}
      css={{ "& label": { height: "100%", px: "14px", ...controlLabel } }}
      onValueChange={(details) => onChange(details.value as TrackViewMode)}
    >
      <SegmentGroup.Indicator />
      <SegmentGroup.Items items={VIEW_ITEMS} />
    </SegmentGroup.Root>
  );
}
